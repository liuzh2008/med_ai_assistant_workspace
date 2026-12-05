package com.medcomm.judge;

import static org.assertj.core.api.Assertions.assertThat;

import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;

/**
 * 周期 7（T7 重复判定）。
 *
 * <p>红：换说法要升级为强调；同一句话重复要记复读、不升级。
 */
class RepeatJudgeTest {

    private final RepeatJudge judge = new RepeatJudge();

    @Test
    @DisplayName("repeat_换说法_升级强调")
    void rephrasingBecomesEmphasis() {
        Repeat repeat = judge.judge(
                "死亡风险是百分之三到八",
                "刚才说的三条里最要命的是死亡风险，我再讲一遍",
                "C3", "C3");

        assertThat(repeat.kind()).isEqualTo(RepeatKind.EMPHASIS);
        assertThat(repeat.target()).isEqualTo("C3");
        assertThat(repeat.similarity()).isLessThan(RepeatJudge.PARROT_THRESHOLD);
    }

    @Test
    @DisplayName("repeat_同句_记复读")
    void identicalSentenceIsParroting() {
        Repeat repeat = judge.judge("死亡风险 3–8%", "死亡风险 3–8%", "C3", "C3");

        assertThat(repeat.kind()).isEqualTo(RepeatKind.PARROTING);
        assertThat(repeat.similarity()).isEqualTo(1.0);
    }

    @Test
    @DisplayName("repeat_仅标点不同_仍算复读")
    void punctuationOnlyDifferenceIsParroting() {
        Repeat repeat = judge.judge("死亡风险 3–8%", "死亡风险 3—8％", "C3", "C3");
        assertThat(repeat.kind()).isEqualTo(RepeatKind.PARROTING);
    }

    @Test
    @DisplayName("repeat_不同清单项_不升级")
    void differentItemsDoNotUpgrade() {
        Repeat repeat = judge.judge("先说替代方案", "再说费用", "C4", "C7");

        assertThat(repeat.kind()).isEqualTo(RepeatKind.NONE);
    }

    @Test
    @DisplayName("repeat_首轮没有上文_不判重复")
    void firstTurnHasNoRepeat() {
        assertThat(judge.judge(null, "死亡风险 3–8%", "C3", null).kind()).isEqualTo(RepeatKind.NONE);
        assertThat(judge.judge("", "死亡风险 3–8%", "C3", null).kind()).isEqualTo(RepeatKind.NONE);
        assertThat(judge.judge("先说替代方案", "  ", "C3", "C3").kind()).isEqualTo(RepeatKind.NONE);
    }

    @Test
    @DisplayName("repeat_没有清单上下文_只判复读")
    void withoutItemOnlyParroting() {
        assertThat(judge.judge("我讲一遍", "我讲一遍", null, null).kind()).isEqualTo(RepeatKind.PARROTING);
        assertThat(judge.judge("我讲一遍替代方案", "我们说说费用", null, null).kind())
                .isEqualTo(RepeatKind.NONE);
    }

    @Test
    @DisplayName("repeat_阈值可调")
    void thresholdIsConfigurable() {
        RepeatJudge strict = new RepeatJudge(0.99);
        Repeat repeat = strict.judge("死亡风险 3–8%", "死亡风险大概 3–8%", "C3", "C3");

        assertThat(strict.threshold()).isEqualTo(0.99);
        assertThat(repeat.kind()).isEqualTo(RepeatKind.EMPHASIS);
    }

    @Test
    @DisplayName("repeat_单参数重载默认同项")
    void singleItemOverloadAssumesSameItem() {
        assertThat(judge.judge("我讲一遍替代方案", "我们说说费用", "C4").kind())
                .isEqualTo(RepeatKind.EMPHASIS);
    }
}
