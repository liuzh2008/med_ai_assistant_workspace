package com.medcomm.composer;

import java.util.List;
import java.util.Map;

/**
 * 五槽位提示（实现方案 M6）：S1 模板 / S2 患方裁剪 / S3 资料素材 / S4 技巧 / S5 状态。
 *
 * <p>槽位分开存，不是先拼成一坨字符串：只有分开，测试才能断言"素材被正确注入""患者参数被裁剪"。
 */
public record PromptSlots(
        String templateId,
        String s1Template,
        String s2Persona,
        String s3Materials,
        String s4Skills,
        String s5State,
        List<String> materialIds,
        Map<String, String> materialTypes) {

    public PromptSlots {
        materialIds = materialIds == null ? List.of() : List.copyOf(materialIds);
        materialTypes = materialTypes == null ? Map.of() : Map.copyOf(materialTypes);
    }

    public String render() {
        if (s1Template == null) {
            return "";
        }
        return s1Template
                .replace("{{S2}}", nullSafe(s2Persona))
                .replace("{{S3}}", nullSafe(s3Materials))
                .replace("{{S4}}", nullSafe(s4Skills))
                .replace("{{S5}}", nullSafe(s5State));
    }

    public boolean hasMaterial(String id) {
        return id != null && materialIds.contains(id);
    }

    public String typeOf(String id) {
        return materialTypes.getOrDefault(id, "unknown");
    }

    private static String nullSafe(String value) {
        return value == null ? "" : value;
    }
}
