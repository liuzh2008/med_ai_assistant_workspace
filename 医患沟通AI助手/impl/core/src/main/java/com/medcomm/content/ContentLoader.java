package com.medcomm.content;

import com.fasterxml.jackson.databind.DeserializationFeature;
import com.fasterxml.jackson.databind.ObjectMapper;
import com.fasterxml.jackson.databind.json.JsonMapper;
import com.medcomm.persona.PersonasAsset;
import java.io.IOException;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.nio.file.Path;
import java.util.ArrayList;
import java.util.List;

/**
 * 内容加载（T1）。顺序：manifest → 逐文件读 → 结构校验 → 建仓库。
 *
 * <p>失败即抛 ContentException，不做任何"缺了就用默认值"的兜底：内容缺一条，
 * 训练里就会教错一条因果，比启动失败贵得多。
 */
public final class ContentLoader {

    private static final ObjectMapper MAPPER = JsonMapper.builder()
            .configure(DeserializationFeature.FAIL_ON_UNKNOWN_PROPERTIES, false)
            .build();

    public ContentRepository load(Path root) {
        if (root == null) {
            throw new ContentException("内容根目录为空");
        }
        Path base = root.toAbsolutePath().normalize();
        if (!Files.isDirectory(base)) {
            throw new ContentException("内容根目录不存在：" + base);
        }
        Path manifestFile = base.resolve("manifest.json");
        if (!Files.isRegularFile(manifestFile)) {
            throw new ContentException("content_manifest 缺失：" + manifestFile);
        }
        ContentManifest manifest = readRequired(manifestFile, ContentManifest.class);
        if (manifest.assets() == null || manifest.assets().isEmpty()) {
            throw new ContentException("内容 schema 校验失败", List.of("manifest.json：assets 为空"));
        }

        List<String> violations = new ArrayList<>();
        ContentBundle.ChecklistsFile checklists = readAsset(base, manifest, "checklists",
                ContentBundle.ChecklistsFile.class, violations);
        ContentBundle.BannedFile banned = readAsset(base, manifest, "banned", ContentBundle.BannedFile.class, violations);
        ContentBundle.CardsFile cards = readAsset(base, manifest, "cards", ContentBundle.CardsFile.class, violations);
        ContentBundle.HintsFile hints = readAsset(base, manifest, "hints", ContentBundle.HintsFile.class, violations);
        ContentBundle.SkillsFile skills = readAsset(base, manifest, "skills", ContentBundle.SkillsFile.class, violations);
        ContentBundle.ProceduresFile procedures = readAsset(base, manifest, "procedures",
                ContentBundle.ProceduresFile.class, violations);
        PersonasAsset personas = readAsset(base, manifest, "personas", PersonasAsset.class, violations);
        UnitSet units = readAsset(base, manifest, "units", UnitSet.class, violations);
        ReactorLineLibrary reactorLines = readAsset(base, manifest, "reactorLines", ReactorLineLibrary.class, violations);
        ModePhraseSet modePhrases = readAsset(base, manifest, "modePhrases", ModePhraseSet.class, violations);
        ComposerTemplate promptTemplate = readAsset(base, manifest, "promptTemplate", ComposerTemplate.class, violations);
        PromptMatrix promptMatrix = readAsset(base, manifest, "promptMatrix", PromptMatrix.class, violations);
        ContentBundle.FactsFile facts = readAsset(base, manifest, "facts", ContentBundle.FactsFile.class, violations);

        if (!violations.isEmpty()) {
            throw new ContentException("内容 schema 校验失败", violations);
        }

        ContentBundle bundle = new ContentBundle(base, manifest, checklists, banned, cards, hints, skills,
                procedures, personas, units, reactorLines, modePhrases, promptTemplate, promptMatrix, facts);
        List<String> semantic = ContentSchemaValidator.validate(bundle);
        if (!semantic.isEmpty()) {
            throw new ContentException("内容 schema 校验失败", semantic);
        }
        return new ContentRepository(bundle);
    }

    private <T> T readAsset(Path base, ContentManifest manifest, String key, Class<T> type, List<String> violations) {
        String relative = manifest.assets().get(key);
        if (relative == null || relative.isBlank()) {
            violations.add("manifest.json：assets 缺少 " + key);
            return null;
        }
        Path file = base.resolve(relative);
        if (!Files.isRegularFile(file)) {
            violations.add("manifest.assets." + key + " 指向的文件不存在：" + relative);
            return null;
        }
        String json;
        try {
            json = Files.readString(file, StandardCharsets.UTF_8);
        } catch (IOException e) {
            violations.add(relative + "：读取失败（" + e.getMessage() + "）");
            return null;
        }
        try {
            return MAPPER.readValue(json, type);
        } catch (IOException e) {
            violations.add(relative + "：JSON 解析或字段类型错误（" + e.getMessage() + "）");
            return null;
        }
    }

    private <T> T readRequired(Path file, Class<T> type) {
        String json;
        try {
            json = Files.readString(file, StandardCharsets.UTF_8);
        } catch (IOException e) {
            throw new ContentException("manifest.json 读取失败：" + e.getMessage());
        }
        try {
            return MAPPER.readValue(json, type);
        } catch (IOException e) {
            throw new ContentException("manifest.json 解析失败：" + e.getMessage());
        }
    }
}
