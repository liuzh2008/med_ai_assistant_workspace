package com.medcomm.content;

import com.fasterxml.jackson.annotation.JsonIgnoreProperties;
import com.medcomm.persona.PersonasAsset;
import java.nio.file.Path;
import java.util.List;
import java.util.Optional;

/**
 * 一次加载的全部原始资产。加载与校验分开：Loader 只负责读与反序列化，
 * 结构正确性全部交给 ContentSchemaValidator——这样"哪一条不合法"能被单独测。
 */
public record ContentBundle(
        Path root,
        ContentManifest manifest,
        ChecklistsFile checklists,
        BannedFile banned,
        CardsFile cards,
        HintsFile hints,
        SkillsFile skills,
        ProceduresFile procedures,
        PersonasAsset personas,
        UnitSet units,
        ReactorLineLibrary reactorLines,
        ModePhraseSet modePhrases,
        ComposerTemplate promptTemplate,
        PromptMatrix promptMatrix,
        FactsFile facts) {

    @JsonIgnoreProperties(ignoreUnknown = true)
    public record ChecklistsFile(String note, List<Checklist> checklists) {

        public ChecklistsFile {
            checklists = checklists == null ? List.of() : List.copyOf(checklists);
        }

        public int itemCount() {
            return checklists.stream().mapToInt(Checklist::size).sum();
        }

        public Optional<Checklist> byId(String id) {
            if (id == null) {
                return Optional.empty();
            }
            return checklists.stream().filter(checklist -> checklist.id().equals(id)).findFirst();
        }
    }

    @JsonIgnoreProperties(ignoreUnknown = true)
    public record BannedFile(
            String version,
            String note,
            List<BannedGroup> groups,
            List<ApologyLevelSpec> apologyLevels,
            List<String> concessionPatterns) {

        public BannedFile {
            groups = groups == null ? List.of() : List.copyOf(groups);
            apologyLevels = apologyLevels == null ? List.of() : List.copyOf(apologyLevels);
            concessionPatterns = concessionPatterns == null ? List.of() : List.copyOf(concessionPatterns);
        }
    }

    @JsonIgnoreProperties(ignoreUnknown = true)
    public record CardsFile(String version, String note, List<ReferenceCard> cards) {
        public CardsFile {
            cards = cards == null ? List.of() : List.copyOf(cards);
        }
    }

    @JsonIgnoreProperties(ignoreUnknown = true)
    public record HintsFile(String version, String note, String fallback, List<HintPhrase> hints) {
        public HintsFile {
            hints = hints == null ? List.of() : List.copyOf(hints);
        }
    }

    @JsonIgnoreProperties(ignoreUnknown = true)
    public record SkillsFile(String version, String note, List<Skill> skills) {
        public SkillsFile {
            skills = skills == null ? List.of() : List.copyOf(skills);
        }
    }

    @JsonIgnoreProperties(ignoreUnknown = true)
    public record ProceduresFile(String version, String note, List<ProcedureLine> procedures) {
        public ProceduresFile {
            procedures = procedures == null ? List.of() : List.copyOf(procedures);
        }
    }

    @JsonIgnoreProperties(ignoreUnknown = true)
    public record FactsFile(String version, String note, List<Fact> facts) {
        public FactsFile {
            facts = facts == null ? List.of() : List.copyOf(facts);
        }
    }
}
