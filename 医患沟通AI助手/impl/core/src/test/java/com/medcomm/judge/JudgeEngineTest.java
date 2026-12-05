package com.medcomm.judge;

import static org.assertj.core.api.Assertions.assertThat;

import com.medcomm.support.JudgeType;
import com.medcomm.support.Mode;
import com.medcomm.testing.TestContent;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;

/** 判定门面：一次调用拿到三件产物，三个策略仍可单独替换。 */
class JudgeEngineTest {

    private final JudgeEngine engine = new JudgeEngine(
            TestContent.real().banned(), TestContent.real().modePhrases());

    @Test
    @DisplayName("engine_一次调用返回判定_重复_错配")
    void oneCallReturnsThreeProducts() {
        JudgmentResult result = engine.judge(
                new JudgeInput("明天上午我给您书面答复", 0, Mode.STABLE, null),
                "死亡风险我讲过了",
                "C3",
                "C4");

        assertThat(result.judgment().type()).isEqualTo(JudgeType.GIVING_PROCEDURE);
        assertThat(result.repeat().kind()).isEqualTo(RepeatKind.NONE);
        assertThat(result.hasMismatch()).isFalse();
    }

    @Test
    @DisplayName("engine_错配与强调同时成立")
    void mismatchAndEmphasisTogether() {
        JudgmentResult result = engine.judge(
                new JudgeInput("这个我无法回答，死亡风险我再讲一遍", 0, Mode.WARM, null),
                "死亡风险是百分之三到八",
                "C3",
                "C3");

        assertThat(result.hasMismatch()).isTrue();
        assertThat(result.isEmphasis()).isTrue();
        assertThat(result.isParroting()).isFalse();
        assertThat(result.mismatch().orElseThrow().usedMode()).isEqualTo(Mode.COLD);
    }

    @Test
    @DisplayName("engine_复读可识别")
    void parrotingRecognized() {
        JudgmentResult result = engine.judge(
                new JudgeInput("死亡风险 3–8%", 0, Mode.STABLE, null),
                "死亡风险 3–8%",
                "C3",
                "C3");

        assertThat(result.isParroting()).isTrue();
        assertThat(result.isEmphasis()).isFalse();
        assertThat(result.repeat().target()).isEqualTo("C3");
    }

    @Test
    @DisplayName("engine_空输入不抛错")
    void nullInputIsSafe() {
        JudgmentResult result = engine.judge(null);

        assertThat(result.judgment().type()).isEqualTo(JudgeType.EVASIVE);
        assertThat(result.repeat().kind()).isEqualTo(RepeatKind.NONE);
        assertThat(result.mismatch()).isEmpty();
    }

    @Test
    @DisplayName("engine_三个策略可分别取用")
    void strategiesExposed() {
        assertThat(engine.classifier()).isNotNull();
        assertThat(engine.repeatJudge().threshold()).isEqualTo(RepeatJudge.PARROT_THRESHOLD);
        assertThat(engine.mismatchJudge()).isNotNull();
    }
}
