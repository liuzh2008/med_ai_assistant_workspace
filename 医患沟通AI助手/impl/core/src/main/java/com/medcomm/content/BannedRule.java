package com.medcomm.content;

import com.fasterxml.jackson.annotation.JsonIgnoreProperties;
import java.util.List;
import java.util.Optional;

/**
 * 一条禁语规则。pattern 是规范写法，variants 是同一句话的常见变体（加语气词、换语序）。
 *
 * <p>禁语不能只存一句标准话术：真实对话里没人照标准念。变体表是这条规则真正起作用的部分。
 */
@JsonIgnoreProperties(ignoreUnknown = true)
public record BannedRule(String id, String pattern, List<String> variants) {

    public BannedRule {
        variants = variants == null ? List.of() : List.copyOf(variants);
    }

    public Optional<String> matchedForm(String text) {
        if (text == null || text.isBlank()) {
            return Optional.empty();
        }
        if (matched(text, pattern)) {
            return Optional.of(pattern);
        }
        for (String variant : variants) {
            if (matched(text, variant)) {
                return Optional.of(variant);
            }
        }
        return Optional.empty();
    }

    /**
     * 匹配要排除被否定的用法：「您最不放心的是哪一点」不含承诺，它是接住。
     *
     * <p>判据：只要有一处命中前面不是"不/没/别"，就算真命中。全部命中都被否定时不算——
     * 这比维护一张"不放心"白名单可靠，也不会让新变体重新踩坑。
     */
    private static boolean matched(String text, String form) {
        if (form == null || form.isBlank()) {
            return false;
        }
        int index = text.indexOf(form);
        while (index >= 0) {
            boolean negated = index > 0 && "不没别非".indexOf(text.charAt(index - 1)) >= 0;
            if (!negated) {
                return true;
            }
            index = text.indexOf(form, index + 1);
        }
        return false;
    }

    public boolean matches(String text) {
        return matchedForm(text).isPresent();
    }
}
