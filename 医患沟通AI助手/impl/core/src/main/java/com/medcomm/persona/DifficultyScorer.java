package com.medcomm.persona;

import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;

/**
 * 难度分（1–5）：加权求和后分档，权重来自内容（T4 重构：权重外置）。
 *
 * <p>分档而不是加权平均，是为了可解释：教师看到"难度 4"，能顺着 breakdown 说出
 * 是哪几项把它推上去的。
 */
public final class DifficultyScorer {

    private final Map<String, Map<String, Integer>> weights;

    public DifficultyScorer(Map<String, Map<String, Integer>> weights) {
        this.weights = weights == null ? Map.of() : Map.copyOf(weights);
    }

    public static DifficultyScorer from(PersonasAsset asset) {
        return new DifficultyScorer(asset.difficultyWeights());
    }

    public Map<String, Integer> breakdown(Persona persona) {
        if (persona == null) {
            throw new IllegalArgumentException("persona 不能为空");
        }
        Map<String, Integer> parts = new LinkedHashMap<>();
        parts.put("personality", weight("personality", name(persona.personality())));
        parts.put("comprehension", weight("comprehension", name(persona.comprehension())));
        parts.put("escalateThreshold", weight("escalateThreshold", name(persona.escalateThreshold())));
        parts.put("easeDifficulty", weight("easeDifficulty", name(persona.easeDifficulty())));
        parts.put("authority", weight("authority", name(persona.authority())));
        parts.put("suspicion", weight("suspicion", name(persona.suspicion())));
        parts.put("chips", chipsWeight(persona.chips()));
        parts.put("disputeHistory", persona.disputeHistory() ? weight("disputeHistory", "HAS") : weight("disputeHistory", "NONE"));
        parts.put("medicalBackground", weight("medicalBackground", name(persona.medicalBackground())));
        parts.put("presence", weight("presence", name(persona.presence())));
        return Map.copyOf(parts);
    }

    public int score(Persona persona) {
        int sum = 0;
        for (int value : breakdown(persona).values()) {
            sum += value;
        }
        return sum;
    }

    /** 难度分，恒在 1–5。两个不同画像的分数可直接比较。 */
    public int difficulty(Persona persona) {
        int score = score(persona);
        if (score <= 2) {
            return 1;
        }
        if (score <= 5) {
            return 2;
        }
        if (score <= 8) {
            return 3;
        }
        if (score <= 12) {
            return 4;
        }
        return 5;
    }

    private int chipsWeight(List<Attr.Chip> chips) {
        if (chips == null || chips.isEmpty()) {
            return weight("chips", "NONE");
        }
        int max = 0;
        for (Attr.Chip chip : chips) {
            max = Math.max(max, weight("chips", chip.name()));
        }
        return max;
    }

    private int weight(String attribute, String key) {
        Map<String, Integer> table = weights.get(attribute);
        if (table == null || key == null) {
            return 0;
        }
        Integer value = table.get(key);
        return value == null ? 0 : value;
    }

    private static String name(Enum<?> value) {
        return value == null ? null : value.name();
    }
}
