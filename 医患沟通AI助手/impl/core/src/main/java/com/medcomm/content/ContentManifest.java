package com.medcomm.content;

import com.fasterxml.jackson.annotation.JsonIgnoreProperties;
import java.util.Map;

/**
 * 内容清单。counts 是 P0 基线的硬门槛（实现方案 §11）：清单 8 项、禁语 17 条、参考句 30、
 * 话头 9、技巧 15、程序话术 5、画像 6。加载时逐项核对，少一条即拒绝加载。
 */
@JsonIgnoreProperties(ignoreUnknown = true)
public record ContentManifest(
        String version,
        String generatedAt,
        String note,
        Map<String, String> assets,
        Counts counts) {

    @JsonIgnoreProperties(ignoreUnknown = true)
    public record Counts(
            int checklistItems,
            int bannedRules,
            int cards,
            int hints,
            int skills,
            int procedures,
            int personas) {
    }
}
