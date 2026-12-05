package com.medcomm.persona;

import com.fasterxml.jackson.annotation.JsonIgnoreProperties;
import com.medcomm.support.Stage;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.Optional;

/**
 * personas.json 的整体：6 个预置画像 + 家属组 + 舞台白名单 + 难度权重。
 *
 * <p>白名单与权重都在内容里：教师按科室改得动，改完不用发版。
 */
@JsonIgnoreProperties(ignoreUnknown = true)
public record PersonasAsset(
        List<Persona> personas,
        List<PersonaGroup> groups,
        Map<String, List<String>> stageWhitelist,
        Map<String, Map<String, Integer>> difficultyWeights) {

    public PersonasAsset {
        personas = personas == null ? List.of() : List.copyOf(personas);
        groups = groups == null ? List.of() : List.copyOf(groups);
        stageWhitelist = stageWhitelist == null ? Map.of() : Map.copyOf(stageWhitelist);
        difficultyWeights = difficultyWeights == null ? Map.of() : Map.copyOf(difficultyWeights);
    }

    public Optional<Persona> persona(String id) {
        if (id == null) {
            return Optional.empty();
        }
        return personas.stream().filter(p -> p.id().equals(id)).findFirst();
    }

    public Optional<PersonaGroup> group(String id) {
        if (id == null) {
            return Optional.empty();
        }
        return groups.stream().filter(g -> g.id().equals(id)).findFirst();
    }

    /** 舞台 → 允许给模型的参数键。未登记的舞台返回空列表（宁可少给，不可多给）。 */
    public List<String> whitelist(Stage stage) {
        if (stage == null) {
            return List.of();
        }
        List<String> keys = stageWhitelist.get(stage.name());
        return keys == null ? List.of() : List.copyOf(keys);
    }

    /** 把白名单转成 PersonaTrimmer 用的数据形态。 */
    public Map<Stage, List<String>> whitelistByStage() {
        Map<Stage, List<String>> map = new LinkedHashMap<>();
        for (Stage stage : Stage.values()) {
            map.put(stage, whitelist(stage));
        }
        return Map.copyOf(map);
    }

    public Map<String, Integer> weights(String attribute) {
        Map<String, Integer> weights = difficultyWeights.get(attribute);
        return weights == null ? Map.of() : Map.copyOf(weights);
    }
}
