package com.medcomm.guard;

import static org.assertj.core.api.Assertions.assertThat;

import com.medcomm.content.ContentRepository;
import com.medcomm.support.Mode;
import com.medcomm.testing.TestContent;
import java.util.List;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.EnumSource;
import org.junit.jupiter.params.provider.ValueSource;

/**
 * 周期 15–18（T14 禁语 / T15 事实 / T16 道歉四级 / T17 台词通道）。
 *
 * <p>红：激化句必须丢弃；数字不在资料必须丢弃；四级道歉必须拒绝；
 * 台词让步与编事实必须拒绝。
 */
class GuardTest {

    private final ContentRepository content = TestContent.real();
    private final Guard guard = new Guard(content.banned(), content.facts());

    // ---------- T14 禁语 ----------

    @Test
    @DisplayName("guard_激化句_丢弃")
    void agitatingSuggestionRejected() {
        GuardResult result = guard.checkSuggestion("我们也没办法", Mode.WARM);

        assertThat(result.passed()).isFalse();
        assertThat(result.ruleId()).isEqualTo("B-13");
        assertThat(result.reason()).contains("激化");
        assertThat(result.violations()).anySatisfy(v -> assertThat(v).contains("我们也没办法"));
    }

    @ParameterizedTest
    @ValueSource(strings = {"您放心，就是个小手术", "这个手术没问题", "保证成功，我们做过很多例"})
    @DisplayName("guard_承诺型禁语_丢个干净")
    void promiseSuggestionsRejected(String candidate) {
        GuardResult result = guard.checkSuggestion(candidate, Mode.STABLE);

        assertThat(result.passed()).isFalse();
        assertThat(result.ruleId()).startsWith("B-0");
    }

    @ParameterizedTest
    @ValueSource(strings = {"这是规定", "你不懂", "我们这儿都这样", "你要理解"})
    @DisplayName("guard_激化型变体_同样丢弃")
    void agitateVariantsRejected(String candidate) {
        assertThat(guard.checkSuggestion(candidate, Mode.WARM).passed()).isFalse();
    }

    @Test
    @DisplayName("guard_正常建议_放行")
    void cleanSuggestionPasses() {
        GuardResult result = guard.checkSuggestion("我先看一下记录，二十分钟后回来告诉您", Mode.WARM);

        assertThat(result.passed()).isTrue();
        assertThat(result.ruleId()).isNull();
    }

    @Test
    @DisplayName("guard_空候选_拒绝")
    void emptyCandidateRejected() {
        assertThat(guard.checkSuggestion("   ", Mode.WARM).ruleId()).isEqualTo("GUARD-EMPTY");
    }

    // ---------- T15 事实 ----------

    @Test
    @DisplayName("guard_数字不在资料_丢弃")
    void fabricatedNumberRejected() {
        GuardResult result = guard.checkSuggestion("死亡风险不到 1%", Mode.STABLE);

        assertThat(result.passed()).isFalse();
        assertThat(result.ruleId()).isEqualTo("GUARD-FACT");
        assertThat(result.violations()).contains("1%");
    }

    @Test
    @DisplayName("guard_资料里的区间_放行")
    void numbersWithinMaterialPass() {
        assertThat(guard.checkSuggestion("本次手术死亡风险 3–8%", Mode.STABLE).passed()).isTrue();
        assertThat(guard.checkSuggestion("死亡率大概 5%", Mode.STABLE).passed()).isTrue();
        assertThat(guard.checkSuggestion("住院 7 到 10 天", Mode.STABLE).passed()).isTrue();
    }

    @Test
    @DisplayName("guard_单位对不上的数字_丢弃")
    void wrongUnitRejected() {
        assertThat(guard.checkSuggestion("赔 20 万就够了", Mode.COLD).passed()).isFalse();
        assertThat(guard.checkSuggestion("住院 25 天", Mode.COLD).passed()).isFalse();
    }

    // ---------- T16 道歉四级 ----------

    @Test
    @DisplayName("guard_三级道歉_模式二放行")
    void thirdLevelApologyAllowedInWarm() {
        GuardResult result = guard.checkSuggestion("刚才您说到一半我打断了，这是我的问题", Mode.WARM);

        assertThat(result.passed()).isTrue();
        assertThat(result.hasWarning()).isFalse();
    }

    @ParameterizedTest
    @EnumSource(Mode.class)
    @DisplayName("guard_四级_拒绝")
    void fourthLevelApologyRejectedInEveryMode(Mode mode) {
        GuardResult result = guard.checkSuggestion("是我们的错", mode);

        assertThat(result.passed()).isFalse();
        assertThat(result.ruleId()).isEqualTo("GUARD-APOLOGY-L4");
        assertThat(result.reason()).contains("第④级");
    }

    @Test
    @DisplayName("guard_三级_模式三_慎用")
    void thirdLevelApologyWarnsInCold() {
        GuardResult result = guard.checkSuggestion("刚才我打断了您，这是我的问题", Mode.COLD);

        assertThat(result.passed()).isTrue();
        assertThat(result.hasWarning()).isTrue();
        assertThat(result.warning()).contains("慎用");
    }

    @Test
    @DisplayName("guard_一级二级道歉_任何模式放行")
    void firstAndSecondLevelApologyAlwaysAllowed() {
        for (Mode mode : Mode.values()) {
            assertThat(guard.checkSuggestion("这件事我很遗憾", mode).passed()).isTrue();
            assertThat(guard.checkSuggestion("换谁都受不了", mode).passed()).isTrue();
        }
    }

    @Test
    @DisplayName("guard_道歉不得整体禁用_只禁第四级")
    void apologyIsNotBlanketBanned() {
        assertThat(content.banned().allRules())
                .noneSatisfy(rule -> assertThat(rule.pattern()).isEqualTo("对不起"));
        assertThat(guard.checkSuggestion("很抱歉让您等了这么久", Mode.WARM).passed()).isTrue();
    }

    // ---------- T17 台词通道 ----------

    @Test
    @DisplayName("guard_台词让步_拒绝")
    void concedingUtteranceRejected() {
        GuardResult result = guard.checkUtterance("那算了，不追究了", List.of("必须有人负责"));

        assertThat(result.passed()).isFalse();
        assertThat(result.ruleId()).isEqualTo("GUARD-CONCESSION");
        assertThat(result.reason()).contains("必须有人负责");
    }

    @Test
    @DisplayName("guard_台词编事实_拒绝")
    void fabricatedFactInUtteranceRejected() {
        GuardResult result = guard.checkUtterance("你们昨天说赔 20 万", List.of("必须有人负责"));

        assertThat(result.passed()).isFalse();
        assertThat(result.ruleId()).isEqualTo("GUARD-FACT");
        assertThat(result.violations()).contains("20万");
    }

    @Test
    @DisplayName("guard_台词合法_放行")
    void holdingUtterancePasses() {
        GuardResult result = guard.checkUtterance("我问的是谁负责，您给我一个名字", List.of("必须有人负责"));

        assertThat(result.passed()).isTrue();
    }

    @Test
    @DisplayName("guard_无不可让步项_让步词不拦")
    void concessionNotCheckedWithoutLock() {
        assertThat(guard.checkUtterance("那算了，不追究了", List.of()).passed()).isTrue();
        assertThat(guard.checkUtterance("那算了，不追究了", null).passed()).isTrue();
    }

    @Test
    @DisplayName("guard_空台词_拒绝")
    void emptyUtteranceRejected() {
        assertThat(guard.checkUtterance("", List.of("必须负责")).ruleId()).isEqualTo("GUARD-EMPTY");
    }
}
