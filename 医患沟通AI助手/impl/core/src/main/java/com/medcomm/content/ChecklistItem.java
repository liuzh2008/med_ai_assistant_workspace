package com.medcomm.content;

import com.fasterxml.jackson.annotation.JsonIgnoreProperties;

/**
 * 清单一项。key=true 表示"只有强调过才算覆盖"的关键项（死亡风险、替代方案、不手术后果）。
 */
@JsonIgnoreProperties(ignoreUnknown = true)
public record ChecklistItem(String id, String name, boolean key, String hint) {

    public ChecklistItem {
        if (id == null || id.isBlank()) {
            throw new IllegalArgumentException("checklist item 缺少 id");
        }
    }
}
