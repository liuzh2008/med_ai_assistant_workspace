package com.medcomm.orchestrator;

import com.medcomm.admin.GapLog;
import com.medcomm.composer.ComposeRequest;
import com.medcomm.composer.ComposeResult;
import com.medcomm.composer.Composer;
import com.medcomm.content.Checklist;
import com.medcomm.content.ChecklistItem;
import com.medcomm.content.ContentRepository;
import com.medcomm.guard.Guard;
import com.medcomm.guard.GuardResult;
import com.medcomm.judge.JudgeEngine;
import com.medcomm.judge.JudgeInput;
import com.medcomm.judge.JudgmentResult;
import com.medcomm.judge.RepeatJudge;
import com.medcomm.marker.MarkerDetector;
import com.medcomm.marker.MarkerHit;
import com.medcomm.persona.PersonaTrimmer;
import com.medcomm.persona.TrimmedPersona;
import com.medcomm.reactor.Reaction;
import com.medcomm.reactor.Reactor;
import com.medcomm.session.SessionEngine;
import com.medcomm.session.SessionEvent;
import com.medcomm.session.SessionState;
import com.medcomm.session.Transcript;
import com.medcomm.support.JudgeType;
import com.medcomm.support.TextUtil;

import java.util.ArrayList;
import java.util.List;

/**
 * 单轮管线（实现方案 §5）：判定 → 状态转移 → 家属台词 → 校验 → 理解标记 → （可选）建议。
 *
 * <p>四步靠数据流串起，不靠调用：每一步都能单独替换、单独测试。这里只负责先后顺序，
 * 且**不设旁路**——不允许任何一轮"跳过判定直接回一句"。
 */
public final class TurnPipeline {

    private final ContentRepository content;
    private final JudgeEngine judge;
    private final SessionEngine session;
    private final Reactor reactor;
    private final Guard guard;
    private final MarkerDetector markers;
    private final PersonaTrimmer trimmer;
    private final Composer composer;
    private final GapLog gapLog;

    public TurnPipeline(ContentRepository content, JudgeEngine judge, SessionEngine session, Reactor reactor,
                        Guard guard, MarkerDetector markers, Composer composer, GapLog gapLog) {
        this.content = content;
        this.judge = judge;
        this.session = session;
        this.reactor = reactor;
        this.guard = guard;
        this.markers = markers;
        this.trimmer = PersonaTrimmer.from(content.personas());
        this.composer = composer;
        this.gapLog = gapLog;
    }

    /** 纯规则管线：不接模型，用于"关掉 LLM 也能演完一场"。 */
    public static TurnPipeline ruleOnly(ContentRepository content) {
        JudgeEngine engine = new JudgeEngine(content.banned(), content.modePhrases());
        return new TurnPipeline(content, engine, new SessionEngine(),
                new Reactor(content.reactorLines(), content.banned()),
                new Guard(content.banned(), content.facts()), new MarkerDetector(), null, null);
    }

    public TurnOutcome run(SessionState state, Transcript transcript, TurnRequest request) {
        SessionState current = state == null ? SessionState.empty(request.stage()) : state;
        Transcript turns = transcript == null ? Transcript.empty() : transcript;
        List<String> notes = new ArrayList<>();

        // [1] 判定（规则优先）
        String previousDoctorText = lastDoctorText(turns);
        JudgeInput input = new JudgeInput(request.text(), request.silentSeconds(), request.mode(), current);
        JudgmentResult judged = judge.judge(input);
        List<SessionEvent.ChecklistHit> hits = checklistHits(request, turns, judged);
        notes.add(judged.judgment().explain());
        judged.mismatch().ifPresent(mismatch -> notes.add(mismatch.explain()));

        // [2] 状态转移
        String promise = judged.judgment().type() == JudgeType.GIVING_PROCEDURE ? request.text() : null;
        com.medcomm.session.TransitionResult transition = session.apply(current,
                new SessionEvent.DoctorTurn(request.text(), judged.judgment().type(), hits, promise));
        current = transition.state();
        notes.addAll(transition.notes());

        List<String> bannedIds = judged.judgment().ruleId() != null && judged.judgment().ruleId().startsWith("B-")
                ? List.of(judged.judgment().ruleId()) : List.of();
        List<String> warnings = judged.mismatch().map(mismatch -> List.of("错配：" + mismatch.phrase())).orElse(List.of());
        Transcript.Entry doctorEntry = Transcript.Entry.doctor(request.seq(), request.text(), judged.judgment().type(),
                        hits.stream().map(SessionEvent.ChecklistHit::itemId).toList(), current.emotion().value())
                .withBanned(bannedIds)
                .withWarnings(warnings);
        turns = turns.append(doctorEntry);

        // [3] 家属台词（规则版）
        Reaction reaction = reactor.react(judged.judgment(), current, request.persona());
        notes.addAll(reaction.notes());
        if (reaction.notes().stream().anyMatch(note -> note.contains("锚点缺失")) && gapLog != null) {
            gapLog.record(request.seq(), "reactor_miss", "判定无对应锚点，退回首句", request.text());
        }
        GuardResult utteranceGuard = guard.checkUtterance(reaction.text(),
                request.persona() == null ? List.of() : request.persona().nonNegotiables());
        if (!utteranceGuard.passed()) {
            notes.add("台词被拦：" + utteranceGuard.reason());
            if (gapLog != null) {
                gapLog.record(request.seq(), "reactor_guard", utteranceGuard.ruleId(), reaction.text());
            }
        }

        // [4] 理解标记（跑在家属台词上）
        List<MarkerHit> patientMarkers = markers.detect(reaction.text());
        turns = turns.append(Transcript.Entry.patient(request.seq(), reaction.text(),
                patientMarkers.stream().map(hit -> hit.marker().label()).toList(), reaction.emotionAfter()));
        current = session.apply(current, new SessionEvent.PatientUtterance(reaction.text())).state();

        // [5] 建议（可选，且不改变状态）
        ComposeResult suggestions = null;
        if (request.wantSuggestions() && composer != null) {
            TrimmedPersona trimmed = trimmer.trim(request.persona(), request.stage());
            ComposeRequest composeRequest = new ComposeRequest(request.mode(), request.stage(), request.claim(),
                    trimmed, current, request.hintLevel(), 3);
            suggestions = composer.compose(composeRequest);
            if (gapLog != null) {
                for (String rejected : suggestions.rejected()) {
                    gapLog.record(request.seq(), "composer_reject", rejected, request.text());
                }
            }
        }

        return new TurnOutcome(current, turns, judged, reaction, patientMarkers, suggestions, notes);
    }

    /**
     * 从文本里判断讲到了哪几项；同一项换说法重讲才算"强调"。
     * 清单项的关键词来自内容（不是代码），所以这条规则能随内容改。
     */
    private List<SessionEvent.ChecklistHit> checklistHits(TurnRequest request, Transcript turns,
                                                          JudgmentResult judged) {
        Checklist checklist = request.unitId() == null ? content.checklist()
                : content.units().checklistId(request.unitId())
                        .flatMap(content::checklist)
                        .orElseGet(content::checklist);
        if (checklist == null || TextUtil.isBlank(request.text())) {
            return List.of();
        }
        List<SessionEvent.ChecklistHit> hits = new ArrayList<>();
        Transcript.Entry previous = lastDoctorEntry(turns);
        for (ChecklistItem item : checklist.items()) {
            if (!item.matches(request.text())) {
                continue;
            }
            boolean mentionedBefore = previous != null && previous.checklistItemIds().contains(item.id());
            double similarity = previous == null ? 1.0 : TextUtil.similarity(previous.text(), request.text());
            boolean emphasis = mentionedBefore && similarity < RepeatJudge.PARROT_THRESHOLD;
            hits.add(new SessionEvent.ChecklistHit(item.id(), emphasis));
        }
        return hits;
    }

    /** 上一句医生说过的原话：家属那一条不能顶替上下文。 */
    private static String lastDoctorText(Transcript turns) {
        return turns.doctorTurns().isEmpty() ? null
                : turns.doctorTurns().get(turns.doctorTurns().size() - 1).text();
    }

    private static Transcript.Entry lastDoctorEntry(Transcript turns) {
        return turns.doctorTurns().isEmpty() ? null
                : turns.doctorTurns().get(turns.doctorTurns().size() - 1);
    }
}
