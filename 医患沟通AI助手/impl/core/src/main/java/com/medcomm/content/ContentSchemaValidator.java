package com.medcomm.content;

import com.medcomm.persona.Attr;
import com.medcomm.persona.Persona;
import com.medcomm.persona.PersonaGroup;
import com.medcomm.support.JudgeType;
import com.medcomm.support.Mode;
import com.medcomm.support.Stage;
import com.medcomm.support.TextUtil;
import java.util.ArrayList;
import java.util.HashSet;
import java.util.List;
import java.util.Map;
import java.util.Set;

/**
 * 内容结构校验器（T1 的重构产物）：只判"合不合法"，不判"写得好不好"。
 *
 * <p>为什么单独成类：校验规则会随内容类型增加而增长，把它塞进加载器，最后没人敢动加载器。
 */
public final class ContentSchemaValidator {

    /** 缺任何一个资产文件就拒绝加载——宁可启动失败，也不要带着半套内容跑。 */
    public static final List<String> REQUIRED_ASSETS = List.of(
            "checklists", "banned", "cards", "hints", "skills", "procedures", "personas", "units",
            "reactorLines", "modePhrases", "promptTemplate", "promptMatrix", "facts");

    private static final Set<String> SOURCE_LEVELS = Set.of("A", "B", "C", "D");
    private static final Set<String> RISKS = Set.of("low", "medium", "high");
    private static final Set<String> LINE_GROUPS = Set.of("opening", "escalate", "calm", "closing");
    private static final Set<String> BANNED_CODES = Set.of(
            BannedGroup.PROMISE, BannedGroup.AGITATE, BannedGroup.CHARACTERIZE);
    private static final Set<String> REVIEW_STATUSES = Set.of("pending_legal", "reviewed", "rejected");
    private static final Set<String> SOURCE_TYPES = Set.of("card", "hint", "procedure");

    private ContentSchemaValidator() {
    }

    public static List<String> validate(ContentBundle bundle) {
        List<String> out = new ArrayList<>();
        if (bundle == null) {
            out.add("内容包为空");
            return out;
        }
        validateManifest(bundle.manifest(), out);
        validateCounts(bundle, out);
        validateChecklists(bundle.checklists(), bundle.units(), out);
        validateBanned(bundle.banned(), out);
        validateCards(bundle.cards(), out);
        validateHints(bundle.hints(), out);
        validateSkills(bundle.skills(), out);
        validateProcedures(bundle.procedures(), out);
        validatePersonas(bundle.personas(), out);
        validateUnits(bundle.units(), out);
        validateReactorLines(bundle.reactorLines(), out);
        validateModePhrases(bundle.modePhrases(), out);
        validatePromptTemplate(bundle.promptTemplate(), out);
        validatePromptMatrix(bundle.promptMatrix(), out);
        validateFacts(bundle.facts(), out);
        return List.copyOf(out);
    }

    private static void validatePromptTemplate(ComposerTemplate template, List<String> out) {
        if (template == null) {
            out.add("prompts：缺少 Composer 模板");
            return;
        }
        requireText(template.id(), "prompts：id", out);
        requireText(template.system(), "prompts：system", out);
        requireText(template.userTemplate(), "prompts：userTemplate", out);
        if (template.userTemplate() != null && !template.hasAllPlaceholders()) {
            out.add("prompts：userTemplate 缺少 {{S2}}/{{S3}}/{{S4}}/{{S5}} 占位符（槽位注入会静默失效）");
        }
        if (template.maxSuggestions() < 1 || template.maxSuggestions() > 3) {
            out.add("prompts：maxSuggestions 必须在 1–3 之间：" + template.maxSuggestions());
        }
        if (template.allowedSourceTypes().isEmpty()) {
            out.add("prompts：allowedSourceTypes 为空（素材引用将无法校验）");
        }
        for (String type : template.allowedSourceTypes()) {
            if (!SOURCE_TYPES.contains(type)) {
                out.add("prompts：allowedSourceTypes 含未知类型 " + type);
            }
        }
    }

    private static void validatePromptMatrix(PromptMatrix matrix, List<String> out) {
        if (matrix == null || matrix.cells().isEmpty()) {
            out.add("matrix：提示矩阵为空");
            return;
        }
        if (!matrix.complete()) {
            out.add("matrix：3 模式 × 3 强度应共 9 格，当前不全");
        }
        for (PromptMatrix.Cell cell : matrix.cells()) {
            if (cell.mode() == null || cell.level() == null) {
                out.add("matrix：存在缺少 mode/level 的格子");
            }
            if (cell.gives().isEmpty()) {
                out.add("matrix：" + cell.mode() + "/" + cell.level() + " 没有给什么");
            }
            if (cell.timing() == null) {
                out.add("matrix：" + cell.mode() + "/" + cell.level() + " 缺少提示时机");
            }
        }
    }

    private static void validateManifest(ContentManifest manifest, List<String> out) {
        if (manifest == null) {
            out.add("manifest.json：缺少清单");
            return;
        }
        requireText(manifest.version(), "manifest.json：version", out);
        if (manifest.assets() == null || manifest.assets().isEmpty()) {
            out.add("manifest.json：assets 为空");
            return;
        }
        for (String key : REQUIRED_ASSETS) {
            String path = manifest.assets().get(key);
            if (TextUtil.isBlank(path)) {
                out.add("manifest.json：assets 缺少 " + key);
            }
        }
        if (manifest.counts() == null) {
            out.add("manifest.json：缺少 counts（P0 基线门槛）");
        }
    }

    private static void validateCounts(ContentBundle bundle, List<String> out) {
        ContentManifest.Counts counts = bundle.manifest() == null ? null : bundle.manifest().counts();
        if (counts == null) {
            return;
        }
        expect(counts.checklistItems(), bundle.checklists() == null ? 0 : bundle.checklists().itemCount(),
                "manifest.counts.checklistItems", out);
        int rules = bundle.banned() == null ? 0
                : bundle.banned().groups().stream().mapToInt(g -> g.rules().size()).sum();
        expect(counts.bannedRules(), rules, "manifest.counts.bannedRules", out);
        expect(counts.cards(), sizeOf(bundle.cards() == null ? null : bundle.cards().cards()), "manifest.counts.cards", out);
        expect(counts.hints(), sizeOf(bundle.hints() == null ? null : bundle.hints().hints()), "manifest.counts.hints", out);
        expect(counts.skills(), sizeOf(bundle.skills() == null ? null : bundle.skills().skills()), "manifest.counts.skills", out);
        expect(counts.procedures(), sizeOf(bundle.procedures() == null ? null : bundle.procedures().procedures()),
                "manifest.counts.procedures", out);
        expect(counts.personas(), sizeOf(bundle.personas() == null ? null : bundle.personas().personas()),
                "manifest.counts.personas", out);
    }

    private static void validateChecklists(ContentBundle.ChecklistsFile file, UnitSet units, List<String> out) {
        if (file == null || file.checklists().isEmpty()) {
            out.add("checklists：缺少清单文件");
            return;
        }
        Set<String> checklistIds = new HashSet<>();
        for (Checklist checklist : file.checklists()) {
            requireText(checklist.id(), "checklists：id", out);
            if (checklist.id() != null && !checklistIds.add(checklist.id())) {
                out.add("checklists：清单 id 重复 " + checklist.id());
            }
            requireText(checklist.unit(), "checklists：" + checklist.id() + ".unit", out);
            requireText(checklist.title(), "checklists：" + checklist.id() + ".title", out);
            if (checklist.mode() == null) {
                out.add("checklists：" + checklist.id() + " mode 缺失");
            }
            if (checklist.items().isEmpty()) {
                out.add("checklists：" + checklist.id() + " items 为空");
            }
            Set<String> ids = new HashSet<>();
            for (ChecklistItem item : checklist.items()) {
                if (!ids.add(item.id())) {
                    out.add("checklists：清单项 id 重复 " + checklist.id() + "/" + item.id());
                }
                requireText(item.name(), "checklists：" + checklist.id() + "/" + item.id() + ".name", out);
                if (item.keywords().isEmpty()) {
                    out.add("checklists：" + checklist.id() + "/" + item.id()
                            + " 缺少 keywords（三栏对比与覆盖复核无法工作）");
                }
            }
            if (checklist.keyItemIds().isEmpty()) {
                out.add("checklists：" + checklist.id() + " 没有任何 key 项（关键项不可省）");
            }
            // 清单绑定的单元必须存在，且该单元必须指回这份清单（双向一致）
            if (units != null && checklist.unit() != null) {
                var unit = units.unit(checklist.unit());
                if (unit.isEmpty()) {
                    out.add("checklists：" + checklist.id() + " 绑定到不存在的单元 " + checklist.unit());
                } else if (!checklist.id().equals(unit.get().checklist())) {
                    out.add("checklists：" + checklist.id() + " 与单元 " + checklist.unit()
                            + " 的 checklist 字段不一致（" + unit.get().checklist() + "）");
                }
            }
        }
    }

    private static void validateBanned(ContentBundle.BannedFile banned, List<String> out) {
        if (banned == null || banned.groups().isEmpty()) {
            out.add("banned：缺少禁语组");
            return;
        }
        Set<String> groupIds = new HashSet<>();
        Set<String> ruleIds = new HashSet<>();
        for (BannedGroup group : banned.groups()) {
            if (!groupIds.add(group.id())) {
                out.add("banned：禁语组 id 重复 " + group.id());
            }
            requireText(group.name(), "banned：" + group.id() + ".name", out);
            if (!BANNED_CODES.contains(group.code())) {
                out.add("banned：" + group.id() + " 的 code 非法（只允许 PROMISE/AGITATE/CHARACTERIZE）：" + group.code());
            }
            if (group.mode() == null) {
                out.add("banned：" + group.id() + " 缺少 mode");
            }
            if (group.rules().isEmpty()) {
                out.add("banned：" + group.id() + " 没有任何规则");
            }
            for (BannedRule rule : group.rules()) {
                if (!ruleIds.add(rule.id())) {
                    out.add("banned：禁语规则 id 重复 " + rule.id());
                }
                requireText(rule.pattern(), "banned：" + rule.id() + ".pattern", out);
            }
        }
        if (banned.apologyLevels().isEmpty()) {
            out.add("banned：缺少道歉四级");
        }
        Set<Integer> levels = new HashSet<>();
        for (ApologyLevelSpec spec : banned.apologyLevels()) {
            if (spec.level() < 1 || spec.level() > 4) {
                out.add("banned：道歉级数越界 " + spec.level());
            }
            if (!levels.add(spec.level())) {
                out.add("banned：道歉级数重复 " + spec.level());
            }
            if (spec.treatment() == null) {
                out.add("banned：道歉第 " + spec.level() + " 级缺少 treatment");
            }
            if (spec.patterns().isEmpty()) {
                out.add("banned：道歉第 " + spec.level() + " 级没有句式");
            }
        }
        for (int level = 1; level <= 4; level++) {
            if (!levels.contains(level)) {
                out.add("banned：道歉四级缺第 " + level + " 级");
            }
        }
        if (banned.concessionPatterns().isEmpty()) {
            out.add("banned：缺少让步词表（台词通道无法锁定不可让步项）");
        }
    }

    private static void validateCards(ContentBundle.CardsFile cards, List<String> out) {
        if (cards == null || cards.cards().isEmpty()) {
            out.add("cards：参考句为空");
            return;
        }
        Set<String> ids = new HashSet<>();
        for (ReferenceCard card : cards.cards()) {
            if (!ids.add(card.id())) {
                out.add("cards：id 重复 " + card.id());
            }
            if (card.mode() == null) {
                out.add("cards：" + card.id() + " 缺少 mode");
            }
            if (card.stage() == null) {
                out.add("cards：" + card.id() + " 缺少 stage");
            }
            requireText(card.text(), "cards：" + card.id() + ".text", out);
            requireText(card.basis(), "cards：" + card.id() + ".basis", out);
            if (!SOURCE_LEVELS.contains(card.sourceLevel())) {
                out.add("cards：" + card.id() + " 的来源等级非法（A/B/C/D）：" + card.sourceLevel());
            }
            if (!RISKS.contains(card.risk())) {
                out.add("cards：" + card.id() + " 的风险等级非法（low/medium/high）：" + card.risk());
            }
        }
    }

    private static void validateHints(ContentBundle.HintsFile hints, List<String> out) {
        if (hints == null) {
            out.add("hints：缺少话头文件");
            return;
        }
        if (TextUtil.isBlank(hints.fallback())) {
            out.add("hints：缺少 fallback 安全句（降级兜底不许写死在代码里）");
        }
        if (hints.hints().isEmpty()) {
            out.add("hints：话头为空");
        }
        Set<String> ids = new HashSet<>();
        for (HintPhrase hint : hints.hints()) {
            if (!ids.add(hint.id())) {
                out.add("hints：id 重复 " + hint.id());
            }
            if (hint.mode() == null || hint.stage() == null) {
                out.add("hints：" + hint.id() + " 缺少 mode/stage");
            }
            requireText(hint.text(), "hints：" + hint.id() + ".text", out);
        }
    }

    private static void validateSkills(ContentBundle.SkillsFile skills, List<String> out) {
        if (skills == null || skills.skills().isEmpty()) {
            out.add("skills：技巧库为空");
            return;
        }
        Set<String> ids = new HashSet<>();
        for (Skill skill : skills.skills()) {
            if (!ids.add(skill.id())) {
                out.add("skills：id 重复 " + skill.id());
            }
            requireText(skill.name(), "skills：" + skill.id() + ".name", out);
            requireText(skill.example(), "skills：" + skill.id() + ".example", out);
            requireText(skill.counterExample(), "skills：" + skill.id() + ".counterExample", out);
            if (skill.modes().isEmpty()) {
                out.add("skills：" + skill.id() + " 没有适用模式");
            }
        }
    }

    private static void validateProcedures(ContentBundle.ProceduresFile procedures, List<String> out) {
        if (procedures == null || procedures.procedures().isEmpty()) {
            out.add("procedures：程序话术为空");
            return;
        }
        Set<String> ids = new HashSet<>();
        for (ProcedureLine line : procedures.procedures()) {
            if (!ids.add(line.id())) {
                out.add("procedures：id 重复 " + line.id());
            }
            requireText(line.text(), "procedures：" + line.id() + ".text", out);
            requireText(line.source(), "procedures：" + line.id() + ".source", out);
            requireText(line.reviewStatus(), "procedures：" + line.id() + ".reviewStatus", out);
            if (!"A".equals(line.sourceLevel())) {
                out.add("procedures：" + line.id() + " 的来源等级必须是 A（法规条款）：" + line.sourceLevel());
            }
            if (line.mode() == null) {
                out.add("procedures：" + line.id() + " 缺少 mode");
            }
            if (!REVIEW_STATUSES.contains(line.reviewStatus())) {
                out.add("procedures：" + line.id() + " 的 reviewStatus 非法：" + line.reviewStatus());
            }
            // 已终审必须有签字人与时间：没有签字的"已审"等于没审
            if (line.reviewed()) {
                requireText(line.reviewedBy(), "procedures：" + line.id() + ".reviewedBy（已终审必填）", out);
                requireText(line.reviewedAt(), "procedures：" + line.id() + ".reviewedAt（已终审必填）", out);
            }
        }
    }

    private static void validatePersonas(com.medcomm.persona.PersonasAsset personas, List<String> out) {
        if (personas == null || personas.personas().isEmpty()) {
            out.add("personas：画像为空");
            return;
        }
        Set<String> ids = new HashSet<>();
        for (Persona persona : personas.personas()) {
            if (!ids.add(persona.id())) {
                out.add("personas：id 重复 " + persona.id());
            }
            requireText(persona.name(), "personas：" + persona.id() + ".name", out);
            requireText(persona.oneLine(), "personas：" + persona.id() + ".oneLine", out);
            requireEnums(persona, out);
            if (persona.emotionStart() < 1 || persona.emotionStart() > 5) {
                out.add("personas：" + persona.id() + " 情绪起点越界（1–5）：" + persona.emotionStart());
            }
            if (persona.chips().isEmpty()) {
                out.add("personas：" + persona.id() + " 没有筹码字段（至少要有 NONE）");
            }
        }
        Set<String> groupIds = new HashSet<>();
        for (PersonaGroup group : personas.groups()) {
            if (!groupIds.add(group.id())) {
                out.add("personas：家属组 id 重复 " + group.id());
            }
            if (group.members().isEmpty()) {
                out.add("personas：" + group.id() + " 没有成员");
            }
            for (String member : group.members()) {
                if (personas.persona(member).isEmpty()) {
                    out.add("personas：" + group.id() + " 引用了不存在的成员 " + member);
                }
            }
            if (!group.members().contains(group.decisionMaker())) {
                out.add("personas：" + group.id() + " 的决策人不在成员里：" + group.decisionMaker());
            }
            if (group.hiddenLeader() != null && !group.hiddenLeader().isBlank()
                    && !group.members().contains(group.hiddenLeader())) {
                out.add("personas：" + group.id() + " 的暗中主导者不在成员里：" + group.hiddenLeader());
            }
        }
        for (Stage stage : Stage.values()) {
            if (personas.whitelist(stage).isEmpty()) {
                out.add("personas：舞台 " + stage.label() + " 没有裁剪白名单");
            }
        }
        for (String attribute : List.of("personality", "comprehension", "escalateThreshold", "easeDifficulty",
                "authority", "suspicion", "chips", "disputeHistory", "medicalBackground", "presence")) {
            if (personas.weights(attribute).isEmpty()) {
                out.add("personas：难度权重缺少 " + attribute);
            }
        }
    }

    private static void requireEnums(Persona persona, List<String> out) {
        requireField(persona.age(), "age", persona, out);
        requireField(persona.gender(), "gender", persona, out);
        requireField(persona.relation(), "relation", persona, out);
        requireField(persona.decisionRole(), "decisionRole", persona, out);
        requireField(persona.presence(), "presence", persona, out);
        requireField(persona.urbanRural(), "urbanRural", persona, out);
        requireField(persona.economy(), "economy", persona, out);
        requireField(persona.medicalBackground(), "medicalBackground", persona, out);
        requireField(persona.education(), "education", persona, out);
        requireField(persona.comprehension(), "comprehension", persona, out);
        requireField(persona.language(), "language", persona, out);
        requireField(persona.hearing(), "hearing", persona, out);
        requireField(persona.literacy(), "literacy", persona, out);
        requireField(persona.personality(), "personality", persona, out);
        requireField(persona.escalateThreshold(), "escalateThreshold", persona, out);
        requireField(persona.easeDifficulty(), "easeDifficulty", persona, out);
        requireField(persona.authority(), "authority", persona, out);
        requireField(persona.suspicion(), "suspicion", persona, out);
        requireField(persona.expressionStyle(), "expressionStyle", persona, out);
        if (persona.chips().contains(Attr.Chip.NONE) && persona.chips().size() > 1) {
            out.add("personas：" + persona.id() + " 的筹码不能同时含 NONE 与其他项");
        }
    }

    private static void requireField(Object value, String field, Persona persona, List<String> out) {
        if (value == null) {
            out.add("personas：" + persona.id() + " 缺少 " + field);
        }
    }

    private static void validateUnits(UnitSet units, List<String> out) {
        if (units == null || units.units().isEmpty()) {
            out.add("units：没有训练单元");
            return;
        }
        Set<String> ids = new HashSet<>();
        for (Unit unit : units.units()) {
            if (!ids.add(unit.id())) {
                out.add("units：id 重复 " + unit.id());
            }
            requireText(unit.title(), "units：" + unit.id() + ".title", out);
            requireText(unit.entry(), "units：" + unit.id() + ".entry", out);
            if (unit.mode() == null) {
                out.add("units：" + unit.id() + " 缺少 mode");
            }
            if (unit.roles().isEmpty()) {
                out.add("units：" + unit.id() + " 没有角色");
            }
            if (unit.minutes() <= 0) {
                out.add("units：" + unit.id() + " 分钟数非法：" + unit.minutes());
            }
            if (unit.safety() == null) {
                out.add("units：" + unit.id() + " 缺少 safety 声明（情绪安全不靠默认值）");
            } else {
                requireText(unit.safety().exitInstruction(), "units：" + unit.id() + ".safety.exitInstruction", out);
                if (unit.safety().sensitive()) {
                    if (unit.safety().prompts().isEmpty()) {
                        out.add("units：" + unit.id() + " 标了敏感但事前提示为空");
                    }
                    requireText(unit.safety().aftercare(), "units：" + unit.id() + ".safety.aftercare（敏感场次必填）", out);
                }
            }
            for (BranchScript script : unit.branchScripts()) {
                requireText(script.precondition(), "units：" + unit.id() + ".branch.precondition", out);
                requireText(script.claimPath(), "units：" + unit.id() + ".branch.claimPath", out);
            }
        }
        for (ThroughLine line : units.lines()) {
            if (line.units().isEmpty()) {
                out.add("units：贯通线 " + line.id() + " 没有单元");
            }
            for (String unitId : line.units()) {
                if (!ids.contains(unitId)) {
                    out.add("units：贯通线 " + line.id() + " 引用了不存在的单元 " + unitId);
                }
            }
            requireText(line.hintLevel(), "units：贯通线 " + line.id() + ".hintLevel", out);
        }
        if (units.ledgerTtlDays() <= 0) {
            out.add("units：账本 TTL 非法：" + units.ledgerTtlDays());
        }
        if (units.ledgerFields().size() != 3) {
            out.add("units：贯通三字段应为 3 个，实际 " + units.ledgerFields().size());
        }
    }

    private static void validateReactorLines(ReactorLineLibrary lines, List<String> out) {
        if (lines == null || lines.anchors().isEmpty()) {
            out.add("reactorLines：台词锚点为空");
            return;
        }
        Set<String> ids = new HashSet<>();
        for (ReactorLine line : lines.anchors()) {
            if (!ids.add(line.id())) {
                out.add("reactorLines：id 重复 " + line.id());
            }
            requireText(line.text(), "reactorLines：" + line.id() + ".text", out);
            if (!LINE_GROUPS.contains(line.group())) {
                out.add("reactorLines：" + line.id() + " 的 group 非法：" + line.group());
            }
            if (line.mode() == null) {
                out.add("reactorLines：" + line.id() + " 缺少 mode");
            }
        }
        for (String group : LINE_GROUPS) {
            if (lines.inGroup(group).isEmpty()) {
                out.add("reactorLines：缺少 " + group + " 组台词");
            }
        }
        for (JudgeType type : JudgeType.values()) {
            String anchorId = lines.judgmentMap().get(type.name());
            if (anchorId == null) {
                out.add("reactorLines：judgmentMap 缺少判定 " + type.name());
            } else if (lines.anchor(anchorId).isEmpty()) {
                out.add("reactorLines：judgmentMap 指向不存在的锚点 " + anchorId);
            }
        }
        if (lines.opening().isEmpty()) {
            out.add("reactorLines：openingAnchor 不存在：" + lines.openingAnchor());
        }
    }

    private static void validateModePhrases(ModePhraseSet modes, List<String> out) {
        if (modes == null || modes.modes().isEmpty()) {
            out.add("modePhrases：模式话术指纹为空");
            return;
        }
        for (Mode mode : Mode.values()) {
            if (modes.of(mode).isEmpty()) {
                out.add("modePhrases：缺少模式 " + mode.code() + " 的指纹");
            } else if (modes.phrasesOf(mode).isEmpty()) {
                out.add("modePhrases：模式 " + mode.code() + " 没有句子");
            }
        }
    }

    private static void validateFacts(ContentBundle.FactsFile facts, List<String> out) {
        if (facts == null || facts.facts().isEmpty()) {
            out.add("facts：资料事实为空（事实校验无法工作）");
            return;
        }
        Set<String> ids = new HashSet<>();
        for (Fact fact : facts.facts()) {
            if (!ids.add(fact.id())) {
                out.add("facts：id 重复 " + fact.id());
            }
            requireText(fact.text(), "facts：" + fact.id() + ".text", out);
        }
    }

    private static void expect(int declared, int actual, String path, List<String> out) {
        if (declared != actual) {
            out.add(path + " 声明 " + declared + "，实际 " + actual);
        }
    }

    private static int sizeOf(List<?> list) {
        return list == null ? 0 : list.size();
    }

    private static int sizeOf(Checklist checklist) {
        return checklist == null ? 0 : checklist.items().size();
    }

    private static void requireText(String value, String path, List<String> out) {
        if (TextUtil.isBlank(value)) {
            out.add(path + " 缺失或为空");
        }
    }
}
