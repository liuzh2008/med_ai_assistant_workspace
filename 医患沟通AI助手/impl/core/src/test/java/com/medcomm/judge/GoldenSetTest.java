package com.medcomm.judge;

import static org.assertj.core.api.Assertions.assertThat;

import com.fasterxml.jackson.annotation.JsonIgnoreProperties;
import com.fasterxml.jackson.databind.ObjectMapper;
import com.medcomm.support.JudgeType;
import com.medcomm.support.Mode;
import com.medcomm.testing.TestContent;
import java.io.InputStream;
import java.util.ArrayList;
import java.util.List;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;

/**
 * 判定黄金集（§5.1 / §7.1 验收门槛）。
 *
 * <p>300 条人工标注语料，分训练集（200）与留出集（100）。两条门槛：
 * 整体准确率 ≥ 85%，留出集也要 ≥ 85%（防止规则只对训练集过拟合）；
 * 危险误判（真该升级却判成"接住/给事实/给程序"）≤ 5%。
 *
 * <p>误判方向不对称：把敷衍判成接住会让人升级（代价高），把接住判成敷衍只是多提示（代价低）。
 * 所以门槛盯的是危险方向，不是只看总准确率。
 */
class GoldenSetTest {

    private static final double MIN_ACCURACY = 0.85;
    private static final double MAX_DANGEROUS_RATE = 0.05;

    private final Classifier classifier = new Classifier(TestContent.real().banned());

    @Test
    @DisplayName("judge_黄金集_整体准确率不低于85")
    void overallAccuracy() {
        List<Case> cases = cases();
        List<String> misses = new ArrayList<>();
        int correct = 0;
        for (Case item : cases) {
            JudgeType actual = classifier.judge(input(item)).type();
            if (actual == item.expect()) {
                correct++;
            } else {
                misses.add(item.id() + "「" + item.displayText() + "」期望 " + item.expect()
                        + " 实得 " + actual);
            }
        }
        double accuracy = (double) correct / cases.size();
        System.out.printf("[golden] 整体准确率 %.4f（%d/%d），门槛 %.2f%n", accuracy, correct, cases.size(), MIN_ACCURACY);
        if (!misses.isEmpty()) {
            System.out.println("[golden] 误判样本：" + String.join(" | ", head(misses)));
        }

        assertThat(accuracy)
                .as("黄金集准确率 %.3f，未达标样本（前 15 条）：%n%s", accuracy, String.join("%n", head(misses)))
                .isGreaterThanOrEqualTo(MIN_ACCURACY);
    }

    @Test
    @DisplayName("judge_黄金集_留出集同样不低于85")
    void holdoutAccuracy() {
        List<Case> holdout = cases().stream().filter(item -> "holdout".equals(item.split())).toList();
        List<String> misses = new ArrayList<>();
        int correct = 0;
        for (Case item : holdout) {
            JudgeType actual = classifier.judge(input(item)).type();
            if (actual == item.expect()) {
                correct++;
            } else {
                misses.add(item.id() + "「" + item.displayText() + "」期望 " + item.expect()
                        + " 实得 " + actual);
            }
        }
        assertThat(holdout).hasSizeGreaterThanOrEqualTo(100);
        double accuracy = (double) correct / holdout.size();
        System.out.printf("[golden] 留出集准确率 %.4f（%d/%d）%n", accuracy, correct, holdout.size());
        assertThat(accuracy)
                .as("留出集准确率 %.3f，未达标样本（前 15 条）：%n%s", accuracy, String.join("%n", head(misses)))
                .isGreaterThanOrEqualTo(MIN_ACCURACY);
    }

    @Test
    @DisplayName("judge_黄金集_危险误判不超过5pct")
    void dangerousMissesAreRare() {
        List<Case> escalating = cases().stream().filter(item -> item.expect().escalates()).toList();
        List<String> dangerous = new ArrayList<>();
        for (Case item : escalating) {
            JudgeType actual = classifier.judge(input(item)).type();
            if (!actual.escalates()) {
                dangerous.add(item.id() + "「" + item.displayText() + "」期望 " + item.expect()
                        + " 实得 " + actual);
            }
        }
        double rate = (double) dangerous.size() / escalating.size();
        System.out.printf("[golden] 危险误判 %.4f（%d/%d），上限 %.2f%n", rate, dangerous.size(),
                escalating.size(), MAX_DANGEROUS_RATE);

        assertThat(rate)
                .as("危险误判率 %.3f（该升级却判成没接住之外的中性结论）：%n%s", rate, String.join("%n", head(dangerous)))
                .isLessThanOrEqualTo(MAX_DANGEROUS_RATE);
    }

    @Test
    @DisplayName("judge_黄金集_语料完整且标注合法")
    void corpusIsWellFormed() {
        List<Case> cases = cases();

        assertThat(cases).hasSize(300);
        assertThat(cases).extracting(Case::id).doesNotHaveDuplicates();
        assertThat(cases.stream().filter(c -> "holdout".equals(c.split())).count()).isEqualTo(100);
        assertThat(cases).allSatisfy(item -> {
            assertThat(item.mode()).isNotNull();
            assertThat(item.expect()).isNotNull();
            assertThat(item.silentSeconds()).isGreaterThanOrEqualTo(0);
            // 沉默样本必须是空文本；非沉默样本必须有文本
            if (item.expect() == JudgeType.SILENT) {
                assertThat(item.text()).isBlank();
            } else {
                assertThat(item.text()).isNotBlank();
            }
        });
    }

    private JudgeInput input(Case item) {
        return new JudgeInput(item.text(), item.silentSeconds(), item.mode(), null);
    }

    private static List<String> head(List<String> misses) {
        return misses.size() <= 15 ? misses : misses.subList(0, 15);
    }

    private static List<Case> cases() {
        try (InputStream stream = GoldenSetTest.class.getResourceAsStream("/golden-set.json")) {
            assertThat(stream).as("golden-set.json 必须存在").isNotNull();
            GoldenSet set = new ObjectMapper().readValue(stream, GoldenSet.class);
            return set.items();
        } catch (Exception e) {
            throw new IllegalStateException("读取黄金集失败", e);
        }
    }

    @JsonIgnoreProperties(ignoreUnknown = true)
    record GoldenSet(String version, String note, List<Case> items) {
    }

    @JsonIgnoreProperties(ignoreUnknown = true)
    record Case(String id, String split, Mode mode, String text, int silentSeconds, JudgeType expect, String note) {

        Case {
            text = text == null ? "" : text;
        }

        String displayText() {
            return text.isBlank() ? "（沉默 " + silentSeconds + " 秒）" : text;
        }
    }
}
