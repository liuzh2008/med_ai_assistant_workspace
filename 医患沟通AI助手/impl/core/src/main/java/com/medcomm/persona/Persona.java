package com.medcomm.persona;

import com.fasterxml.jackson.annotation.JsonIgnoreProperties;
import java.util.Collections;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;

/**
 * 一个家属的三层参数。不可变；裁剪与难度计算都是它的纯函数。
 */
@JsonIgnoreProperties(ignoreUnknown = true)
public record Persona(
        String id,
        String name,
        String oneLine,
        Attr.Age age,
        Attr.Gender gender,
        Attr.Relation relation,
        Attr.DecisionRole decisionRole,
        Attr.Presence presence,
        String occupation,
        Attr.UrbanRural urbanRural,
        Attr.Economy economy,
        Attr.MedicalBackground medicalBackground,
        Attr.Education education,
        Attr.Comprehension comprehension,
        Attr.Language language,
        Attr.Hearing hearing,
        Attr.Literacy literacy,
        Attr.Personality personality,
        int emotionStart,
        Attr.Threshold escalateThreshold,
        Attr.EaseDifficulty easeDifficulty,
        Attr.Authority authority,
        Attr.Suspicion suspicion,
        List<Attr.Chip> chips,
        boolean disputeHistory,
        Attr.ExpressionStyle expressionStyle,
        List<String> nonNegotiables,
        int difficultyPreview) {

    public Persona {
        chips = chips == null ? List.of() : List.copyOf(chips);
        nonNegotiables = nonNegotiables == null ? List.of() : List.copyOf(nonNegotiables);
    }

    /**
     * 供裁剪与 prompt 注入使用的参数表。键名是跨模块契约（舞台白名单引用同一批键名），
     * 值是中文——给模型看的东西不应该是枚举名。
     */
    public Map<String, String> toParamMap() {
        Map<String, String> params = new LinkedHashMap<>();
        params.put("age", age == null ? "" : age.label());
        params.put("gender", gender == null ? "" : gender.label());
        params.put("relation", relation == null ? "" : relation.label());
        params.put("decisionRole", decisionRole == null ? "" : decisionRole.label());
        params.put("presence", presence == null ? "" : presence.label());
        params.put("occupation", occupation == null ? "" : occupation);
        params.put("urbanRural", urbanRural == null ? "" : urbanRural.label());
        params.put("economy", economy == null ? "" : economy.label());
        params.put("medicalBackground", medicalBackground == null ? "" : medicalBackground.label());
        params.put("education", education == null ? "" : education.label());
        params.put("comprehension", comprehension == null ? "" : comprehension.label());
        params.put("language", language == null ? "" : language.label());
        params.put("hearing", hearing == null ? "" : hearing.label());
        params.put("literacy", literacy == null ? "" : literacy.label());
        params.put("personality", personality == null ? "" : personality.label());
        params.put("emotionStart", String.valueOf(emotionStart));
        params.put("escalateThreshold", escalateThreshold == null ? "" : escalateThreshold.label());
        params.put("easeDifficulty", easeDifficulty == null ? "" : easeDifficulty.label());
        params.put("authority", authority == null ? "" : authority.label());
        params.put("suspicion", suspicion == null ? "" : suspicion.label());
        params.put("chips", String.join("、", chips.stream().map(Attr.Chip::label).toList()));
        params.put("disputeHistory", disputeHistory ? "有" : "无");
        params.put("expressionStyle", expressionStyle == null ? "" : expressionStyle.label());
        return Collections.unmodifiableMap(params);
    }

    public boolean hasChip(Attr.Chip chip) {
        return chips.contains(chip);
    }

    public boolean hasNonNegotiables() {
        return !nonNegotiables.isEmpty();
    }
}
