package com.medcomm.content;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

import com.medcomm.persona.Attr;
import com.medcomm.persona.Persona;
import com.medcomm.support.Mode;
import com.medcomm.support.Stage;
import com.medcomm.testing.TestContent;
import java.nio.file.Path;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.io.TempDir;

/**
 * 周期 1（T1 内容加载）。
 *
 * <p>红：manifest 缺失必须启动失败；schema 错必须拒绝加载。
 * 绿：读 manifest + 逐文件校验。
 * 重构：schema 抽成独立校验器（{@link ContentSchemaValidator}）。
 */
class ContentLoadTest {

    @Test
    @DisplayName("content_manifest缺失_启动失败")
    void manifestMissingFailsStartup(@TempDir Path tempDir) {
        assertThatThrownBy(() -> new ContentLoader().load(tempDir))
                .isInstanceOf(ContentException.class)
                .hasMessageContaining("manifest");
    }

    @Test
    @DisplayName("content_根目录不存在_启动失败")
    void missingRootFails(@TempDir Path tempDir) {
        Path missing = tempDir.resolve("not-here");
        assertThatThrownBy(() -> new ContentLoader().load(missing))
                .isInstanceOf(ContentException.class)
                .hasMessageContaining("内容根目录不存在");
    }

    @Test
    @DisplayName("content_schema错_拒绝加载")
    void schemaErrorRejectsLoad(@TempDir Path tempDir) {
        TestContent.copyTo(tempDir);
        // 把一条参考句的来源等级改成非法值：结构仍然能解析，但内容不合规
        Path cards = tempDir.resolve("cards/cards.json");
        String json = TestContent.readString(cards);
        TestContent.writeString(cards, json.replaceFirst("\"sourceLevel\": \"A\"", "\"sourceLevel\": \"X\""));

        assertThatThrownBy(() -> new ContentLoader().load(tempDir))
                .isInstanceOf(ContentException.class)
                .hasMessageContaining("内容 schema 校验失败");
    }

    @Test
    @DisplayName("content_声明条数与实际不符_拒绝加载")
    void manifestCountsMismatchRejects(@TempDir Path tempDir) {
        TestContent.copyTo(tempDir);
        Path manifest = tempDir.resolve("manifest.json");
        TestContent.writeString(manifest, TestContent.readString(manifest).replace("\"cards\": 30", "\"cards\": 31"));

        assertThatThrownBy(() -> new ContentLoader().load(tempDir))
                .isInstanceOf(ContentException.class)
                .hasMessageContaining("manifest.counts.cards");
    }

    @Test
    @DisplayName("content_禁语规则id重复_拒绝加载")
    void duplicateBannedRuleRejected(@TempDir Path tempDir) {
        TestContent.copyTo(tempDir);
        Path banned = tempDir.resolve("banned/banned.json");
        String json = TestContent.readString(banned);
        TestContent.writeString(banned, json.replace("\"id\": \"B-02\"", "\"id\": \"B-01\""));

        assertThatThrownBy(() -> new ContentLoader().load(tempDir))
                .isInstanceOf(ContentException.class)
                .hasMessageContaining("禁语规则 id 重复");
    }

    @Test
    @DisplayName("content_真实内容可加载_P0基线齐全")
    void realContentLoads() {
        ContentRepository repository = TestContent.real();

        assertThat(repository.version()).isNotBlank();
        assertThat(repository.checklist()).isNotNull();
        assertThat(repository.listChecklist("U1")).hasSize(8);
        assertThat(repository.checklist().keyItemIds()).containsExactly("C3", "C4", "C5");
        assertThat(repository.banned().ruleCount()).isEqualTo(17);
        assertThat(repository.banned().groups()).extracting(BannedGroup::code)
                .containsExactly("PROMISE", "AGITATE", "CHARACTERIZE");
        assertThat(repository.cards()).hasSize(30);
        assertThat(repository.hints()).hasSize(9);
        assertThat(repository.skills()).hasSize(15);
        assertThat(repository.procedures()).hasSize(5);
        assertThat(repository.personas().personas()).hasSize(6);
        assertThat(repository.facts().size()).isEqualTo(12);
        assertThat(repository.units().units()).extracting(Unit::id).containsExactly("S-PCI-CMR", "U1", "U2", "U3");
        assertThat(repository.units().lines()).hasSize(2);
        assertThat(repository.units().ledgerTtlDays()).isEqualTo(7);
        assertThat(repository.units().ledgerFields()).containsExactly("承诺命中", "清单缺项", "理解确认");
    }

    @Test
    @DisplayName("content_检索接口_按模式与舞台取参考句")
    void cardQueriesWork() {
        ContentRepository repository = TestContent.real();

        assertThat(repository.findCards(Mode.WARM, null, Stage.ACKNOWLEDGE_EMOTION))
                .isNotEmpty()
                .allSatisfy(card -> {
                    assertThat(card.mode()).isEqualTo(Mode.WARM);
                    assertThat(card.stage()).isEqualTo(Stage.ACKNOWLEDGE_EMOTION);
                });
        assertThat(repository.hintsFor(Mode.COLD, Stage.DISCUSS_PROCEDURE)).hasSize(2);
        assertThat(repository.hintsFor(Mode.COLD, null)).hasSize(3);
        assertThat(repository.getSkill("S-10")).isPresent();
        assertThat(repository.getProcedure("第二十二条")).isPresent();
        assertThat(repository.getProcedure("不存在的条款")).isEmpty();
    }

    @Test
    @DisplayName("content_清单项与单元绑定")
    void checklistBoundToUnit() {
        ContentRepository repository = TestContent.real();

        assertThat(repository.units().checklistId("U1")).contains("C-U1-PREOP");
        assertThat(repository.units().checklistId("U3")).isEmpty();
        assertThat(repository.listChecklist("U3")).isEmpty();
    }

    @Test
    @DisplayName("content_画像参数完整_筹码与决策人可查")
    void personasLoad() {
        ContentRepository repository = TestContent.real();

        Persona p04 = repository.persona("P-04").orElseThrow();
        assertThat(p04.hasChip(Attr.Chip.LAWYER)).isTrue();
        assertThat(p04.hasNonNegotiables()).isTrue();
        assertThat(repository.personaGroup("G-01").orElseThrow().hasHiddenLeader()).isTrue();
        assertThat(repository.personaGroup("G-01").orElseThrow().decisionMaker()).isEqualTo("P-01");
    }
}
