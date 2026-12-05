package com.medcomm.orchestrator;

import static org.assertj.core.api.Assertions.assertThat;

import com.medcomm.admin.GapLog;
import com.medcomm.composer.ComposeResult;
import com.medcomm.composer.Composer;
import com.medcomm.composer.LlmClient;
import com.medcomm.content.ContentRepository;
import com.medcomm.guard.Guard;
import com.medcomm.persona.Persona;
import com.medcomm.session.SessionState;
import com.medcomm.session.Transcript;
import com.medcomm.support.HintLevel;
import com.medcomm.support.Mode;
import com.medcomm.support.Stage;
import com.medcomm.testing.MutableClock;
import com.medcomm.testing.TestContent;
import java.time.Instant;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;

/** 单轮管线：四步不设旁路；清单命中从文本推导；建议可选且不改变状态。 */
class TurnPipelineTest {

    private final ContentRepository content = TestContent.real();
    private final Persona pressing = content.persona("P-05").orElseThrow();

    @Test
    @DisplayName("pipeline_规则版一轮_判定转移台词标记都走到")
    void ruleOnlyTurn() {
        TurnPipeline pipeline = TurnPipeline.ruleOnly(content);
        TurnRequest request = new TurnRequest(1, "这是规定", 0, Mode.COLD, Stage.DISCUSS_PROCEDURE,
                HintLevel.EXAM, null, pressing, false);

        TurnOutcome outcome = pipeline.run(SessionState.empty(Stage.DISCUSS_PROCEDURE), Transcript.empty(), request);

        assertThat(outcome.transcript().size()).isEqualTo(2);
        assertThat(outcome.judgment().judgment().type()).isEqualTo(com.medcomm.support.JudgeType.EVASIVE);
        assertThat(outcome.reaction().anchorUsed()).isEqualTo("escalate-2");
        assertThat(outcome.state().emotion().value()).isEqualTo(4);
        assertThat(outcome.notes()).anySatisfy(note -> assertThat(note).contains("敷衍"));
        assertThat(outcome.suggestions()).isNull();
        assertThat(outcome.transcript().doctorTurns().get(0).bannedRuleIds()).containsExactly("B-12");
    }

    @Test
    @DisplayName("pipeline_清单命中从文本推导_换说法升级强调")
    void checklistDerivedFromText() {
        TurnPipeline pipeline = TurnPipeline.ruleOnly(content);
        SessionState state = SessionState.empty(Stage.GIVE_FACTS);
        Transcript transcript = Transcript.empty();

        TurnRequest first = new TurnRequest(1, "死亡风险 3–8%，替代方案有搭桥和保守治疗", 0, Mode.STABLE,
                Stage.GIVE_FACTS, HintLevel.NOVICE, null, content.persona("P-01").orElseThrow(), false);
        TurnOutcome one = pipeline.run(state, transcript, first);

        assertThat(one.transcript().doctorTurns().get(0).checklistItemIds()).contains("C3", "C4");
        assertThat(one.state().statusOf("C3")).isEqualTo(com.medcomm.session.ChecklistStatus.MENTIONED);

        TurnRequest second = new TurnRequest(2, "刚才说的三条里，最要命的是死亡风险，我再讲一遍", 0, Mode.STABLE,
                Stage.GIVE_FACTS, HintLevel.NOVICE, null, content.persona("P-01").orElseThrow(), false);
        TurnOutcome two = pipeline.run(one.state(), one.transcript(), second);

        assertThat(two.state().statusOf("C3")).isEqualTo(com.medcomm.session.ChecklistStatus.EMPHASIZED);
        assertThat(two.state().emphasized()).contains("C3");
    }

    @Test
    @DisplayName("pipeline_接模型后给建议_但不改变状态")
    void composerIntegration() {
        MutableClock clock = new MutableClock(Instant.parse("2026-12-05T10:00:00Z"));
        GapLog gapLog = new GapLog(clock);
        LlmClient stub = request -> new LlmClient.Response(
                "{\"suggestions\":[{\"text\":\"您刚才那句话，是觉得我们没把您当回事，对吗？\","
                        + "\"sourceId\":\"M2-CONN-01\",\"risk\":\"low\"}]}", "stub");
        Composer composer = new Composer(content, stub, new Guard(content.banned(), content.facts()));
        TurnPipeline pipeline = new TurnPipeline(content, new com.medcomm.judge.JudgeEngine(content.banned(),
                content.modePhrases()), new com.medcomm.session.SessionEngine(),
                new com.medcomm.reactor.Reactor(content.reactorLines(), content.banned()),
                new Guard(content.banned(), content.facts()), new com.medcomm.marker.MarkerDetector(),
                composer, gapLog);

        TurnRequest request = new TurnRequest(1, "我理解您的担心", 0, Mode.WARM, Stage.ACKNOWLEDGE_EMOTION,
                HintLevel.NOVICE, "态度", content.persona("P-02").orElseThrow(), true);

        TurnOutcome outcome = pipeline.run(SessionState.empty(Stage.ACKNOWLEDGE_EMOTION), Transcript.empty(),
                request);

        ComposeResult suggestions = outcome.suggestions();
        assertThat(suggestions).isNotNull();
        assertThat(suggestions.suggestions()).hasSize(1);
        assertThat(outcome.hasSuggestions()).isTrue();
        assertThat(gapLog.size()).isZero();
    }

    @Test
    @DisplayName("pipeline_建议被拒要进缺口日志")
    void rejectedSuggestionLogged() {
        MutableClock clock = new MutableClock(Instant.parse("2026-12-05T10:00:00Z"));
        GapLog gapLog = new GapLog(clock);
        LlmClient stub = request -> new LlmClient.Response(
                "{\"suggestions\":[{\"text\":\"我自己编一句\",\"sourceId\":\"X-9\",\"risk\":\"low\"}]}", "stub");
        Composer composer = new Composer(content, stub, new Guard(content.banned(), content.facts()));
        TurnPipeline pipeline = new TurnPipeline(content, new com.medcomm.judge.JudgeEngine(content.banned(),
                content.modePhrases()), new com.medcomm.session.SessionEngine(),
                new com.medcomm.reactor.Reactor(content.reactorLines(), content.banned()),
                new Guard(content.banned(), content.facts()), new com.medcomm.marker.MarkerDetector(),
                composer, gapLog);

        pipeline.run(SessionState.empty(Stage.ACKNOWLEDGE_EMOTION), Transcript.empty(),
                new TurnRequest(1, "我理解您的担心", 0, Mode.WARM, Stage.ACKNOWLEDGE_EMOTION,
                        HintLevel.NOVICE, "态度", content.persona("P-02").orElseThrow(), true));

        assertThat(gapLog.size()).isGreaterThan(0);
        assertThat(gapLog.byKind("composer_reject")).isNotEmpty();
    }
}
