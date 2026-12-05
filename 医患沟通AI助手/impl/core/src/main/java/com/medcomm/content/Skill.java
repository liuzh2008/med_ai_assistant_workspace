package com.medcomm.content;

import com.fasterxml.jackson.annotation.JsonIgnoreProperties;
import com.medcomm.support.Mode;
import java.util.List;

/** 技巧库一条。每条必须带反例——只有正例的技巧库会教出照念的人。 */
@JsonIgnoreProperties(ignoreUnknown = true)
public record Skill(
        String id,
        String name,
        List<Mode> modes,
        String example,
        String counterExample,
        String note) {

    public Skill {
        modes = modes == null ? List.of() : List.copyOf(modes);
    }

    public boolean appliesTo(Mode mode) {
        return modes.contains(mode);
    }
}
