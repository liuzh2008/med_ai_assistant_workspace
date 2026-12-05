package com.medcomm.support;

import java.util.ArrayList;
import java.util.List;
import java.util.regex.Matcher;
import java.util.regex.Pattern;

/**
 * 数字抽取。只在"数字 + 单位"这个粒度上工作，不做语义理解。
 *
 * <p>为什么带单位：不带单位的裸数字放行，会把"赔 20 万"和"住院 20 天"混为一谈——
 * 前者是资料里没有的编造，后者是资料里写着的。单位是这两类事实的最小区分依据。
 */
public final class Numbers {

    /** 认得的单位。顺序影响正则的可选分支，长的放在前面（分钟、小时先于单个字）。 */
    private static final String UNIT_PATTERN = "分钟|小时|%|％|天|年|月|周|万|次|个|岁|ml|mg";

    private static final Pattern TOKEN = Pattern.compile(
            "(?:(\\d+(?:\\.\\d+)?)\\s*[–—\\-~～至到]\\s*(\\d+(?:\\.\\d+)?)|(\\d+(?:\\.\\d+)?))\\s*("
                    + UNIT_PATTERN + ")?");

    private Numbers() {
    }

    public static List<NumberToken> extract(String text) {
        if (TextUtil.isBlank(text)) {
            return List.of();
        }
        List<NumberToken> tokens = new ArrayList<>();
        Matcher matcher = TOKEN.matcher(text);
        while (matcher.find()) {
            String unit = normalizeUnit(matcher.group(4));
            if (matcher.group(1) != null) {
                // 区间：3–8% 拆成 3% 与 8%，两端都算"资料里出现过的数字"
                tokens.add(new NumberToken(matcher.group(1), Double.parseDouble(matcher.group(1)), unit));
                tokens.add(new NumberToken(matcher.group(2), Double.parseDouble(matcher.group(2)), unit));
            } else {
                String raw = matcher.group(3);
                tokens.add(new NumberToken(raw, Double.parseDouble(raw), unit));
            }
        }
        return tokens;
    }

    static String normalizeUnit(String unit) {
        if (unit == null) {
            return "";
        }
        String u = unit.trim();
        if ("％".equals(u)) {
            return "%";
        }
        return u.toLowerCase();
    }
}
