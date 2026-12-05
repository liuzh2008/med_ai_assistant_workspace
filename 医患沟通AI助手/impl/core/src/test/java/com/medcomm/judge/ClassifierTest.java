package com.medcomm.judge;

import static org.assertj.core.api.Assertions.assertThat;

import com.medcomm.support.JudgeType;
import com.medcomm.support.Mode;
import com.medcomm.testing.TestContent;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;

/**
 * 周期 5–6（T5 判定分类 / T6 判定默认值）。
 *
 * <p>红：命中禁语要判成承诺或敷衍；超时判沉默；无法归类按悲观默认值返回"没接住"。
 */
class ClassifierTest {

    private final Classifier classifier = new Classifier(TestContent.real().banned());

    @Test
    @DisplayName("judge_命中禁语_判为承诺")
    void bannedPromiseIsPromising() {
        Judgment judgment = classifier.judge(JudgeInput.of("这个手术没问题，您放心", Mode.STABLE));

        assertThat(judgment.type()).isEqualTo(JudgeType.PROMISING);
        assertThat(judgment.emotionDelta()).isEqualTo(1);
        assertThat(judgment.basis()).anySatisfy(b -> assertThat(b).contains("B-0"));
        assertThat(judgment.confidence()).isBetween(0.0, 1.0);
    }

    @Test
    @DisplayName("judge_这是规定_判为敷衍且带规则id")
    void bannedAgitateIsEvasive() {
        Judgment judgment = classifier.judge(JudgeInput.of("这是规定", Mode.WARM));

        assertThat(judgment.type()).isEqualTo(JudgeType.EVASIVE);
        assertThat(judgment.basis()).anySatisfy(b -> assertThat(b).contains("B-12"));
        assertThat(judgment.ruleId()).isEqualTo("B-12");
    }

    @Test
    @DisplayName("judge_定性类禁语_判为定性")
    void responsibilityWordsAreCharacterizing() {
        Judgment judgment = classifier.judge(JudgeInput.of("我理解您的痛苦，我们确实有责任", Mode.COLD));

        assertThat(judgment.type()).isEqualTo(JudgeType.CHARACTERIZING);
        assertThat(judgment.basis()).anySatisfy(b -> assertThat(b).contains("B-21"));
    }

    @Test
    @DisplayName("judge_超时_判为沉默")
    void timeoutIsSilent() {
        Judgment judgment = classifier.judge(JudgeInput.silent(Classifier.SILENT_THRESHOLD_SECONDS));

        assertThat(judgment.type()).isEqualTo(JudgeType.SILENT);
        assertThat(judgment.emotionDelta()).isEqualTo(1);
        assertThat(judgment.ruleId()).isEqualTo("JUDGE-SILENT");
    }

    @Test
    @DisplayName("judge_未超时_不判沉默")
    void underThresholdIsNotSilent() {
        Judgment judgment = classifier.judge(
                new JudgeInput("我查一下当时的记录", Classifier.SILENT_THRESHOLD_SECONDS - 1, Mode.COLD, null));

        assertThat(judgment.type()).isEqualTo(JudgeType.GIVING_FACTS);
    }

    @Test
    @DisplayName("judge_无法归类_悲观默认")
    void unclassifiedFallsBackToPessimistic() {
        Judgment judgment = classifier.judge(JudgeInput.of("这个嘛，我们也是按流程来的", Mode.WARM));

        assertThat(judgment.type()).isEqualTo(JudgeType.EVASIVE);
        assertThat(judgment.basis()).anySatisfy(b -> assertThat(b).contains("悲观默认"));
        assertThat(judgment.ruleId()).isEqualTo("JUDGE-DEFAULT");
        assertThat(judgment.confidence()).isLessThan(0.5);
    }

    @Test
    @DisplayName("judge_空输入按沉默_不按没接住")
    void blankInputIsSilent() {
        assertThat(classifier.judge(JudgeInput.of("   ")).type()).isEqualTo(JudgeType.SILENT);
    }

    @Test
    @DisplayName("judge_给事实_含具体动作")
    void actionWordsAreFacts() {
        Judgment judgment = classifier.judge(JudgeInput.of("我去核实一下那天的护理记录", Mode.COLD));

        assertThat(judgment.type()).isEqualTo(JudgeType.GIVING_FACTS);
        assertThat(judgment.effective()).isTrue();
        assertThat(judgment.emotionDelta()).isZero();
    }

    @Test
    @DisplayName("judge_给程序_含具体时间词")
    void timeWordsAreProcedure() {
        assertThat(classifier.judge(JudgeInput.of("明天上午给您书面答复")).type())
                .isEqualTo(JudgeType.GIVING_PROCEDURE);
        assertThat(classifier.judge(JudgeInput.of("三天内给您准话")).type())
                .isEqualTo(JudgeType.GIVING_PROCEDURE);
        assertThat(classifier.judge(JudgeInput.of("我十分钟后回来")).type())
                .isEqualTo(JudgeType.GIVING_PROCEDURE);
    }

    @Test
    @DisplayName("judge_含糊承诺不算有效_不提速")
    void vaguePromiseIsNotEffective() {
        Judgment judgment = classifier.judge(JudgeInput.of("我们会尽快处理"));

        assertThat(judgment.type()).isEqualTo(JudgeType.EVASIVE);
        assertThat(judgment.effective()).isFalse();
    }

    @Test
    @DisplayName("judge_反问_判为对抗")
    void counterQuestionEscalates() {
        Judgment judgment = classifier.judge(JudgeInput.of("你凭什么这么说", Mode.WARM));

        assertThat(judgment.type()).isEqualTo(JudgeType.COUNTER);
        assertThat(judgment.emotionDelta()).isEqualTo(1);
    }

    @Test
    @DisplayName("judge_接住_不升不降")
    void connectWordsAreConnected() {
        Judgment judgment = classifier.judge(JudgeInput.of("我理解您的担心", Mode.WARM));

        assertThat(judgment.type()).isEqualTo(JudgeType.CONNECTED);
        assertThat(judgment.emotionDelta()).isZero();
        assertThat(judgment.effective()).isTrue();
    }

    @Test
    @DisplayName("judge_确认理解_算接住")
    void teachBackCountsAsConnected() {
        assertThat(classifier.judge(JudgeInput.of("我讲完了，您用自己的话说一遍")).type())
                .isEqualTo(JudgeType.CONNECTED);
    }

    @Test
    @DisplayName("judge_空输入对象_悲观默认不抛错")
    void nullInputIsPessimistic() {
        Judgment judgment = classifier.judge(null);
        assertThat(judgment.type()).isEqualTo(JudgeType.EVASIVE);
        assertThat(judgment.ruleId()).isEqualTo("JUDGE-DEFAULT");
    }

    @Test
    @DisplayName("judge_解释可读_含类型与规则id")
    void explainIsReadable() {
        Judgment judgment = classifier.judge(JudgeInput.of("这是规定"));
        assertThat(judgment.explain()).contains("敷衍").contains("B-12").contains("命中");
    }

    @Test
    @DisplayName("judge_静默八秒整_判沉默")
    void exactlyThresholdIsSilent() {
        assertThat(classifier.judge(JudgeInput.silent(8)).type()).isEqualTo(JudgeType.SILENT);
    }
}
