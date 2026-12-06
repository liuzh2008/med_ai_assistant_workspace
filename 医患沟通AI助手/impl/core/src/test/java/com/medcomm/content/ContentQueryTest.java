package com.medcomm.content;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

import com.medcomm.persona.Attr;
import com.medcomm.persona.Persona;
import com.medcomm.persona.PersonasAsset;
import com.medcomm.support.Mode;
import com.medcomm.support.Stage;
import com.medcomm.testing.TestContent;
import java.util.List;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;

/** 内容检索接口（实现方案 M1 的契约）：每个查询都要有命中与不命中两条路径。 */
class ContentQueryTest {

    private final ContentRepository content = TestContent.real();

    @Test
    @DisplayName("query_清单检索")
    void checklistQueries() {
        assertThat(content.checklist("C-U1-PREOP")).isPresent();
        assertThat(content.checklist("C-NOT-EXIST")).isEmpty();
        assertThat(content.checklist(null)).isEmpty();

        Checklist checklist = content.checklist();
        assertThat(checklist.size()).isEqualTo(8);
        assertThat(checklist.itemIds()).contains("C1", "C8");
        assertThat(checklist.item("C3")).isPresent();
        assertThat(checklist.item("C3").orElseThrow().key()).isTrue();
        assertThat(checklist.item("C99")).isEmpty();

        assertThat(content.listChecklist("U1")).hasSize(8);
        assertThat(content.listChecklist("U2")).isEmpty();
        assertThat(content.listChecklist("不存在")).isEmpty();
    }

    @Test
    @DisplayName("query_参考句与话头")
    void cardAndHintQueries() {
        assertThat(content.findCards(Mode.STABLE, null, null)).hasSize(8);
        assertThat(content.findCards(Mode.STABLE, "要花多少钱", null)).hasSize(1);
        assertThat(content.findCards(Mode.STABLE, "  ", null)).hasSize(8);
        assertThat(content.findCards(Mode.STABLE, "不存在的诉求", null)).isEmpty();
        assertThat(content.findCards(null, null, null)).hasSize(30);

        assertThat(content.hints()).hasSize(9);
        assertThat(content.hintsFor(null, null)).hasSize(9);
        assertThat(content.hintsFor(Mode.STABLE, Stage.GIVE_FACTS)).hasSize(2);
        assertThat(content.hintFallback()).isNotBlank();
    }

    @Test
    @DisplayName("query_技巧与程序话术")
    void skillAndProcedureQueries() {
        assertThat(content.skills()).hasSize(15);
        assertThat(content.getSkill("S-01")).isPresent();
        assertThat(content.getSkill("S-99")).isEmpty();
        assertThat(content.getSkill("S-01").orElseThrow().appliesTo(Mode.WARM)).isTrue();
        assertThat(content.getSkill("S-01").orElseThrow().appliesTo(Mode.STABLE)).isFalse();

        assertThat(content.procedures()).hasSize(5);
        assertThat(content.getProcedure("第二十三条")).isPresent();
        assertThat(content.getProcedure("病历封存")).isPresent();
        assertThat(content.getProcedure("")).isEmpty();
        assertThat(content.getProcedure(null)).isEmpty();
        assertThat(content.procedures()).allSatisfy(line -> {
            assertThat(line.sourceLevel()).isEqualTo("A");
            assertThat(line.reviewStatus()).isEqualTo("pending_legal");
        });
    }

    @Test
    @DisplayName("query_画像与家属组")
    void personaQueries() {
        assertThat(content.personas().personas()).hasSize(6);
        assertThat(content.persona("P-01")).isPresent();
        assertThat(content.persona("P-99")).isEmpty();
        assertThat(content.persona(null)).isEmpty();
        assertThat(content.personaGroup("G-01")).isPresent();
        assertThat(content.personaGroup("G-99")).isEmpty();
        assertThat(content.personaGroup(null)).isEmpty();

        PersonasAsset personas = content.personas();
        assertThat(personas.whitelist(null)).isEmpty();
        assertThat(personas.whitelistByStage()).hasSize(Stage.values().length);
        assertThat(personas.weights("不存在的属性")).isEmpty();
        assertThat(personas.weights("personality")).isNotEmpty();

        Persona mother = content.persona("P-06").orElseThrow();
        assertThat(mother.age()).isEqualTo(Attr.Age.ELDERLY);
        assertThat(mother.comprehension()).isEqualTo(Attr.Comprehension.VERY_LOW);
        assertThat(mother.personality()).isEqualTo(Attr.Personality.SILENT);
        assertThat(mother.toParamMap()).containsKeys("age", "chips", "emotionStart");
        assertThat(mother.toParamMap().get("emotionStart")).isEqualTo("3");
    }

    @Test
    @DisplayName("query_单元与贯通线")
    void unitQueries() {
        assertThat(content.units().units()).hasSize(4);
        assertThat(content.unit("U3")).isPresent();
        assertThat(content.unit("U9")).isEmpty();
        assertThat(content.unit("U3").orElseThrow().branchScripts()).hasSize(3);
        assertThat(content.throughLine("long")).isPresent();
        assertThat(content.throughLine("short").orElseThrow().units()).containsExactly("U2", "U3");
        assertThat(content.throughLine("nope")).isEmpty();
        assertThat(content.units().checklistId("U2")).isEmpty();
        assertThat(content.units().checklistId("U9")).isEmpty();
        assertThat(content.units().line("nope")).isEmpty();
    }

    @Test
    @DisplayName("query_台词锚点与模式指纹")
    void lineAndModeQueries() {
        ReactorLineLibrary lines = content.reactorLines();
        assertThat(lines.anchor("open-1")).isPresent();
        assertThat(lines.anchor("nope")).isEmpty();
        assertThat(lines.inGroup("calm")).hasSize(3);
        assertThat(lines.inGroup("nope")).isEmpty();
        assertThat(lines.anchorFor("EVASIVE").orElseThrow().id()).isEqualTo("escalate-2");
        assertThat(lines.anchorFor("NOPE")).isEmpty();
        assertThat(lines.opening()).isPresent();
        assertThat(lines.judgmentMap()).hasSize(8);

        ModePhraseSet phrases = content.modePhrases();
        assertThat(phrases.of(Mode.COLD)).isPresent();
        assertThat(phrases.of(Mode.COLD).orElseThrow().phrases()).isNotEmpty();
        assertThat(phrases.phrasesOf(Mode.STABLE)).contains("没问题");
    }

    @Test
    @DisplayName("query_禁语库_多命中与道歉分级")
    void bannedLibraryQueries() {
        BannedLibrary banned = content.banned();

        assertThat(banned.matchAll("这是规定，我们也没办法")).hasSize(2);
        assertThat(banned.matchAll("")).isEmpty();
        assertThat(banned.matchAll(null)).isEmpty();
        assertThat(banned.firstMatch("随便说说")).isEmpty();
        assertThat(banned.allRules()).hasSize(17);
        assertThat(banned.groups()).hasSize(3);

        assertThat(banned.apologyLevel("很遗憾出现这样的情况").orElseThrow().level()).isEqualTo(1);
        assertThat(banned.apologyLevel("刚才我打断了您").orElseThrow().level()).isEqualTo(3);
        assertThat(banned.apologyLevel("是我们的错").orElseThrow().level()).isEqualTo(4);
        assertThat(banned.apologyLevel("今天天气不错")).isEmpty();
        assertThat(banned.apologyLevel("")).isEmpty();

        assertThat(banned.concessionIn("那算了，不追究了")).contains("算了");
        assertThat(banned.concessionIn("我问的是谁负责")).isEmpty();

        BannedGroup promiseGroup = banned.groups().get(0);
        assertThat(promiseGroup.isPromise()).isTrue();
        assertThat(promiseGroup.isAgitate()).isFalse();
        assertThat(promiseGroup.isCharacterize()).isFalse();
        BannedGroup characterizeGroup = banned.groups().get(2);
        assertThat(characterizeGroup.isCharacterize()).isTrue();

        BannedHit hit = banned.firstMatch("我们也没办法").orElseThrow();
        assertThat(hit.isAgitate()).isTrue();
        assertThat(hit.isPromise()).isFalse();
        assertThat(hit.isCharacterize()).isFalse();
        assertThat(hit.groupName()).isEqualTo("激化型");
        assertThat(hit.quote()).contains("我们也没办法");
    }

    @Test
    @DisplayName("query_禁语规则_否定用法不算命中")
    void bannedRuleNegation() {
        BannedRule rule = content.banned().allRules().stream()
                .filter(r -> r.id().equals("B-02")).findFirst().orElseThrow();

        assertThat(rule.matchedForm("您放心")).contains("放心");
        assertThat(rule.matchedForm("您最不放心的是哪一点")).isEmpty();
        assertThat(rule.matchedForm(null)).isEmpty();
        assertThat(rule.matches("放心吧")).isTrue();
        assertThat(rule.variants()).isNotEmpty();
    }

    @Test
    @DisplayName("query_事实白名单_支持与越界")
    void factQueries() {
        FactLedger facts = content.facts();

        assertThat(facts.size()).isEqualTo(12);
        assertThat(facts.facts()).hasSize(12);
        assertThat(facts.supports("死亡风险 3–8%")).isTrue();
        assertThat(facts.violations("成功率 99%")).containsExactly("99%");
        assertThat(facts.violations("没有数字的句子")).isEmpty();
        assertThat(facts.supports("SYNTAX 34")).isTrue();
        assertThat(facts.supports("SYNTAX 35")).isFalse();
    }

    @Test
    @DisplayName("query_数据对象防御性拷贝")
    void recordsCopyCollections() {
        List<String> mutable = new java.util.ArrayList<>(List.of("C1"));
        ChecklistItem item = new ChecklistItem("C1", "诊断", true, "说明", List.of("诊断"));
        Checklist checklist = new Checklist("X", "U1", Mode.STABLE, "标题", "来源",
                List.of(item, new ChecklistItem("C2", "术式", false, "说明", List.of("术式"))));
        mutable.add("C2");

        assertThat(checklist.items()).hasSize(2);
        assertThat(item.id()).isEqualTo("C1");
        assertThat(mutable).hasSize(2);

        assertThatThrownBy(() -> new ChecklistItem("", "x", false, "y", List.of("x")))
                .isInstanceOf(IllegalArgumentException.class);
    }
}
