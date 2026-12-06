package com.medcomm.content;

import com.fasterxml.jackson.databind.node.ArrayNode;
import com.fasterxml.jackson.databind.node.ObjectNode;
import com.medcomm.testing.TestContent;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;

/**
 * 清单库从"单文件单清单"改为"单文件多清单"后的结构测试。
 *
 * <p>改这一处的原因：新增的 PCI 术前沟通场景需要自己的八项清单（含 CMR 排队），
 * 与 U1 的择期手术清单不是同一套；共用一份会把"必须讲 CMR"错算进 U1 的覆盖里。
 */
class ChecklistBundleTest {

    @Test
    @DisplayName("checklists_两份清单_各自绑定单元")
    void loadsTwoChecklists() {
        ContentRepository repository = TestContent.real();

        org.assertj.core.api.Assertions.assertThat(repository.checklists()).hasSize(2);
        org.assertj.core.api.Assertions.assertThat(repository.checklist("C-U1-PREOP")).isPresent();
        org.assertj.core.api.Assertions.assertThat(repository.checklist("C-PCI-PREOP")).isPresent();
        org.assertj.core.api.Assertions.assertThat(repository.checklist("C-PCI-PREOP").orElseThrow().items())
                .extracting(ChecklistItem::id).containsExactly("P1", "P2", "P3", "P4", "P5", "P6", "P7", "P8");
        org.assertj.core.api.Assertions.assertThat(repository.checklist("C-PCI-PREOP").orElseThrow().keyItemIds())
                .containsExactly("P3", "P4", "P5", "P6");
    }

    @Test
    @DisplayName("checklists_场景单元能取到自己的清单项")
    void scenarioUnitHasOwnChecklist() {
        ContentRepository repository = TestContent.real();

        org.assertj.core.api.Assertions.assertThat(repository.listChecklist("S-PCI-CMR")).hasSize(8);
        org.assertj.core.api.Assertions.assertThat(repository.listChecklist("S-PCI-CMR"))
                .extracting(ChecklistItem::name)
                .anyMatch(name -> name.contains("CMR"));
        org.assertj.core.api.Assertions.assertThat(repository.listChecklist("U2")).isEmpty();
    }

    @Test
    @DisplayName("checklists_单元与清单双向不一致时拒绝加载")
    void rejectsMismatchedBinding(@org.junit.jupiter.api.io.TempDir java.nio.file.Path tempDir) throws Exception {
        TestContent.copyTo(tempDir);
        java.nio.file.Path units = tempDir.resolve("units/units.json");
        String json = TestContent.readString(units);
        String broken = json.replace("\"checklist\": \"C-PCI-PREOP\"", "\"checklist\": \"C-U1-PREOP\"");
        TestContent.writeString(units, broken);

        org.assertj.core.api.Assertions.assertThatThrownBy(() -> new ContentLoader().load(tempDir))
                .isInstanceOf(ContentException.class)
                .hasMessageContaining("checklist 字段不一致");
    }

    @Test
    @DisplayName("checklists_清单绑定不存在的单元时拒绝加载")
    void rejectsUnknownUnit(@org.junit.jupiter.api.io.TempDir java.nio.file.Path tempDir) throws Exception {
        TestContent.copyTo(tempDir);
        java.nio.file.Path file = tempDir.resolve("checklists/u1-preop.json");
        String json = TestContent.readString(file);
        String broken = json.replace("\"unit\": \"S-PCI-CMR\"", "\"unit\": \"S-NOPE\"");
        TestContent.writeString(file, broken);

        org.assertj.core.api.Assertions.assertThatThrownBy(() -> new ContentLoader().load(tempDir))
                .isInstanceOf(ContentException.class)
                .hasMessageContaining("不存在的单元");
    }
}
