package com.medcomm.reactor;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

import com.medcomm.content.ContentRepository;
import com.medcomm.judge.Judgment;
import com.medcomm.persona.Persona;
import com.medcomm.session.Emotion;
import com.medcomm.session.SessionState;
import com.medcomm.support.JudgeType;
import com.medcomm.support.Stage;
import com.medcomm.testing.TestContent;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;

/**
 * 周期 13（T12 台词选择）。
 *
 * <p>红：判定为敷衍时取升级台词且情绪 +1；判定为接住时取缓和台词且情绪不升。
 * 绿：锚点表 + 情绪增量。重构：锚点与情绪规则外置为内容（lines/reactor-lines.json）。
 */
class ReactorTest {

    private final ContentRepository content = TestContent.real();
    private final Reactor reactor = new Reactor(content.reactorLines(), content.banned());
    private final Persona son = content.persona("P-01").orElseThrow();

    private static SessionState stateAt(int emotion) {
        return new SessionState(java.util.List.of(), Emotion.of(emotion), java.util.Map.of(),
                java.util.Set.of(), java.util.List.of(), java.util.List.of(), java.util.Map.of(),
                java.util.List.of(), Stage.ACKNOWLEDGE_EMOTION);
    }

    private static Judgment judgment(JudgeType type) {
        return new Judgment(type, java.util.List.of("测试"), type.escalates() ? 1 : 0, 0.9, "TEST");
    }

    @Test
    @DisplayName("reactor_敷衍_取升级台词")
    void evasiveTakesEscalateAnchor() {
        // 判定 → 状态转移 → 台词：情绪 +1 由状态机完成，台词模块只读结果
        SessionState before = stateAt(4);
        SessionState after = new com.medcomm.session.SessionEngine()
                .apply(before, new com.medcomm.session.SessionEvent.DoctorTurn(
                        "这是规定", com.medcomm.support.JudgeType.EVASIVE, java.util.List.of(), null))
                .state();

        Reaction reaction = reactor.react(judgment(JudgeType.EVASIVE), after, son);

        assertThat(reaction.anchorUsed()).isEqualTo("escalate-2");
        assertThat(reaction.text()).contains("谁负责");
        assertThat(reaction.emotionAfter()).isEqualTo(5);
        assertThat(reaction.concession()).isFalse();
    }

    @Test
    @DisplayName("reactor_接住_取缓和台词")
    void connectedTakesCalmAnchor() {
        Reaction reaction = reactor.react(judgment(JudgeType.CONNECTED), stateAt(4), son);

        assertThat(reaction.anchorUsed()).startsWith("calm-");
        assertThat(reaction.emotionAfter()).isEqualTo(4);
        assertThat(reaction.text()).contains("您先说");
    }

    @Test
    @DisplayName("reactor_承诺_取升级台词_情绪不被台词改写")
    void promisingEscalates() {
        Reaction reaction = reactor.react(judgment(JudgeType.PROMISING), stateAt(4), son);

        assertThat(reaction.anchorUsed()).isEqualTo("escalate-1");
        assertThat(reaction.emotionAfter()).isEqualTo(4);
    }

    @Test
    @DisplayName("reactor_沉默_家属逼问")
    void silenceIsPressedOn() {
        Reaction reaction = reactor.react(judgment(JudgeType.SILENT), stateAt(4), son);

        assertThat(reaction.anchorUsed()).isEqualTo("escalate-3");
        assertThat(reaction.text()).contains("投诉");
    }

    @Test
    @DisplayName("reactor_情绪到顶_不再越界")
    void emotionClampsAtMax() {
        Reaction reaction = reactor.react(judgment(JudgeType.EVASIVE), stateAt(5), son);

        assertThat(reaction.emotionAfter()).isEqualTo(Emotion.MAX);
    }

    @Test
    @DisplayName("reactor_开场句_可显式指定锚点")
    void openingAnchorCanBeForced() {
        Reaction reaction = reactor.react(null, stateAt(3), son, "open-1");

        assertThat(reaction.anchorUsed()).isEqualTo("open-1");
        assertThat(reaction.text()).contains("说法");
    }

    @Test
    @DisplayName("reactor_未指定判定_退回开场句")
    void noJudgmentFallsBackToOpening() {
        Reaction reaction = reactor.react(null, stateAt(3), son);

        assertThat(reaction.anchorUsed()).isEqualTo(content.reactorLines().openingAnchor());
    }

    @Test
    @DisplayName("reactor_无画像_仍产出台词")
    void worksWithoutPersona() {
        Reaction reaction = reactor.react(judgment(JudgeType.CONNECTED), stateAt(3), null);

        assertThat(reaction.text()).isNotBlank();
        assertThat(reaction.speakerId()).isNull();
    }

    @Test
    @DisplayName("reactor_状态为空_拒绝调用")
    void nullStateRejected() {
        assertThatThrownBy(() -> reactor.react(judgment(JudgeType.CONNECTED), null, son))
                .isInstanceOf(IllegalArgumentException.class);
    }

    @Test
    @DisplayName("reactor_锚点缺失_退回首句并记录缺口")
    void missingAnchorFallsBackWithNote() {
        // 用一个只有开场句的库，模拟台词库缺锚点
        var onlyOpening = new com.medcomm.content.ReactorLineLibrary(
                java.util.List.of(new com.medcomm.content.ReactorLine("open-1", "opening", "U3",
                        com.medcomm.support.Mode.COLD, "你们今天必须给我一个说法。", false)),
                java.util.Map.of(), "open-1");
        Reactor broken = new Reactor(onlyOpening, content.banned());

        Reaction reaction = broken.react(judgment(JudgeType.EVASIVE), stateAt(3), son);

        assertThat(reaction.anchorUsed()).isEqualTo("open-1");
        assertThat(reaction.notes()).anySatisfy(n -> assertThat(n).contains("锚点缺失"));
    }
}
