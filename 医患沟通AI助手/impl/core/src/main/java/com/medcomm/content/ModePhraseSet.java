package com.medcomm.content;

import com.fasterxml.jackson.annotation.JsonIgnoreProperties;
import com.medcomm.support.Mode;
import java.util.Comparator;
import java.util.List;
import java.util.Optional;

/** 一套模式话术指纹。用于模式错配判定，也用于"这句话听起来像哪套模式"的解释。 */
@JsonIgnoreProperties(ignoreUnknown = true)
public record ModePhraseSet(List<ModePhrase> modes) {

    public ModePhraseSet {
        List<ModePhrase> copy = modes == null ? List.of() : List.copyOf(modes);
        copy = copy.stream().sorted(Comparator.comparingInt(m -> m.mode().code())).toList();
        modes = copy;
    }

    public Optional<ModePhrase> of(Mode mode) {
        return modes.stream().filter(m -> m.mode() == mode).findFirst();
    }

    public List<String> phrasesOf(Mode mode) {
        return of(mode).map(ModePhrase::phrases).orElse(List.of());
    }
}
