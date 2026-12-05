package com.medcomm.content;

import com.fasterxml.jackson.annotation.JsonIgnoreProperties;
import java.util.List;
import java.util.Optional;

/**
 * 清单一项。key=true 表示"只有强调过才算覆盖"的关键项（死亡风险、替代方案、不手术后果）。
 *
 * <p>keywords 用于"从一段自由文本里判断讲到了哪几项"（三栏对比、覆盖复核都要用）。
 * 没有关键词，就只能靠模型判断"这句话算不算讲了替代方案"——那是不可复现的。
 */
@JsonIgnoreProperties(ignoreUnknown = true)
public record ChecklistItem(String id, String name, boolean key, String hint, List<String> keywords) {

    public ChecklistItem {
        keywords = keywords == null ? List.of() : List.copyOf(keywords);
        if (id == null || id.isBlank()) {
            throw new IllegalArgumentException("checklist item 缺少 id");
        }
    }

    /** 文本里是否提到了这一项（任一关键词命中）。 */
    public boolean matches(String text) {
        if (text == null || text.isBlank() || keywords.isEmpty()) {
            return false;
        }
        for (String keyword : keywords) {
            if (keyword != null && !keyword.isBlank() && text.contains(keyword)) {
                return true;
            }
        }
        return false;
    }

    public Optional<String> matchedKeyword(String text) {
        if (text == null || text.isBlank()) {
            return Optional.empty();
        }
        return keywords.stream().filter(keyword -> keyword != null && !keyword.isBlank() && text.contains(keyword))
                .findFirst();
    }
}
