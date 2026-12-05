package com.medcomm.judge;

import static org.assertj.core.api.Assertions.assertThat;

import com.medcomm.support.Mode;
import com.medcomm.testing.TestContent;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;

/**
 * 周期 8（T8 模式错配）。
 *
 * <p>红：暖场景里说冷话术必须判错配。绿：卡模式标签比对。重构：危险对矩阵化（modes/phrases.json）。
 */
class MismatchJudgeTest {

    private final MismatchJudge judge = new MismatchJudge(TestContent.real().modePhrases());

    @Test
    @DisplayName("mismatch_暖场景说冷话术")
    void coldPhraseInWarmScene() {
        var mismatch = judge.judge("这个我无法回答", Mode.WARM);

        assertThat(mismatch).isPresent();
        assertThat(mismatch.orElseThrow().usedMode()).isEqualTo(Mode.COLD);
        assertThat(mismatch.orElseThrow().expectMode()).isEqualTo(Mode.WARM);
    }

    @Test
    @DisplayName("mismatch_冷场景说暖话术_等于递刀子")
    void warmPhraseInColdScene() {
        var mismatch = judge.judge("我理解你的痛苦，我们确实有责任", Mode.COLD);

        assertThat(mismatch).isPresent();
        assertThat(mismatch.orElseThrow().usedMode()).isEqualTo(Mode.WARM);
        assertThat(mismatch.orElseThrow().explain()).contains("错配");
    }

    @Test
    @DisplayName("mismatch_暖场景说稳的安慰_判错配")
    void stablePhraseInWarmScene() {
        var mismatch = judge.judge("您放心，就是个小手术", Mode.WARM);

        assertThat(mismatch).isPresent();
        assertThat(mismatch.orElseThrow().usedMode()).isEqualTo(Mode.STABLE);
    }

    @Test
    @DisplayName("mismatch_同模式话术_不算错配")
    void sameModeIsNotMismatch() {
        assertThat(judge.judge("我理解您的痛苦，您先坐下", Mode.WARM)).isEmpty();
        assertThat(judge.judge("按程序走，材料我配合您封存", Mode.COLD)).isEmpty();
    }

    @Test
    @DisplayName("mismatch_无关键词_不判错配")
    void plainSentenceIsNotMismatch() {
        assertThat(judge.judge("我先看一下记录", Mode.WARM)).isEmpty();
        assertThat(judge.judge("", Mode.WARM)).isEmpty();
        assertThat(judge.judge(null, Mode.WARM)).isEmpty();
        assertThat(judge.judge("这个我无法回答", null)).isEmpty();
    }
}
