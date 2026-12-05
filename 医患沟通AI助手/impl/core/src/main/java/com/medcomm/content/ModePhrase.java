package com.medcomm.content;

import com.fasterxml.jackson.annotation.JsonIgnoreProperties;
import com.medcomm.support.Mode;
import java.util.List;

/** 某个模式的话术指纹。 */
@JsonIgnoreProperties(ignoreUnknown = true)
public record ModePhrase(Mode mode, List<String> phrases) {

    public ModePhrase {
        phrases = phrases == null ? List.of() : List.copyOf(phrases);
    }
}
