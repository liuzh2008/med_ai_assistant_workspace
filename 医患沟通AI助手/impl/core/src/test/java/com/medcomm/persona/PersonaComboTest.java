package com.medcomm.persona;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

import com.medcomm.testing.PersonaFixture;
import com.medcomm.testing.TestContent;
import java.util.List;
import java.util.Map;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;

/**
 * 周期 4（T4 组合校验与难度分）。
 *
 * <p>红：沉默型 + 理解力极低必须标高阶并提示"不适合入门"；难度分必须落在 1–5。
 * 绿：规则组合表 + 加权求和。重构：权重外置为配置（personas.json）。
 */
class PersonaComboTest {

    private final PersonasAsset personas = TestContent.real().personas();
    private final DifficultyScorer scorer = DifficultyScorer.from(personas);
    private final ComboValidator validator = new ComboValidator(scorer);

    @Test
    @DisplayName("persona_沉默型且理解力极低_标高阶")
    void silentAndVeryLowIsAdvancedOnly() {
        Persona mother = personas.persona("P-06").orElseThrow();

        ComboVerdict verdict = validator.validate(mother);

        assertThat(verdict.status()).isEqualTo(ComboVerdict.Status.ADVANCED_ONLY);
        assertThat(verdict.level()).isEqualTo(ComboVerdict.Level.ADVANCED);
        assertThat(verdict.notes()).anySatisfy(note -> assertThat(note).contains("不适合入门"));
        assertThat(verdict.admissible()).isTrue();
    }

    @Test
    @DisplayName("persona_群体型只有一人到场_拒绝")
    void groupWithoutCrowdIsBlocked() {
        Persona group = personas.persona("P-05").orElseThrow();
        Persona solo = PersonaFixture.with(group, "presence", "SINGLE");

        ComboVerdict verdict = validator.validate(solo);

        assertThat(verdict.status()).isEqualTo(ComboVerdict.Status.BLOCKED);
        assertThat(verdict.admissible()).isFalse();
        assertThat(verdict.notes()).anySatisfy(note -> assertThat(note).contains("拒绝"));
    }

    @Test
    @DisplayName("persona_沉默型与群体到场矛盾_拒绝")
    void silentInCrowdIsBlocked() {
        Persona silent = personas.persona("P-03").orElseThrow();
        Persona crowd = PersonaFixture.with(silent, "presence", "CROWD");

        assertThat(validator.validate(crowd).status()).isEqualTo(ComboVerdict.Status.BLOCKED);
    }

    @Test
    @DisplayName("persona_施压型带律师筹码_只放考核档")
    void pressingWithLawyerIsExamOnly() {
        Persona pressing = personas.persona("P-04").orElseThrow();

        ComboVerdict verdict = validator.validate(pressing);

        assertThat(verdict.status()).isEqualTo(ComboVerdict.Status.ADVANCED_ONLY);
        assertThat(verdict.level()).isEqualTo(ComboVerdict.Level.EXPERT);
        assertThat(verdict.notes()).anySatisfy(note -> assertThat(note).contains("考核档"));
    }

    @Test
    @DisplayName("difficulty_落在1到5")
    void difficultyAlwaysWithinRange() {
        for (Persona persona : personas.personas()) {
            assertThat(scorer.difficulty(persona))
                    .as("画像 %s 的难度分", persona.id())
                    .isBetween(1, 5);
            assertThat(validator.validate(persona).difficulty()).isBetween(1, 5);
        }
    }

    @Test
    @DisplayName("difficulty_两个画像可比较_理性儿子低于施压家长")
    void difficultyComparableAcrossPersonas() {
        int rationalSon = scorer.difficulty(personas.persona("P-01").orElseThrow());
        int pressingParent = scorer.difficulty(personas.persona("P-04").orElseThrow());

        assertThat(rationalSon).isLessThan(pressingParent);
        assertThat(rationalSon).isEqualTo(2);
        assertThat(pressingParent).isEqualTo(5);
    }

    @Test
    @DisplayName("difficulty_分解可解释_逐项加权")
    void breakdownIsExplainable() {
        Persona daughter = personas.persona("P-02").orElseThrow();
        Map<String, Integer> breakdown = scorer.breakdown(daughter);

        assertThat(breakdown).containsKeys("personality", "comprehension", "easeDifficulty", "chips");
        assertThat(breakdown.get("personality")).isEqualTo(2);
        assertThat(breakdown.get("easeDifficulty")).isEqualTo(2);
        assertThat(breakdown.values().stream().mapToInt(Integer::intValue).sum())
                .isEqualTo(scorer.score(daughter));
    }

    @Test
    @DisplayName("persona_难度权重缺失时按0处理_不抛错")
    void missingWeightsAreZero() {
        DifficultyScorer empty = new DifficultyScorer(Map.of());
        assertThat(empty.score(personas.persona("P-04").orElseThrow())).isZero();
        assertThat(empty.difficulty(personas.persona("P-04").orElseThrow())).isEqualTo(1);
    }

    @Test
    @DisplayName("persona_空筹码与缺失字段_按0处理")
    void blankAttributesScoreZero() {
        Persona rational = personas.persona("P-01").orElseThrow();

        Persona noChips = PersonaFixture.with(rational, "chips", List.of());
        assertThat(scorer.breakdown(noChips).get("chips")).isZero();

        Persona noPersonality = PersonaFixture.with(rational, "personality", null);
        assertThat(scorer.breakdown(noPersonality).get("personality")).isZero();
        assertThat(scorer.difficulty(noPersonality)).isBetween(1, 5);
    }

    @Test
    @DisplayName("persona_空画像被拒绝")
    void nullPersonaRejected() {
        assertThatThrownBy(() -> validator.validate(null)).isInstanceOf(IllegalArgumentException.class);
        assertThatThrownBy(() -> scorer.difficulty(null)).isInstanceOf(IllegalArgumentException.class);
    }

    @Test
    @DisplayName("persona_六画像刚好覆盖四档难度")
    void profileSpreadCoversLevels() {
        List<Integer> difficulties = personas.personas().stream().map(scorer::difficulty).toList();
        assertThat(difficulties).contains(2).contains(4).contains(5);
    }
}
