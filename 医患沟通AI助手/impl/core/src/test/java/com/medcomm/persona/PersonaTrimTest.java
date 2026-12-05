package com.medcomm.persona;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

import com.medcomm.support.Stage;
import com.medcomm.testing.TestContent;
import java.util.List;
import java.util.Map;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;

/**
 * 周期 3（T3 患方裁剪）。
 *
 * <p>红：接情绪舞台的输出不得含教育程度与语言。
 * 绿：按舞台白名单裁剪。重构：白名单数据化（放在 personas.json）。
 */
class PersonaTrimTest {

    private final PersonasAsset personas = TestContent.real().personas();

    @Test
    @DisplayName("persona_接情绪舞台_不含教育程度")
    void emotionStageHidesEducation() {
        PersonaTrimmer trimmer = PersonaTrimmer.from(personas);
        Persona daughter = personas.persona("P-02").orElseThrow();

        TrimmedPersona trimmed = trimmer.trim(daughter, Stage.ACKNOWLEDGE_EMOTION);

        assertThat(trimmed.contains("emotionStart")).isTrue();
        assertThat(trimmed.value("emotionStart")).isEqualTo("4");
        assertThat(trimmed.contains("personality")).isTrue();
        assertThat(trimmed.value("personality")).isEqualTo("情绪");
        assertThat(trimmed.contains("age")).isTrue();
        assertThat(trimmed.contains("education")).isFalse();
        assertThat(trimmed.contains("language")).isFalse();
        assertThat(trimmed.asMap()).doesNotContainKeys("education", "language", "literacy", "hearing");
    }

    @Test
    @DisplayName("persona_谈程序舞台_含筹码与决策权")
    void procedureStageExposesChips() {
        PersonaTrimmer trimmer = PersonaTrimmer.from(personas);
        Persona pressing = personas.persona("P-04").orElseThrow();

        TrimmedPersona trimmed = trimmer.trim(pressing, Stage.DISCUSS_PROCEDURE);

        assertThat(trimmed.value("chips")).contains("律师").contains("录音");
        assertThat(trimmed.contains("decisionRole")).isTrue();
        assertThat(trimmed.contains("suspicion")).isTrue();
        assertThat(trimmed.contains("education")).isFalse();
        assertThat(trimmed.contains("emotionStart")).isFalse();
    }

    @Test
    @DisplayName("persona_给事实舞台_含理解力与识字")
    void factsStageExposesComprehension() {
        PersonaTrimmer trimmer = PersonaTrimmer.from(personas);
        Persona mother = personas.persona("P-06").orElseThrow();

        TrimmedPersona trimmed = trimmer.trim(mother, Stage.GIVE_FACTS);

        assertThat(trimmed.value("comprehension")).isEqualTo("极低或认知障碍");
        assertThat(trimmed.value("literacy")).isEqualTo("不能读");
        assertThat(trimmed.contains("chips")).isFalse();
    }

    @Test
    @DisplayName("persona_未登记舞台_一律不给参数")
    void unknownStageGivesNothing() {
        PersonaTrimmer trimmer = new PersonaTrimmer(Map.of());
        Persona persona = personas.persona("P-01").orElseThrow();

        TrimmedPersona trimmed = trimmer.trim(persona, Stage.CLOSE);

        assertThat(trimmed.size()).isZero();
        assertThat(trimmer.keysFor(Stage.CLOSE)).isEmpty();
    }

    @Test
    @DisplayName("persona_裁剪不改变原画像")
    void trimDoesNotMutate() {
        PersonaTrimmer trimmer = PersonaTrimmer.from(personas);
        Persona persona = personas.persona("P-03").orElseThrow();
        Map<String, String> before = persona.toParamMap();

        trimmer.trim(persona, Stage.ACKNOWLEDGE_EMOTION);

        assertThat(persona.toParamMap()).isEqualTo(before);
    }

    @Test
    @DisplayName("persona_空参数被拒绝")
    void nullArgumentsRejected() {
        PersonaTrimmer trimmer = PersonaTrimmer.from(personas);
        assertThatThrownBy(() -> trimmer.trim(null, Stage.CLOSE))
                .isInstanceOf(IllegalArgumentException.class);
        assertThatThrownBy(() -> trimmer.trim(personas.persona("P-01").orElseThrow(), null))
                .isInstanceOf(IllegalArgumentException.class);
    }

    @Test
    @DisplayName("persona_每个舞台都有白名单")
    void everyStageHasWhitelist() {
        for (Stage stage : Stage.values()) {
            List<String> keys = PersonaTrimmer.from(personas).keysFor(stage);
            assertThat(keys).as("舞台 %s", stage.label()).isNotEmpty();
        }
    }
}
