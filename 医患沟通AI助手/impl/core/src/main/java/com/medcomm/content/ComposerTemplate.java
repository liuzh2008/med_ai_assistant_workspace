package com.medcomm.content;

import com.fasterxml.jackson.annotation.JsonIgnoreProperties;
import com.medcomm.support.Mode;
import com.medcomm.support.Stage;

import java.util.List;

/**
 * Composer 的提示模板（内容侧）。五槽位由代码装配，模板只规定"怎么摆、说什么"。
 *
 * <p>模板必须带占位符，否则槽位注入失效且无人察觉——校验器会逐项检查。
 */
@JsonIgnoreProperties(ignoreUnknown = true)
public record ComposerTemplate(
        String id,
        String version,
        String system,
        String userTemplate,
        int maxSuggestions,
        List<String> allowedSourceTypes) {

    public ComposerTemplate {
        allowedSourceTypes = allowedSourceTypes == null ? List.of("card", "hint", "procedure") : List.copyOf(allowedSourceTypes);
    }

    public boolean hasAllPlaceholders() {
        return userTemplate != null
                && userTemplate.contains("{{S2}}")
                && userTemplate.contains("{{S3}}")
                && userTemplate.contains("{{S4}}")
                && userTemplate.contains("{{S5}}");
    }

    /** 该模式/舞台下的模板是否被内容显式排除（当前实现不使用，保留给科室级裁剪）。 */
    public boolean appliesTo(Mode mode, Stage stage) {
        return true;
    }
}
