package com.medcomm.content;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

import com.fasterxml.jackson.databind.ObjectMapper;
import com.fasterxml.jackson.databind.node.ArrayNode;
import com.fasterxml.jackson.databind.node.ObjectNode;
import com.medcomm.testing.TestContent;
import java.io.IOException;
import java.io.UncheckedIOException;
import java.nio.file.Path;
import java.util.List;
import java.util.function.Consumer;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.io.TempDir;

/**
 * 内容校验矩阵（T1 重构后的校验器逐条自证）。
 *
 * <p>每一条校验规则都要能举出一个"必须被拒绝"的例子——否则那条规则只是写在代码里，
 * 没有证据证明它真的会拦。这是"假绿"排查在内容侧的对应动作。
 */
class ContentValidationMatrixTest {

    private static final ObjectMapper MAPPER = new ObjectMapper();

    @TempDir
    Path tempDir;

    private int caseNo;

    // ---------- manifest ----------

    @Test
    @DisplayName("schema_manifest字段缺失_逐项拒绝")
    void manifestRules() {
        assertViolation("manifest.json", root -> root.put("version", ""), "version 缺失或为空");
        assertViolation("manifest.json", root -> ((ObjectNode) root.get("assets")).remove("facts"), "assets 缺少 facts");
        assertViolation("manifest.json", root -> root.remove("counts"), "缺少 counts");
        assertViolation("manifest.json", root -> root.putObject("assets"), "assets 为空");
    }

    // ---------- checklists ----------

    @Test
    @DisplayName("schema_清单结构_逐项拒绝")
    void checklistRules() {
        String file = "checklists/u1-preop.json";
        // 清单库是多清单文件：所有改动都落在 checklists[0]（U1 术前谈话八项）上
        assertViolation(file, root -> ((ObjectNode) ((ArrayNode) root.get("checklists")).get(0)).remove("mode"),
                "mode 缺失");
        assertViolation(file, root -> ((ObjectNode) ((ArrayNode) root.get("checklists")).get(0)).put("title", ""),
                "title 缺失或为空");
        assertViolation(file, root -> ((ObjectNode) ((ArrayNode) root.get("checklists")).get(0)).putArray("items"),
                "items 为空");
        assertViolation(file, root -> ((ObjectNode) ((ArrayNode) ((ObjectNode) ((ArrayNode) root.get("checklists"))
                .get(0)).get("items")).get(0)).put("name", ""), ".name 缺失");
        assertViolation(file, root -> {
            for (var item : ((ObjectNode) ((ArrayNode) root.get("checklists")).get(0)).get("items")) {
                ((ObjectNode) item).put("key", false);
            }
        }, "没有任何 key 项");
        assertViolation(file, root -> ((ObjectNode) ((ArrayNode) ((ObjectNode) ((ArrayNode) root.get("checklists"))
                .get(0)).get("items")).get(1)).put("id", "C1"), "清单项 id 重复");
    }

    // ---------- banned ----------

    @Test
    @DisplayName("schema_禁语库_逐项拒绝")
    void bannedRules() {
        String file = "banned/banned.json";
        assertViolation(file, root -> ((ObjectNode) root.get("groups").get(0)).put("code", "OTHER"), "code 非法");
        assertViolation(file, root -> ((ObjectNode) root.get("groups").get(0)).remove("mode"), "缺少 mode");
        assertViolation(file, root -> ((ObjectNode) root.get("groups").get(0)).put("name", ""), ".name 缺失");
        assertViolation(file, root -> ((ObjectNode) root.get("groups").get(0)).putArray("rules"), "没有任何规则");
        assertViolation(file, root -> ((ObjectNode) ((ArrayNode) root.get("groups").get(0).get("rules")).get(1))
                .put("id", "B-01"), "禁语规则 id 重复");
        assertViolation(file, root -> ((ObjectNode) ((ArrayNode) root.get("groups").get(0).get("rules")).get(0))
                .put("pattern", ""), ".pattern 缺失");
        assertViolation(file, root -> ((ObjectNode) root.get("groups").get(1)).put("id", "B1"), "禁语组 id 重复");
    }

    @Test
    @DisplayName("schema_道歉四级_逐项拒绝")
    void apologyRules() {
        String file = "banned/banned.json";
        assertViolation(file, root -> ((ArrayNode) root.get("apologyLevels")).remove(0), "道歉四级缺第 1 级");
        assertViolation(file, root -> {
            ObjectNode first = (ObjectNode) ((ArrayNode) root.get("apologyLevels")).get(0);
            first.put("level", 5);
        }, "道歉级数越界");
        assertViolation(file, root -> {
            ObjectNode first = (ObjectNode) ((ArrayNode) root.get("apologyLevels")).get(0);
            ObjectNode second = (ObjectNode) ((ArrayNode) root.get("apologyLevels")).get(1);
            second.put("level", first.get("level").asInt());
        }, "道歉级数重复");
        assertViolation(file, root -> ((ObjectNode) ((ArrayNode) root.get("apologyLevels")).get(0)).remove("treatment"),
                "缺少 treatment");
        assertViolation(file, root -> ((ObjectNode) ((ArrayNode) root.get("apologyLevels")).get(0)).putArray("patterns"),
                "没有句式");
        assertViolation(file, root -> root.putArray("concessionPatterns"), "缺少让步词表");
    }

    // ---------- cards ----------

    @Test
    @DisplayName("schema_参考句_逐项拒绝")
    void cardRules() {
        String file = "cards/cards.json";
        assertViolation(file, root -> root.putArray("cards"), "参考句为空");
        assertViolation(file, root -> ((ObjectNode) ((ArrayNode) root.get("cards")).get(1)).put("id", "M1-PLAN-01"),
                "id 重复");
        assertViolation(file, root -> ((ObjectNode) ((ArrayNode) root.get("cards")).get(0)).remove("mode"), "缺少 mode");
        assertViolation(file, root -> ((ObjectNode) ((ArrayNode) root.get("cards")).get(0)).remove("stage"), "缺少 stage");
        assertViolation(file, root -> ((ObjectNode) ((ArrayNode) root.get("cards")).get(0)).put("text", ""), ".text 缺失");
        assertViolation(file, root -> ((ObjectNode) ((ArrayNode) root.get("cards")).get(0)).put("basis", ""), ".basis 缺失");
        assertViolation(file, root -> ((ObjectNode) ((ArrayNode) root.get("cards")).get(0)).put("sourceLevel", "Z"),
                "来源等级非法");
        assertViolation(file, root -> ((ObjectNode) ((ArrayNode) root.get("cards")).get(0)).put("risk", "extreme"),
                "风险等级非法");
    }

    // ---------- hints / skills / procedures ----------

    @Test
    @DisplayName("schema_话头库_逐项拒绝")
    void hintRules() {
        String file = "hints/hints.json";
        assertViolation(file, root -> root.put("fallback", ""), "fallback");
        assertViolation(file, root -> root.putArray("hints"), "话头为空");
        assertViolation(file, root -> ((ObjectNode) ((ArrayNode) root.get("hints")).get(1)).put("id", "H-01"), "id 重复");
        assertViolation(file, root -> ((ObjectNode) ((ArrayNode) root.get("hints")).get(0)).remove("stage"), "缺少 mode/stage");
        assertViolation(file, root -> ((ObjectNode) ((ArrayNode) root.get("hints")).get(0)).put("text", ""), ".text 缺失");
    }

    @Test
    @DisplayName("schema_技巧库_逐项拒绝")
    void skillRules() {
        String file = "skills/skills.json";
        assertViolation(file, root -> root.putArray("skills"), "技巧库为空");
        assertViolation(file, root -> ((ObjectNode) ((ArrayNode) root.get("skills")).get(1)).put("id", "S-01"), "id 重复");
        assertViolation(file, root -> ((ObjectNode) ((ArrayNode) root.get("skills")).get(0)).put("name", ""), ".name 缺失");
        assertViolation(file, root -> ((ObjectNode) ((ArrayNode) root.get("skills")).get(0)).put("example", ""),
                ".example 缺失");
        assertViolation(file, root -> ((ObjectNode) ((ArrayNode) root.get("skills")).get(0)).put("counterExample", ""),
                ".counterExample 缺失");
        assertViolation(file, root -> ((ObjectNode) ((ArrayNode) root.get("skills")).get(0)).putArray("modes"),
                "没有适用模式");
    }

    @Test
    @DisplayName("schema_程序话术_逐项拒绝")
    void procedureRules() {
        String file = "procedures/procedures.json";
        assertViolation(file, root -> root.putArray("procedures"), "程序话术为空");
        assertViolation(file, root -> ((ObjectNode) ((ArrayNode) root.get("procedures")).get(1)).put("id", "P-01"), "id 重复");
        assertViolation(file, root -> ((ObjectNode) ((ArrayNode) root.get("procedures")).get(0)).put("text", ""),
                ".text 缺失");
        assertViolation(file, root -> ((ObjectNode) ((ArrayNode) root.get("procedures")).get(0)).put("source", ""),
                ".source 缺失");
        assertViolation(file, root -> ((ObjectNode) ((ArrayNode) root.get("procedures")).get(0)).put("reviewStatus", ""),
                ".reviewStatus 缺失");
        assertViolation(file, root -> ((ObjectNode) ((ArrayNode) root.get("procedures")).get(0)).put("sourceLevel", "B"),
                "来源等级必须是 A");
        assertViolation(file, root -> ((ObjectNode) ((ArrayNode) root.get("procedures")).get(0)).remove("mode"),
                "缺少 mode");
    }

    // ---------- personas ----------

    @Test
    @DisplayName("schema_画像_逐项拒绝")
    void personaRules() {
        String file = "personas/personas.json";
        assertViolation(file, root -> root.putArray("personas"), "画像为空");
        assertViolation(file, root -> ((ObjectNode) ((ArrayNode) root.get("personas")).get(1)).put("id", "P-01"), "id 重复");
        assertViolation(file, root -> ((ObjectNode) ((ArrayNode) root.get("personas")).get(0)).put("name", ""), ".name 缺失");
        assertViolation(file, root -> ((ObjectNode) ((ArrayNode) root.get("personas")).get(0)).put("oneLine", ""),
                ".oneLine 缺失");
        assertViolation(file, root -> ((ObjectNode) ((ArrayNode) root.get("personas")).get(0)).remove("personality"),
                "缺少 personality");
        assertViolation(file, root -> ((ObjectNode) ((ArrayNode) root.get("personas")).get(0)).put("emotionStart", 9),
                "情绪起点越界");
        assertViolation(file, root -> ((ObjectNode) ((ArrayNode) root.get("personas")).get(0)).putArray("chips"),
                "没有筹码字段");
        assertViolation(file, root -> {
            ArrayNode chips = ((ObjectNode) ((ArrayNode) root.get("personas")).get(3)).withArray("chips");
            chips.removeAll();
            chips.add("NONE");
            chips.add("LAWYER");
        }, "筹码不能同时含 NONE");
        assertViolation(file, root -> {
            ObjectNode stageWhitelist = (ObjectNode) root.get("stageWhitelist");
            stageWhitelist.remove("CLOSE");
        }, "没有裁剪白名单");
        assertViolation(file, root -> ((ObjectNode) root.get("difficultyWeights")).remove("chips"), "难度权重缺少 chips");
    }

    @Test
    @DisplayName("schema_家属组_逐项拒绝")
    void personaGroupRules() {
        String file = "personas/personas.json";
        assertViolation(file, root -> ((ObjectNode) ((ArrayNode) root.get("groups")).get(0)).put("members",
                MAPPER.createArrayNode().add("P-NOT-EXIST")), "引用了不存在的成员");
        assertViolation(file, root -> ((ObjectNode) ((ArrayNode) root.get("groups")).get(0)).put("decisionMaker", "P-05"),
                "决策人不在成员里");
        assertViolation(file, root -> ((ObjectNode) ((ArrayNode) root.get("groups")).get(0)).put("hiddenLeader", "P-05"),
                "暗中主导者不在成员里");
        assertViolation(file, root -> ((ObjectNode) ((ArrayNode) root.get("groups")).get(0)).putArray("members"),
                "没有成员");
        assertViolation(file, root -> ((ObjectNode) ((ArrayNode) root.get("groups")).get(1)).put("id", "G-01"), "id 重复");
    }

    // ---------- units ----------

    @Test
    @DisplayName("schema_单元与贯通线_逐项拒绝")
    void unitRules() {
        String file = "units/units.json";
        assertViolation(file, root -> root.putArray("units"), "没有训练单元");
        assertViolation(file, root -> ((ObjectNode) ((ArrayNode) root.get("units")).get(2)).put("id", "U1"), "id 重复");
        assertViolation(file, root -> ((ObjectNode) ((ArrayNode) root.get("units")).get(1)).put("title", ""),
                ".title 缺失");
        assertViolation(file, root -> ((ObjectNode) ((ArrayNode) root.get("units")).get(1)).put("entry", ""),
                ".entry 缺失");
        assertViolation(file, root -> ((ObjectNode) ((ArrayNode) root.get("units")).get(1)).remove("mode"),
                "缺少 mode");
        assertViolation(file, root -> ((ObjectNode) ((ArrayNode) root.get("units")).get(1)).putArray("roles"),
                "没有角色");
        assertViolation(file, root -> ((ObjectNode) ((ArrayNode) root.get("units")).get(1)).put("minutes", 0),
                "分钟数非法");
        assertViolation(file, root -> {
            ObjectNode unit = (ObjectNode) ((ArrayNode) root.get("units")).get(3);
            ObjectNode branch = (ObjectNode) ((ArrayNode) unit.get("branchScripts")).get(0);
            branch.put("precondition", "");
        }, ".branch.precondition 缺失");
        assertViolation(file, root -> {
            ObjectNode lines = (ObjectNode) ((ArrayNode) root.get("lines")).get(0);
            lines.putArray("units").add("U9");
        }, "引用了不存在的单元");
        assertViolation(file, root -> ((ObjectNode) ((ArrayNode) root.get("lines")).get(0)).putArray("units"),
                "没有单元");
        assertViolation(file, root -> ((ObjectNode) ((ArrayNode) root.get("lines")).get(0)).put("hintLevel", ""),
                ".hintLevel 缺失");
        assertViolation(file, root -> root.put("ledgerTtlDays", 0), "账本 TTL 非法");
        assertViolation(file, root -> root.putArray("ledgerFields").add("只有一个"), "贯通三字段应为 3 个");
    }

    // ---------- reactor lines / mode phrases / facts ----------

    @Test
    @DisplayName("schema_台词锚点_逐项拒绝")
    void reactorLineRules() {
        String file = "lines/reactor-lines.json";
        assertViolation(file, root -> root.putArray("anchors"), "台词锚点为空");
        assertViolation(file, root -> ((ObjectNode) ((ArrayNode) root.get("anchors")).get(1)).put("id", "open-1"), "id 重复");
        assertViolation(file, root -> ((ObjectNode) ((ArrayNode) root.get("anchors")).get(0)).put("text", ""),
                ".text 缺失");
        assertViolation(file, root -> ((ObjectNode) ((ArrayNode) root.get("anchors")).get(0)).put("group", "middle"),
                "group 非法");
        assertViolation(file, root -> ((ObjectNode) ((ArrayNode) root.get("anchors")).get(0)).remove("mode"),
                "缺少 mode");
        assertViolation(file, root -> {
            ArrayNode anchors = (ArrayNode) root.get("anchors");
            for (int i = anchors.size() - 1; i >= 0; i--) {
                if ("escalate".equals(anchors.get(i).get("group").asText())) {
                    anchors.remove(i);
                }
            }
        }, "缺少 escalate 组台词");
        assertViolation(file, root -> ((ObjectNode) root.get("judgmentMap")).remove("EVASIVE"),
                "judgmentMap 缺少判定 EVASIVE");
        assertViolation(file, root -> ((ObjectNode) root.get("judgmentMap")).put("EVASIVE", "not-exist"),
                "指向不存在的锚点");
        assertViolation(file, root -> root.put("openingAnchor", "open-99"), "openingAnchor 不存在");
    }

    @Test
    @DisplayName("schema_模式指纹_逐项拒绝")
    void modePhraseRules() {
        String file = "modes/phrases.json";
        assertViolation(file, root -> root.putArray("modes"), "模式话术指纹为空");
        assertViolation(file, root -> ((ArrayNode) root.get("modes")).remove(1), "缺少模式 2 的指纹");
        assertViolation(file, root -> ((ObjectNode) ((ArrayNode) root.get("modes")).get(0)).putArray("phrases"),
                "没有句子");
    }

    @Test
    @DisplayName("schema_资料事实_逐项拒绝")
    void factRules() {
        String file = "facts/facts.json";
        assertViolation(file, root -> root.putArray("facts"), "资料事实为空");
        assertViolation(file, root -> ((ObjectNode) ((ArrayNode) root.get("facts")).get(1)).put("id", "F-01"), "id 重复");
        assertViolation(file, root -> ((ObjectNode) ((ArrayNode) root.get("facts")).get(0)).put("text", ""),
                ".text 缺失");
    }

    @Test
    @DisplayName("schema_二期新增资产_逐项拒绝")
    void secondPhaseRules() {
        String checklistFile = "checklists/u1-preop.json";
        assertViolation(checklistFile,
                root -> ((ObjectNode) ((ArrayNode) ((ObjectNode) ((ArrayNode) root.get("checklists")).get(0))
                        .get("items")).get(0)).putArray("keywords"),
                "缺少 keywords");

        String unitsFile = "units/units.json";
        // 索引随新增场景单元后移：0=S-PCI-CMR, 1=U1, 2=U2(敏感), 3=U3
        assertViolation(unitsFile,
                root -> ((ObjectNode) ((ArrayNode) root.get("units")).get(2)).remove("safety"),
                "缺少 safety 声明");
        assertViolation(unitsFile, root -> {
            ObjectNode unit = (ObjectNode) ((ArrayNode) root.get("units")).get(2);
            ((ObjectNode) unit.get("safety")).putArray("prompts");
        }, "标了敏感但事前提示为空");
        assertViolation(unitsFile, root -> {
            ObjectNode unit = (ObjectNode) ((ArrayNode) root.get("units")).get(2);
            ((ObjectNode) unit.get("safety")).put("aftercare", "");
        }, "aftercare（敏感场次必填）");

        String matrixFile = "matrix/prompt-matrix.json";
        assertViolation(matrixFile, root -> ((ArrayNode) root.get("cells")).remove(0), "9 格");
        assertViolation(matrixFile,
                root -> ((ObjectNode) ((ArrayNode) root.get("cells")).get(0)).putArray("gives"),
                "没有给什么");
        assertViolation(matrixFile,
                root -> ((ObjectNode) ((ArrayNode) root.get("cells")).get(0)).remove("timing"),
                "缺少提示时机");

        String promptFile = "prompts/composer.json";
        assertViolation(promptFile, root -> root.put("userTemplate", "没有占位符"), "占位符");
        assertViolation(promptFile, root -> root.put("maxSuggestions", 9), "maxSuggestions");
        assertViolation(promptFile, root -> root.put("system", ""), "system 缺失");
        assertViolation(promptFile,
                root -> root.putArray("allowedSourceTypes").add("unknown"), "allowedSourceTypes 含未知类型");

        String proceduresFile = "procedures/procedures.json";
        assertViolation(proceduresFile,
                root -> ((ObjectNode) ((ArrayNode) root.get("procedures")).get(0)).put("reviewStatus", "reviewed"),
                "reviewedBy");
        assertViolation(proceduresFile,
                root -> ((ObjectNode) ((ArrayNode) root.get("procedures")).get(0)).put("reviewStatus", "strange"),
                "reviewStatus 非法");
    }

    // ---------- 文件级错误 ----------

    @Test
    @DisplayName("schema_文件缺失或损坏_拒绝加载")
    void fileLevelFailures(@TempDir Path dir) {
        TestContent.copyTo(dir);
        TestContent.deleteTree(dir.resolve("cards"));

        assertThatThrownBy(() -> new ContentLoader().load(dir))
                .isInstanceOf(ContentException.class)
                .hasMessageContaining("cards");

        Path broken = dir.resolve("banned/banned.json");
        TestContent.writeString(broken, "{ 这不是合法 JSON ");
        assertThatThrownBy(() -> new ContentLoader().load(dir))
                .isInstanceOf(ContentException.class)
                .hasMessageContaining("JSON 解析");

        Path manifest = dir.resolve("manifest.json");
        TestContent.writeString(manifest, "{ 坏掉的 manifest ");
        assertThatThrownBy(() -> new ContentLoader().load(dir))
                .isInstanceOf(ContentException.class)
                .hasMessageContaining("manifest.json 解析失败");

        assertThatThrownBy(() -> new ContentLoader().load(null))
                .isInstanceOf(ContentException.class)
                .hasMessageContaining("内容根目录为空");
    }

    @Test
    @DisplayName("schema_异常对象携带违规明细")
    void exceptionCarriesViolations() {
        ContentException withViolations = new ContentException("坏", List.of("a", "b"));
        assertThat(withViolations.violations()).containsExactly("a", "b");
        assertThat(withViolations.getMessage()).contains("a").contains("b");

        ContentException plain = new ContentException("单纯失败");
        assertThat(plain.violations()).isEmpty();
    }

    private void assertViolation(String relative, Consumer<ObjectNode> mutation, String expectedFragment) {
        List<String> violations = loadViolations(relative, mutation);
        assertThat(violations)
                .as("修改 %s 后期望出现违规：%s", relative, expectedFragment)
                .anySatisfy(v -> assertThat(v).contains(expectedFragment));
    }

    private List<String> loadViolations(String relative, Consumer<ObjectNode> mutation) {
        Path dir = tempDir.resolve("case-" + (caseNo++));
        TestContent.copyTo(dir);
        Path file = dir.resolve(relative);
        try {
            ObjectNode root = (ObjectNode) MAPPER.readTree(TestContent.readString(file));
            mutation.accept(root);
            TestContent.writeString(file, MAPPER.writeValueAsString(root));
        } catch (IOException e) {
            throw new UncheckedIOException(e);
        }
        try {
            new ContentLoader().load(dir);
            return List.of();
        } catch (ContentException e) {
            return e.violations();
        }
    }
}
