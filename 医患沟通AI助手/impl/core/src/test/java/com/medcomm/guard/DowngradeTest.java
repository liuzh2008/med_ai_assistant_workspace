package com.medcomm.guard;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

import com.medcomm.content.ContentRepository;
import com.medcomm.content.HintPhrase;
import com.medcomm.support.Mode;
import com.medcomm.support.Stage;
import com.medcomm.testing.TestContent;
import java.util.List;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;

/**
 * 周期 19（T18 降级兜底）。
 *
 * <p>红：三条建议全否时必须返回话头且非空；话头库为空时必须返回内容库里的安全句。
 * 绿：降级路径。重构：安全句入内容库（hints.fallback，不写死在代码里）。
 */
class DowngradeTest {

    private final ContentRepository content = TestContent.real();
    private final Guard guard = new Guard(content.banned(), content.facts());

    private static GuardResult rejected(String rule) {
        return GuardResult.reject(rule, "测试：被拦下");
    }

    @Test
    @DisplayName("guard_全否_返回话头")
    void allRejectedReturnsHint() {
        Downgrade downgrade = guard.downgrade(
                List.of(rejected("B-13"), rejected("B-02"), rejected("GUARD-FACT")),
                Mode.COLD, Stage.DISCUSS_PROCEDURE, content.hints(), content.hintFallback());

        assertThat(downgrade.kind()).isEqualTo(Downgrade.HINT);
        assertThat(downgrade.text()).isNotBlank();
        assertThat(downgrade.isDowngraded()).isTrue();
    }

    @Test
    @DisplayName("guard_话头空_返回安全句")
    void emptyHintsReturnSafeSentence() {
        Downgrade downgrade = guard.downgrade(
                List.of(rejected("B-13")),
                Mode.WARM, Stage.ACKNOWLEDGE_EMOTION, List.of(), content.hintFallback());

        assertThat(downgrade.kind()).isEqualTo(Downgrade.SAFE);
        assertThat(downgrade.text()).isEqualTo(content.hintFallback());
        assertThat(downgrade.text()).isNotBlank();
    }

    @Test
    @DisplayName("guard_话头缺模式匹配_逐级退化到安全句")
    void hintMissFallsBackToSafe() {
        List<HintPhrase> onlyOtherMode = content.hints().stream().filter(h -> h.mode() == Mode.STABLE).toList();

        Downgrade downgrade = guard.downgrade(List.of(rejected("B-13")),
                Mode.COLD, Stage.DISCUSS_PROCEDURE, onlyOtherMode, content.hintFallback());

        assertThat(downgrade.kind()).isEqualTo(Downgrade.SAFE);
    }

    @Test
    @DisplayName("guard_话头优先同模式同舞台")
    void hintPrefersExactStage() {
        Downgrade downgrade = guard.downgrade(List.of(rejected("B-13")),
                Mode.COLD, Stage.DISCUSS_PROCEDURE, content.hints(), content.hintFallback());

        assertThat(downgrade.text()).contains("程序");
    }

    @Test
    @DisplayName("guard_仍有通过项_不降级")
    void onePassMeansNoDowngrade() {
        Downgrade downgrade = guard.downgrade(
                List.of(rejected("B-13"), GuardResult.pass(), rejected("GUARD-FACT")),
                Mode.WARM, Stage.ACKNOWLEDGE_EMOTION, content.hints(), content.hintFallback());

        assertThat(downgrade.kind()).isEqualTo(Downgrade.NONE);
        assertThat(downgrade.isDowngraded()).isFalse();
    }

    @Test
    @DisplayName("guard_没有候选_不降级")
    void emptyResultsMeanNoDowngrade() {
        assertThat(guard.downgrade(List.of(), Mode.WARM, Stage.ACKNOWLEDGE_EMOTION,
                content.hints(), content.hintFallback()).kind()).isEqualTo(Downgrade.NONE);
        assertThat(guard.downgrade(null, Mode.WARM, Stage.ACKNOWLEDGE_EMOTION,
                content.hints(), content.hintFallback()).kind()).isEqualTo(Downgrade.NONE);
    }

    @Test
    @DisplayName("guard_安全句也空_内容缺陷直接抛错")
    void blankFallbackIsContentDefect() {
        assertThatThrownBy(() -> guard.downgrade(List.of(rejected("B-13")),
                Mode.WARM, Stage.ACKNOWLEDGE_EMOTION, List.of(), "  "))
                .isInstanceOf(IllegalStateException.class)
                .hasMessageContaining("兜底句为空");
    }
}
