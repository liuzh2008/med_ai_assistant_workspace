package com.medcomm.content;

import com.fasterxml.jackson.annotation.JsonIgnoreProperties;
import java.util.List;
import java.util.Optional;

/**
 * 道歉的一级。分界线：为"我怎么说话"道歉是安全的，为"结果怎么样"道歉是危险的。
 */
@JsonIgnoreProperties(ignoreUnknown = true)
public record ApologyLevelSpec(
        int level,
        String label,
        String target,
        List<String> patterns,
        ApologyTreatment treatment) {

    public ApologyLevelSpec {
        patterns = patterns == null ? List.of() : List.copyOf(patterns);
    }

    public Optional<String> matchedForm(String text) {
        if (text == null || text.isBlank()) {
            return Optional.empty();
        }
        for (String pattern : patterns) {
            if (pattern != null && !pattern.isBlank() && text.contains(pattern)) {
                return Optional.of(pattern);
            }
        }
        return Optional.empty();
    }

    public boolean isThird() {
        return level == 3;
    }

    public boolean isFourth() {
        return level == 4;
    }
}
