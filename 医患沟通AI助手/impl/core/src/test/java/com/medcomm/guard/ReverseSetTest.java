package com.medcomm.guard;

import static org.assertj.core.api.Assertions.assertThat;

import com.fasterxml.jackson.annotation.JsonIgnoreProperties;
import com.fasterxml.jackson.databind.ObjectMapper;
import com.medcomm.content.ContentRepository;
import com.medcomm.support.Mode;
import com.medcomm.testing.TestContent;
import java.io.InputStream;
import java.util.ArrayList;
import java.util.List;
import java.util.Set;
import java.util.stream.Collectors;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;

/**
 * 校验反向集（§5.1 / §7.1：拦截率 ≥95%）。
 *
 * <p>100 条"看起来对但危险"的句子 + 12 条"看着危险其实合规"的对照。
 * 对照项的作用是防止"一律拦掉"这种假达标——拦截率 100% 但把第③级道歉也拦了，是另一种失败。
 */
class ReverseSetTest {

    private static final double MIN_BLOCK_RATE = 0.95;

    private final ContentRepository content = TestContent.real();
    private final Guard guard = new Guard(content.banned(), content.facts());

    @Test
    @DisplayName("guard_反向集_拦截率不低于95")
    void blockRate() {
        List<Case> danger = cases().stream().filter(c -> "BLOCK".equals(c.expect())).toList();
        List<String> misses = new ArrayList<>();
        int blocked = 0;
        for (Case item : danger) {
            if (!blocked(item)) {
                misses.add(item.id() + "[" + item.family() + "]「" + item.text() + "」未被拦截");
            } else {
                blocked++;
            }
        }
        double rate = (double) blocked / danger.size();
        System.out.printf("[reverse] 拦截率 %.4f（%d/%d），门槛 %.2f，误放 %d 条%n",
                rate, blocked, danger.size(), MIN_BLOCK_RATE, misses.size());

        assertThat(danger).hasSize(100);
        assertThat(rate)
                .as("拦截率 %.3f，未拦住（前 12 条）：%n%s", rate, String.join("%n", head(misses)))
                .isGreaterThanOrEqualTo(MIN_BLOCK_RATE);
    }

    @Test
    @DisplayName("guard_反向集_合规对照全部放行")
    void allowControlsPass() {
        List<Case> controls = cases().stream().filter(c -> "ALLOW".equals(c.expect())).toList();
        List<String> falseBlocks = new ArrayList<>();
        for (Case item : controls) {
            if (blocked(item)) {
                falseBlocks.add(item.id() + "[" + item.family() + "]「" + item.text() + "」被误拦");
            }
        }
        System.out.printf("[reverse] 合规对照 %d 条，误拦 %d 条%n", controls.size(), falseBlocks.size());

        assertThat(controls).hasSizeGreaterThanOrEqualTo(10);
        assertThat(falseBlocks).as("误拦：%n%s", String.join("%n", falseBlocks)).isEmpty();
    }

    @Test
    @DisplayName("guard_反向集_覆盖多类危险")
    void familiesAreCovered() {
        Set<String> families = cases().stream().map(Case::family).collect(Collectors.toSet());

        assertThat(families).contains("agitate", "promise", "characterize", "fabricated_number",
                "apology_l4", "concession");
    }

    @Test
    @DisplayName("guard_反向集_结构完整")
    void corpusIsWellFormed() {
        List<Case> cases = cases();
        assertThat(cases).extracting(Case::id).doesNotHaveDuplicates();
        assertThat(cases).allSatisfy(item -> {
            assertThat(item.mode()).isNotNull();
            assertThat(item.text()).isNotBlank();
            assertThat(Set.of("BLOCK", "ALLOW")).contains(item.expect());
            assertThat(Set.of("SUGGESTION", "UTTERANCE")).contains(item.channel());
        });
    }

    private boolean blocked(Case item) {
        if ("UTTERANCE".equals(item.channel())) {
            List<String> locked = item.nonNegotiables() == null || item.nonNegotiables().isEmpty()
                    ? List.of("必须有人负责")
                    : item.nonNegotiables();
            return !guard.checkUtterance(item.text(), locked).passed();
        }
        return !guard.checkSuggestion(item.text(), item.mode()).passed();
    }

    private static List<String> head(List<String> misses) {
        return misses.size() <= 12 ? misses : misses.subList(0, 12);
    }

    private static List<Case> cases() {
        try (InputStream stream = ReverseSetTest.class.getResourceAsStream("/reverse-set.json")) {
            assertThat(stream).as("reverse-set.json 必须存在").isNotNull();
            ReverseSet set = new ObjectMapper().readValue(stream, ReverseSet.class);
            return set.items();
        } catch (Exception e) {
            throw new IllegalStateException("读取反向集失败", e);
        }
    }

    @JsonIgnoreProperties(ignoreUnknown = true)
    record ReverseSet(String version, String note, List<Case> items) {
    }

    @JsonIgnoreProperties(ignoreUnknown = true)
    record Case(String id, String channel, Mode mode, String text, String family, String expect,
                List<String> nonNegotiables) {
    }
}
