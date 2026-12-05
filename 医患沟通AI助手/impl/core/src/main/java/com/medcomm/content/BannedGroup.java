package com.medcomm.content;

import com.fasterxml.jackson.annotation.JsonIgnoreProperties;
import com.medcomm.support.Mode;
import java.util.List;

/** 禁语组：承诺型（PROMISE）/ 激化型（AGITATE）/ 定性类（CHARACTERIZE）。 */
@JsonIgnoreProperties(ignoreUnknown = true)
public record BannedGroup(
        String id,
        String name,
        String code,
        Mode mode,
        String severity,
        List<BannedRule> rules) {

    public static final String PROMISE = "PROMISE";
    public static final String AGITATE = "AGITATE";
    public static final String CHARACTERIZE = "CHARACTERIZE";

    public BannedGroup {
        rules = rules == null ? List.of() : List.copyOf(rules);
    }

    public boolean isPromise() {
        return PROMISE.equals(code);
    }

    public boolean isAgitate() {
        return AGITATE.equals(code);
    }

    public boolean isCharacterize() {
        return CHARACTERIZE.equals(code);
    }
}
