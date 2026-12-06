package com.medcomm.content;

import com.medcomm.persona.Persona;
import com.medcomm.persona.PersonaGroup;
import com.medcomm.persona.PersonasAsset;
import com.medcomm.support.Mode;
import com.medcomm.support.Stage;
import java.nio.file.Path;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.Optional;

/**
 * 内容仓库：只读视图 + 检索（实现方案 M1 的接口）。
 *
 * <p>不可变：热更是"换一个仓库引用"，不是"改这个仓库"。所以读到一半的内容永远是同一版，
 * 不会出现前半句用旧清单、后半句用新清单。
 */
public final class ContentRepository {

    private final Path root;
    private final ContentManifest manifest;
    private final Map<String, Checklist> checklists;
    private final Checklist defaultChecklist;
    private final BannedLibrary banned;
    private final List<ReferenceCard> cards;
    private final List<HintPhrase> hints;
    private final String hintFallback;
    private final List<Skill> skills;
    private final List<ProcedureLine> procedures;
    private final PersonasAsset personas;
    private final UnitSet units;
    private final ReactorLineLibrary reactorLines;
    private final ModePhraseSet modePhrases;
    private final ComposerTemplate promptTemplate;
    private final PromptMatrix promptMatrix;
    private final FactLedger facts;

    ContentRepository(ContentBundle bundle) {
        this.root = bundle.root();
        this.manifest = bundle.manifest();
        this.checklists = new LinkedHashMap<>();
        if (bundle.checklists() != null) {
            for (Checklist checklist : bundle.checklists().checklists()) {
                this.checklists.put(checklist.id(), checklist);
            }
        }
        this.defaultChecklist = this.checklists.get("C-U1-PREOP");
        this.banned = new BannedLibrary(bundle.banned().groups(), bundle.banned().apologyLevels(),
                bundle.banned().concessionPatterns());
        this.cards = List.copyOf(bundle.cards().cards());
        this.hints = List.copyOf(bundle.hints().hints());
        this.hintFallback = bundle.hints().fallback();
        this.skills = List.copyOf(bundle.skills().skills());
        this.procedures = List.copyOf(bundle.procedures().procedures());
        this.personas = bundle.personas();
        this.units = bundle.units();
        this.reactorLines = bundle.reactorLines();
        this.modePhrases = bundle.modePhrases();
        this.promptTemplate = bundle.promptTemplate();
        this.promptMatrix = bundle.promptMatrix();
        this.facts = FactLedger.from(bundle.facts().facts());
    }

    public Path root() {
        return root;
    }

    public ContentManifest manifest() {
        return manifest;
    }

    public String version() {
        return manifest == null ? null : manifest.version();
    }

    /** 默认清单（U1 术前谈话）：只为兼容旧调用；新代码应当用 {@link #checklist(String)}。 */
    public Checklist checklist() {
        return defaultChecklist;
    }

    public List<Checklist> checklists() {
        return List.copyOf(checklists.values());
    }

    public Optional<Checklist> checklist(String id) {
        return Optional.ofNullable(id == null ? null : checklists.get(id));
    }

    /** 某个单元要讲的清单项；没有清单的单元（U2/U3）返回空列表。 */
    public List<ChecklistItem> listChecklist(String unitId) {
        return units.checklistId(unitId)
                .flatMap(this::checklist)
                .map(Checklist::items)
                .orElse(List.of());
    }

    public BannedLibrary banned() {
        return banned;
    }

    public List<ReferenceCard> cards() {
        return cards;
    }

    /** 按模式 + 诉求 + 舞台找参考句；claim 为空表示不限。 */
    public List<ReferenceCard> findCards(Mode mode, String claim, Stage stage) {
        return cards.stream()
                .filter(card -> mode == null || card.mode() == mode)
                .filter(card -> stage == null || card.stage() == stage)
                .filter(card -> claim == null || claim.isBlank() || claim.equals(card.claim()))
                .toList();
    }

    public List<HintPhrase> hints() {
        return hints;
    }

    public String hintFallback() {
        return hintFallback;
    }

    public List<HintPhrase> hintsFor(Mode mode, Stage stage) {
        return hints.stream()
                .filter(hint -> mode == null || hint.mode() == mode)
                .filter(hint -> stage == null || hint.stage() == stage)
                .toList();
    }

    public List<Skill> skills() {
        return skills;
    }

    public Optional<Skill> getSkill(String id) {
        return skills.stream().filter(skill -> skill.id().equals(id)).findFirst();
    }

    public List<ProcedureLine> procedures() {
        return procedures;
    }

    /** 按条款/标题找程序话术；article 可以是条款号的一部分，也可以是标题。 */
    public Optional<ProcedureLine> getProcedure(String article) {
        if (article == null || article.isBlank()) {
            return Optional.empty();
        }
        return procedures.stream()
                .filter(line -> (line.source() != null && line.source().contains(article))
                        || (line.title() != null && line.title().contains(article)))
                .findFirst();
    }

    public PersonasAsset personas() {
        return personas;
    }

    public Optional<Persona> persona(String id) {
        return personas.persona(id);
    }

    public Optional<PersonaGroup> personaGroup(String id) {
        return personas.group(id);
    }

    public UnitSet units() {
        return units;
    }

    public Optional<Unit> unit(String id) {
        return units.unit(id);
    }

    public Optional<ThroughLine> throughLine(String id) {
        return units.line(id);
    }

    public ReactorLineLibrary reactorLines() {
        return reactorLines;
    }

    public ModePhraseSet modePhrases() {
        return modePhrases;
    }

    /** Composer 的提示模板（五槽位）。 */
    public ComposerTemplate promptTemplate() {
        return promptTemplate;
    }

    /** 提示矩阵（3 模式 × 3 强度 + 时机）。 */
    public PromptMatrix promptMatrix() {
        return promptMatrix;
    }

    public FactLedger facts() {
        return facts;
    }
}
