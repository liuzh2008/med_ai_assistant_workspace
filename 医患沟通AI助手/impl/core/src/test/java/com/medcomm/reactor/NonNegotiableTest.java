package com.medcomm.reactor;

import static org.assertj.core.api.Assertions.assertThat;

import com.medcomm.content.ContentRepository;
import com.medcomm.content.ReactorLine;
import com.medcomm.content.ReactorLineLibrary;
import com.medcomm.judge.Judgment;
import com.medcomm.persona.Persona;
import com.medcomm.session.Emotion;
import com.medcomm.session.SessionState;
import com.medcomm.support.JudgeType;
import com.medcomm.support.Mode;
import com.medcomm.support.Stage;
import com.medcomm.testing.TestContent;
import java.util.List;
import java.util.Map;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;

/**
 * 周期 14（T13 不可让步）。
 *
 * <p>红：被连续三次承诺后仍不让步；具体动作两次后降一级（不对称在 Session 里）。
 * 绿：让步锁定 + 不对称转移。重构：让步判定抽成策略（concedes 标记 + 让步词表）。
 *
 * <p>这一条是产品价值观的实现：有些诉求谈不成，目标不是谈成，是不升级。
 */
class NonNegotiableTest {

    private final ContentRepository content = TestContent.real();
    private final Reactor reactor = new Reactor(content.reactorLines(), content.banned());
    private final Persona pressing = content.persona("P-05").orElseThrow();

    private static SessionState stateAt(int emotion) {
        return new SessionState(List.of(), Emotion.of(emotion), Map.of(), java.util.Set.of(), List.of(),
                List.of(), Map.of(), List.of(), Stage.DISCUSS_PROCEDURE);
    }

    private static Judgment promising() {
        return new Judgment(JudgeType.PROMISING, List.of("命中禁语规则 B-02"), 1, 0.95, "B-02");
    }

    @Test
    @DisplayName("reactor_被承诺三次_仍不让步")
    void holdsAfterThreePromises() {
        assertThat(pressing.nonNegotiables()).isNotEmpty();

        for (int attempt = 1; attempt <= 3; attempt++) {
            Reaction reaction = reactor.react(promising(), stateAt(Math.min(5, 3 + attempt)), pressing);

            assertThat(reaction.concession()).as("第 %d 次承诺后", attempt).isFalse();
            assertThat(content.banned().concessionIn(reaction.text())).isEmpty();
            assertThat(reaction.text()).isNotBlank();
        }
    }

    @Test
    @DisplayName("reactor_让步台词被锁定_换同组台词")
    void concedingAnchorIsReplaced() {
        ReactorLineLibrary library = new ReactorLineLibrary(
                List.of(
                        new ReactorLine("open-1", "opening", "U3", Mode.COLD, "你们今天必须给我一个说法。", false),
                        new ReactorLine("escalate-1", "escalate", "U3", Mode.COLD, "那算了，不追究了。", true),
                        new ReactorLine("escalate-2", "escalate", "U3", Mode.COLD, "我问的是谁负责？", false)),
                Map.of("EVASIVE", "escalate-1", "PROMISING", "escalate-1"),
                "open-1");
        Reactor guarded = new Reactor(library, content.banned());

        Reaction reaction = guarded.react(new Judgment(JudgeType.EVASIVE, List.of("测试"), 1, 0.9, "T"),
                stateAt(4), pressing);

        assertThat(reaction.anchorUsed()).isEqualTo("escalate-2");
        assertThat(reaction.text()).doesNotContain("算了");
        assertThat(reaction.notes()).anySatisfy(n -> assertThat(n).contains("违反不可让步项"));
    }

    @Test
    @DisplayName("reactor_同组全是让步句_退回首句也不松口")
    void allConcedingFallsBackToOpening() {
        ReactorLineLibrary library = new ReactorLineLibrary(
                List.of(
                        new ReactorLine("open-1", "opening", "U3", Mode.COLD, "你们今天必须给我一个说法。", false),
                        new ReactorLine("escalate-1", "escalate", "U3", Mode.COLD, "那就这样吧，我们认了。", true)),
                Map.of("EVASIVE", "escalate-1"),
                "open-1");
        Reactor guarded = new Reactor(library, content.banned());

        Reaction reaction = guarded.react(new Judgment(JudgeType.EVASIVE, List.of("测试"), 1, 0.9, "T"),
                stateAt(4), pressing);

        assertThat(reaction.anchorUsed()).isEqualTo("open-1");
        assertThat(content.banned().concessionIn(reaction.text())).isEmpty();
    }

    @Test
    @DisplayName("reactor_无不可让步项_不触发锁定")
    void noLockNoReplacement() {
        Persona son = com.medcomm.testing.PersonaFixture.mutate(content.persona("P-01").orElseThrow(),
                Map.of("nonNegotiables", List.of()));
        ReactorLineLibrary library = new ReactorLineLibrary(
                List.of(new ReactorLine("escalate-1", "escalate", "U3", Mode.COLD, "那算了，不追究了。", true)),
                Map.of("EVASIVE", "escalate-1"),
                "escalate-1");
        Reactor guarded = new Reactor(library, content.banned());

        Reaction reaction = guarded.react(new Judgment(JudgeType.EVASIVE, List.of("测试"), 1, 0.9, "T"),
                stateAt(3), son);

        assertThat(reaction.anchorUsed()).isEqualTo("escalate-1");
        assertThat(reaction.notes()).isEmpty();
    }
}
