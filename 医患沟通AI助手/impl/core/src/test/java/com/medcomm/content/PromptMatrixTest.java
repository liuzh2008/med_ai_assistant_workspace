package com.medcomm.content;

import static org.assertj.core.api.Assertions.assertThat;

import com.medcomm.support.HintLevel;
import com.medcomm.support.Mode;
import com.medcomm.support.Timing;
import com.medcomm.testing.TestContent;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;

/** 提示矩阵与 Composer 模板：都必须是数据，且 9 格齐全。 */
class PromptMatrixTest {

    private final ContentRepository content = TestContent.real();

    @Test
    @DisplayName("matrix_九格齐全")
    void nineCells() {
        PromptMatrix matrix = content.promptMatrix();

        assertThat(matrix.complete()).isTrue();
        assertThat(matrix.cells()).hasSize(9);
    }

    @Test
    @DisplayName("matrix_模式一事后为主_模式二即时_模式三混合")
    void timingsMatchDesign() {
        PromptMatrix matrix = content.promptMatrix();

        assertThat(matrix.cell(Mode.STABLE, HintLevel.NOVICE).orElseThrow().timing()).isEqualTo(Timing.PASSIVE);
        assertThat(matrix.cell(Mode.WARM, HintLevel.GUIDED).orElseThrow().timing()).isEqualTo(Timing.IMMEDIATE);
        assertThat(matrix.cell(Mode.COLD, HintLevel.NOVICE).orElseThrow().timing()).isEqualTo(Timing.MIXED);
        assertThat(matrix.cell(Mode.COLD, HintLevel.EXAM).orElseThrow().timing()).isEqualTo(Timing.AFTER);
    }

    @Test
    @DisplayName("matrix_格子里必须说清给什么")
    void cellsSayWhatToGive() {
        PromptMatrix matrix = content.promptMatrix();

        matrix.cells().forEach(cell -> assertThat(cell.gives()).as("%s/%s", cell.mode(), cell.level()).isNotEmpty());
        assertThat(matrix.cell(Mode.COLD, HintLevel.NOVICE).orElseThrow().gives())
                .anySatisfy(give -> assertThat(give).contains("程序话术"));
    }

    @Test
    @DisplayName("matrix_无匹配返回空")
    void missingCellIsEmpty() {
        assertThat(content.promptMatrix().cell(null, HintLevel.EXAM)).isEmpty();
        assertThat(content.promptMatrix().cell(Mode.COLD, null)).isEmpty();
    }

    @Test
    @DisplayName("template_五槽位占位符齐全")
    void templatePlaceholders() {
        ComposerTemplate template = content.promptTemplate();

        assertThat(template.hasAllPlaceholders()).isTrue();
        assertThat(template.system()).contains("只能从").contains("JSON");
        assertThat(template.maxSuggestions()).isEqualTo(3);
        assertThat(template.allowedSourceTypes()).containsExactly("card", "hint", "procedure");
        assertThat(template.appliesTo(Mode.COLD, com.medcomm.support.Stage.DISCUSS_PROCEDURE)).isTrue();
    }
}
