package com.medcomm.content;

import com.fasterxml.jackson.annotation.JsonIgnoreProperties;
import java.util.List;

/** 贯通线：长（1→2→3）与短（2→3）。短贯通更常用，默认提示强度也不同。 */
@JsonIgnoreProperties(ignoreUnknown = true)
public record ThroughLine(String id, String name, List<String> units, String hintLevel, int minutes, String note) {

    public ThroughLine {
        units = units == null ? List.of() : List.copyOf(units);
    }
}
