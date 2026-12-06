package com.medcomm.app.service;

import com.medcomm.admin.AdminService;
import com.medcomm.admin.GapLog;
import com.medcomm.app.api.Dto;
import com.medcomm.assessor.Assessor;
import com.medcomm.assessor.AssessorReport;
import com.medcomm.composer.ComposeResult;
import com.medcomm.composer.Composer;
import com.medcomm.content.Checklist;
import com.medcomm.content.ContentRepository;
import com.medcomm.content.Unit;
import com.medcomm.gate.Gate;
import com.medcomm.gate.GateResult;
import com.medcomm.guard.Guard;
import com.medcomm.judge.JudgeEngine;
import com.medcomm.marker.MarkerDetector;
import com.medcomm.marker.MarkerHit;
import com.medcomm.orchestrator.TurnOutcome;
import com.medcomm.orchestrator.TurnPipeline;
import com.medcomm.orchestrator.TurnRequest;
import com.medcomm.persona.ComboValidator;
import com.medcomm.persona.DifficultyScorer;
import com.medcomm.persona.Persona;
import com.medcomm.persona.PersonaTrimmer;
import com.medcomm.persona.TrimmedPersona;
import com.medcomm.playback.Playback;
import com.medcomm.reactor.Reaction;
import com.medcomm.reactor.Reactor;
import com.medcomm.safety.Safety;
import com.medcomm.session.Emotion;
import com.medcomm.session.SessionEngine;
import com.medcomm.session.SessionState;
import com.medcomm.session.Speaker;
import com.medcomm.session.Transcript;
import com.medcomm.speech.AsrClient;
import com.medcomm.support.HintLevel;
import com.medcomm.support.JudgeType;
import com.medcomm.support.Level;
import com.medcomm.support.Mode;
import com.medcomm.support.Stage;
import org.springframework.beans.factory.ObjectProvider;
import org.springframework.stereotype.Service;

import java.time.Clock;
import java.time.Instant;
import java.util.ArrayList;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.NoSuchElementException;
import java.util.UUID;
import java.util.concurrent.ConcurrentHashMap;

/**
 * 训练会话服务：把 core 的纯函数串成 HTTP 能用的用例。
 *
 * <p>状态只在内存里（演示/测试部署形态）：重启即清空，正好符合"训练版零患者数据"的承诺。
 */
@Service
public class TrainingService {

    private final ContentRepository content;
    private final Gate gate;
    private final Assessor assessor;
    private final Playback playback;
    private final Safety safety;
    private final AdminService admin;
    private final Guard guard;
    private final Clock clock;
    private final TurnPipeline pipeline;
    private final PersonaTrimmer trimmer;
    private final DifficultyScorer difficulty;
    private final ComboValidator comboValidator;
    private final Reactor reactor;
    private final MarkerDetector markerDetector;
    private final boolean llmEnabled;
    private final Map<String, Session> sessions = new ConcurrentHashMap<>();

    public TrainingService(ContentRepository content, Gate gate, Assessor assessor, Playback playback,
                           Safety safety, AdminService admin, Guard guard, Clock clock, GapLog gapLog,
                           ObjectProvider<Composer> composerProvider) {
        this.content = content;
        this.gate = gate;
        this.assessor = assessor;
        this.playback = playback;
        this.safety = safety;
        this.admin = admin;
        this.guard = guard;
        this.clock = clock;
        this.trimmer = PersonaTrimmer.from(content.personas());
        this.difficulty = DifficultyScorer.from(content.personas());
        this.comboValidator = new ComboValidator(difficulty);
        this.reactor = new Reactor(content.reactorLines(), content.banned());
        this.markerDetector = new MarkerDetector();
        Composer composer = composerProvider.getIfAvailable();
        this.llmEnabled = composer != null;
        this.pipeline = new TurnPipeline(content,
                new JudgeEngine(content.banned(), content.modePhrases()),
                new SessionEngine(), reactor, guard, markerDetector, composer, gapLog);
    }

    public boolean llmEnabled() {
        return llmEnabled;
    }

    // ---------- 目录 ----------

    public Dto.Catalog catalog() {
        List<Dto.UnitBrief> units = content.units().units().stream().map(this::toUnitBrief).toList();
        List<Dto.PersonaBrief> personas = content.personas().personas().stream().map(this::toPersonaBrief).toList();
        List<Dto.HintLevelDto> levels = java.util.Arrays.stream(HintLevel.values())
                .map(level -> new Dto.HintLevelDto(level.name(), level.label()))
                .toList();
        return new Dto.Catalog(units, personas, levels);
    }

    // ---------- 会话 ----------

    public Dto.SessionView create(Dto.CreateSession request) {
        Unit unit = content.unit(request.unitId())
                .orElseThrow(() -> new IllegalArgumentException("未知单元：" + request.unitId()));
        Persona persona = content.persona(request.personaId())
                .orElseThrow(() -> new IllegalArgumentException("未知画像：" + request.personaId()));
        HintLevel hintLevel = parseHintLevel(request.hintLevel());
        Stage stage = initialStage(unit.mode());
        SessionState state = SessionState.empty(stage);

        Reaction opening = reactor.react(null, state, persona);
        Transcript transcript = Transcript.empty().append(Transcript.Entry.patient(1, opening.text(),
                markersOf(opening.text()), opening.emotionAfter()));
        Session session = new Session(UUID.randomUUID().toString(), unit, persona, hintLevel, stage, state,
                transcript, request.patient());
        sessions.put(session.id, session);

        Dto.Opening openingDto = new Dto.Opening(persona.id(), opening.text(), opening.anchorUsed(),
                opening.emotionAfter());
        return new Dto.SessionView(session.id, toUnitBrief(unit), toPersonaBrief(persona),
                toSafety(unit), openingDto, request.patient(), toState(state, unit), toTurns(transcript));
    }

    public Dto.TurnView turn(String sessionId, Dto.TurnRequest request) {
        Session session = require(sessionId);
        synchronized (session) {
            int seq = session.transcript.doctorTurns().size() + 1;
            TurnRequest turnRequest = new TurnRequest(seq,
                    request.text() == null ? "" : request.text(),
                    Math.max(0, request.silentSeconds()),
                    session.unit.mode(), session.stage, session.hintLevel,
                    session.state.claims().isEmpty() ? null : session.state.claims().get(0),
                    session.persona, llmEnabled, session.unit.id());
            TurnOutcome outcome = pipeline.run(session.state, session.transcript, turnRequest);
            session.state = outcome.state();
            session.transcript = outcome.transcript();

            if (outcome.suggestions() != null && !outcome.suggestions().suggestions().isEmpty()) {
                session.lastSuggestionTexts = outcome.suggestions().suggestions().stream()
                        .map(suggestion -> suggestion.text()).toList();
                session.lastDoctorText = request.text();
            } else if (!request.text().isBlank()) {
                session.lastSuggestionTexts = List.of();
                session.lastDoctorText = request.text();
            }
            return new Dto.TurnView(toJudgment(outcome), toReaction(outcome, session.persona),
                    labelsOf(outcome.patientMarkers()), session.transcript.warnings(),
                    toSuggestions(outcome.suggestions(), session), toState(session.state, session.unit),
                    toTurns(session.transcript), outcome.notes());
        }
    }

    public Dto.SessionDetail detail(String sessionId) {
        Session session = require(sessionId);
        return new Dto.SessionDetail(toUnitBrief(session.unit), toPersonaBrief(session.persona), session.patient,
                toState(session.state, session.unit), toTurns(session.transcript));
    }

    public Dto.Report report(String sessionId) {
        Session session = require(sessionId);
        Checklist checklist = session.unit.checklist() == null ? null
                : content.checklist(session.unit.checklist()).orElse(null);
        AssessorReport report = assessor.report(session.transcript, session.state, checklist);
        String lastPatient = session.transcript.lastPatientText().orElse(null);
        report = report.withComparison(assessor.compare(session.lastDoctorText, session.lastSuggestionTexts,
                checklist, lastPatient));
        GateResult gateResult = gate.pass(session.transcript, session.state, checklist, session.unit.mode());
        Level level = gate.levelOf(session.transcript, session.state);
        return toReport(report, gateResult, level, session.patient);
    }

    public Dto.Playback playback(String sessionId) {
        Session session = require(sessionId);
        List<Dto.Segment> segments = playback.segments(session.transcript).stream()
                .map(segment -> new Dto.Segment(segment.seq(), segment.speaker().name(),
                        segment.sentenceIndex(), segment.text()))
                .toList();
        return new Dto.Playback(segments);
    }

    public Dto.Exit exit(String sessionId, String reason) {
        Session session = require(sessionId);
        Safety.Exit exit = safety.exit(session.unit.id(), sessionId, reason);
        return new Dto.Exit(exit.sessionId(), exit.reason(), exit.at().toString(), exit.aftercare());
    }

    public Dto.Health health(String version) {
        return new Dto.Health("ok", version, llmEnabled);
    }

    // ---------- 映射 ----------

    private Dto.UnitBrief toUnitBrief(Unit unit) {
        boolean sensitive = unit.safety() != null && unit.safety().sensitive();
        return new Dto.UnitBrief(unit.id(), unit.title(), unit.mode().code(), unit.mode().shortLabel(),
                unit.minutes(), sensitive, unit.entry());
    }

    private Dto.PersonaBrief toPersonaBrief(Persona persona) {
        Map<String, String> params = persona.toParamMap();
        int score = difficulty.difficulty(persona);
        String level = comboValidator.validate(persona).level().label();
        return new Dto.PersonaBrief(persona.id(), persona.name(), persona.oneLine(), score, level,
                params.get("comprehension"), persona.emotionStart(), params.get("chips"));
    }

    private Dto.SafetyView toSafety(Unit unit) {
        Safety.Plan plan = safety.guardEnter(unit.id());
        return new Dto.SafetyView(plan.sensitive(), plan.beforePrompts(), plan.exitInstruction(), plan.aftercare());
    }

    private Dto.State toState(SessionState state, Unit unit) {
        Map<String, String> checklist = new LinkedHashMap<>();
        // 有清单的单元要把 8 项全部给出（未讲= MISSING），否则前端无法显示"漏了哪几项"
        Checklist unitChecklist = unit.checklist() == null ? null
                : content.checklist(unit.checklist()).orElse(null);
        if (unitChecklist != null) {
            unitChecklist.itemIds().forEach(id -> checklist.put(id, "MISSING"));
        }
        state.checklist().forEach((id, status) -> checklist.put(id, status.name()));
        List<Dto.RecentTurn> recent = state.recentTurns().stream()
                .map(turn -> new Dto.RecentTurn(turn.speaker().name(), turn.text(),
                        turn.judgment() == null ? null : turn.judgment().name(), turn.effective()))
                .toList();
        return new Dto.State(state.claims(), new Dto.Emotion(state.emotion().value(),
                state.emotion().trend().name()), checklist, List.copyOf(state.emphasized()),
                List.copyOf(state.promised()), List.copyOf(state.unanswered()),
                new LinkedHashMap<>(state.askedTimes()), recent, state.stage().name());
    }

    private List<Dto.Turn> toTurns(Transcript transcript) {
        return transcript.entries().stream()
                .map(entry -> new Dto.Turn(entry.seq(), entry.speaker().name(), entry.text(),
                        entry.judgment() == null ? null : entry.judgment().name(), entry.emotionAfter(),
                        entry.markers(), entry.warnings()))
                .toList();
    }

    private Dto.Judgment toJudgment(TurnOutcome outcome) {
        var judgment = outcome.judgment().judgment();
        return new Dto.Judgment(judgment.type().name(), judgment.type().label(), judgment.basis(),
                judgment.escalates(), judgment.ruleId());
    }

    private Dto.Reaction toReaction(TurnOutcome outcome, Persona persona) {
        Reaction reaction = outcome.reaction();
        return new Dto.Reaction(persona.id(), reaction.text(), reaction.anchorUsed(), reaction.emotionAfter());
    }

    private List<String> labelsOf(List<MarkerHit> hits) {
        return hits.stream().map(hit -> hit.marker().label()).toList();
    }

    private List<String> markersOf(String text) {
        return labelsOf(markerDetector.detect(text));
    }

    private Dto.Suggestions toSuggestions(ComposeResult result, Session session) {
        if (result == null) {
            // 没启用 LLM：仍然给话头，界面不留空白（设计上的降级路径）
            var downgrade = guard.fallback(session.unit.mode(), session.stage,
                    content.hintsFor(session.unit.mode(), session.stage), content.hintFallback());
            return new Dto.Suggestions(List.of(), List.of(),
                    new Dto.Downgrade(downgrade.kind(), downgrade.text()),
                    List.of("LLM 未启用（未注入 DEEPSEEK_API_KEY）"));
        }
        List<Dto.Suggestion> items = result.suggestions().stream()
                .map(suggestion -> new Dto.Suggestion(suggestion.text(),
                        new Dto.Source(suggestion.source().type(), suggestion.source().id(),
                                suggestion.source().level()), suggestion.risk()))
                .toList();
        var downgrade = result.downgrade();
        return new Dto.Suggestions(result.slots().materialIds(), items,
                new Dto.Downgrade(downgrade.kind(), downgrade.text()), result.rejected());
    }

    private Dto.Report toReport(AssessorReport report, GateResult gateResult, Level level,
                                Dto.PatientView patient) {
        List<Dto.Banned> banned = report.banned().stream()
                .map(finding -> new Dto.Banned(finding.seq(), finding.ruleId(), finding.quote(),
                        finding.judgment() == null ? null : finding.judgment().name()))
                .toList();
        Dto.Coverage coverage = new Dto.Coverage(report.coverage().mentioned(), report.coverage().emphasized(),
                report.coverage().missing(), report.coverage().rate());
        List<Dto.Trajectory> trajectory = report.trajectory().stream()
                .map(point -> new Dto.Trajectory(point.seq(), point.emotionAfter(), point.label()))
                .toList();
        Dto.Hardness hardness = new Dto.Hardness(report.hardness().score(), report.hardness().reasons());
        Dto.Comparison comparison = new Dto.Comparison(report.comparison().missing(),
                report.comparison().extra(), report.comparison().better());
        Dto.Gate gateDto = new Dto.Gate(gateResult.pass(), gateResult.doors(), gateResult.failedDoors(),
                gateResult.notes());
        String markdown = admin.exportReport(report, gateResult);
        if (patient != null) {
            markdown = patientHeader(patient) + markdown;
        }
        return new Dto.Report(banned, coverage, trajectory, report.markers(), hardness, comparison, gateDto,
                level.label(), markdown);
    }

    /** 报告抬头带脱敏病例信息：只用于人读，不参与任何规则判定。 */
    private static String patientHeader(Dto.PatientView patient) {
        StringBuilder line = new StringBuilder("> 病例：");
        line.append(patient.name() == null || patient.name().isBlank() ? "（未命名）" : patient.name());
        if (patient.gender() != null && !patient.gender().isBlank()) {
            line.append(" / ").append(patient.gender());
        }
        if (patient.age() != null) {
            line.append(" / ").append(patient.age()).append(" 岁");
        }
        if (patient.diagnosis() != null && !patient.diagnosis().isBlank()) {
            line.append(" / ").append(patient.diagnosis());
        }
        return line.append(System.lineSeparator()).append(System.lineSeparator()).toString();
    }

    private static HintLevel parseHintLevel(String raw) {
        if (raw == null || raw.isBlank()) {
            return HintLevel.NOVICE;
        }
        try {
            return HintLevel.valueOf(raw);
        } catch (IllegalArgumentException e) {
            throw new IllegalArgumentException("未知提示强度：" + raw);
        }
    }

    private static Stage initialStage(Mode mode) {
        return switch (mode == null ? Mode.COLD : mode) {
            case STABLE -> Stage.GIVE_FACTS;
            case WARM -> Stage.ACKNOWLEDGE_EMOTION;
            case COLD -> Stage.DISCUSS_PROCEDURE;
        };
    }

    private Session require(String sessionId) {
        Session session = sessions.get(sessionId);
        if (session == null) {
            throw new NoSuchElementException("会话不存在或已过期：" + sessionId);
        }
        return session;
    }

    /** 会话只在内存里：重启即清空，符合"训练版零患者数据"。 */
    private static final class Session {
        private final String id;
        private final Unit unit;
        private final Persona persona;
        private final HintLevel hintLevel;
        private final Stage stage;
        private final Dto.PatientView patient;
        private final Instant createdAt = Instant.now();
        private SessionState state;
        private Transcript transcript;
        private String lastDoctorText;
        private List<String> lastSuggestionTexts = List.of();

        private Session(String id, Unit unit, Persona persona, HintLevel hintLevel, Stage stage,
                        SessionState state, Transcript transcript, Dto.PatientView patient) {
            this.id = id;
            this.unit = unit;
            this.persona = persona;
            this.hintLevel = hintLevel;
            this.stage = stage;
            this.state = state;
            this.transcript = transcript;
            this.patient = patient;
        }
    }
}
