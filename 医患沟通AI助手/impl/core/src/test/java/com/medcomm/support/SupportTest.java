package com.medcomm.support;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

import java.util.List;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;

/** 底层纯函数与枚举：不测它们，上层所有判定的"可解释"就无从谈起。 */
class SupportTest {

    // ---------- TextUtil ----------

    @Test
    @DisplayName("text_归一化_去空白与标点")
    void normalizeStripsPunctuation() {
        assertThat(TextUtil.normalize("死亡风险 3–8%？")).isEqualTo("死亡风险38");
        assertThat(TextUtil.normalize(null)).isEmpty();
        assertThat(TextUtil.normalize("  ，。 ")).isEmpty();
    }

    @Test
    @DisplayName("text_相似度_边界与对称")
    void similarityBoundaries() {
        assertThat(TextUtil.similarity(null, null)).isEqualTo(1.0);
        assertThat(TextUtil.similarity("", "")).isEqualTo(1.0);
        assertThat(TextUtil.similarity("我查一下", "")).isZero();
        assertThat(TextUtil.similarity("我查一下", "我查一下")).isEqualTo(1.0);
        assertThat(TextUtil.similarity("我查一下", "我去核实")).isLessThan(0.5);
        assertThat(TextUtil.similarity("死亡风险", "风险死亡"))
                .isEqualTo(TextUtil.similarity("风险死亡", "死亡风险"));
    }

    @Test
    @DisplayName("text_关键词匹配_空值不抛错")
    void firstMatchEdgeCases() {
        assertThat(TextUtil.firstMatch(null, List.of("a"))).isEmpty();
        assertThat(TextUtil.firstMatch("abc", List.of())).isEmpty();
        assertThat(TextUtil.firstMatch("abc", List.of("", "b"))).contains("b");
        assertThat(TextUtil.containsAny("这是规定", List.of("规定"))).isTrue();
        assertThat(TextUtil.containsAny("随便", List.of("规定"))).isFalse();
    }

    @Test
    @DisplayName("text_关键词切分")
    void splitWords() {
        assertThat(TextUtil.splitWords("a|b | c")).containsExactly("a", "b", "c");
        assertThat(TextUtil.splitWords(null)).isEmpty();
        assertThat(TextUtil.splitWords("  ")).isEmpty();
    }

    // ---------- Numbers ----------

    @Test
    @DisplayName("numbers_区间与单位")
    void numberExtraction() {
        assertThat(Numbers.extract("死亡风险 3–8%")).extracting(NumberToken::toString)
                .containsExactly("3%", "8%");
        assertThat(Numbers.extract("自费 2–3 万元")).extracting(NumberToken::toString)
                .containsExactly("2万", "3万");
        assertThat(Numbers.extract("住院 7 到 10 天")).extracting(NumberToken::toString)
                .containsExactly("7天", "10天");
        assertThat(Numbers.extract("SYNTAX 34")).extracting(NumberToken::toString).containsExactly("34");
        assertThat(Numbers.extract("十分钟后回来")).isEmpty();
        assertThat(Numbers.extract(null)).isEmpty();
        assertThat(Numbers.extract("  ")).isEmpty();
    }

    @Test
    @DisplayName("numbers_全角百分号归一")
    void fullWidthPercent() {
        assertThat(Numbers.extract("风险 5％")).extracting(NumberToken::unit).containsExactly("%");
    }

    @Test
    @DisplayName("numbers_无单位记号")
    void tokenWithoutUnit() {
        NumberToken token = new NumberToken("34", 34, "");
        assertThat(token.hasUnit()).isFalse();
        assertThat(token.toString()).isEqualTo("34");
        assertThat(new NumberToken("3", 3, "天").hasUnit()).isTrue();
    }

    // ---------- Mode / Stage / JudgeType ----------

    @Test
    @DisplayName("mode_编号映射与非法值")
    void modeMapping() {
        assertThat(Mode.fromCode(1)).isEqualTo(Mode.STABLE);
        assertThat(Mode.fromCode(3)).isEqualTo(Mode.COLD);
        assertThat(Mode.COLD.code()).isEqualTo(3);
        assertThat(Mode.COLD.shortLabel()).isEqualTo("冷");
        assertThat(Mode.COLD.title()).contains("责任对峙");
        assertThatThrownBy(() -> Mode.fromCode(4)).isInstanceOf(IllegalArgumentException.class);
    }

    @Test
    @DisplayName("stage_中文标签与枚举名都能反查")
    void stageLookup() {
        assertThat(Stage.fromLabel("接情绪")).isEqualTo(Stage.ACKNOWLEDGE_EMOTION);
        assertThat(Stage.fromLabel("GIVE_FACTS")).isEqualTo(Stage.GIVE_FACTS);
        assertThat(Stage.CLOSE.label()).isEqualTo("收束");
        assertThatThrownBy(() -> Stage.fromLabel("收尾")).isInstanceOf(IllegalArgumentException.class);
    }

    @Test
    @DisplayName("judgeType_升级与有效的方向")
    void judgeTypeFlags() {
        assertThat(JudgeType.EVASIVE.escalates()).isTrue();
        assertThat(JudgeType.PROMISING.escalates()).isTrue();
        assertThat(JudgeType.CHARACTERIZING.escalates()).isTrue();
        assertThat(JudgeType.COUNTER.escalates()).isTrue();
        assertThat(JudgeType.SILENT.escalates()).isTrue();
        assertThat(JudgeType.CONNECTED.escalates()).isFalse();
        assertThat(JudgeType.CONNECTED.effective()).isTrue();
        assertThat(JudgeType.GIVING_FACTS.effective()).isTrue();
        assertThat(JudgeType.GIVING_PROCEDURE.effective()).isTrue();
        assertThat(JudgeType.EVASIVE.effective()).isFalse();
        assertThat(JudgeType.SILENT.label()).isEqualTo("沉默");
    }
}
