package com.medcomm.support;

import java.util.Collection;
import java.util.List;
import java.util.Optional;

/**
 * 纯文本工具：全部是确定性函数，没有模型、没有词典文件。
 *
 * <p>相似度用归一化编辑距离，不用语义相似：判定的结果是"复读 / 换说法"这种必须可解释的结论，
 * 编辑距离能指着两个字符位说清"差在哪"，语义向量不能。
 */
public final class TextUtil {

    private static final String NOISE_CHARS = "，。！？、；：\"'“”‘’（）《》〈〉「」『』,.!?;:()[]{}<>—-–~～…·％% \t\n\r";

    private TextUtil() {
    }

    public static boolean isBlank(String text) {
        return text == null || text.isBlank();
    }

    /** 去掉空白与标点，只留下参与比较的字。 */
    public static String normalize(String text) {
        if (text == null) {
            return "";
        }
        StringBuilder sb = new StringBuilder(text.length());
        for (int i = 0; i < text.length(); i++) {
            char c = text.charAt(i);
            if (NOISE_CHARS.indexOf(c) >= 0) {
                continue;
            }
            sb.append(c);
        }
        return sb.toString();
    }

    /** 归一化编辑距离相似度：1.0 表示完全一致，0.0 表示毫无重合。 */
    public static double similarity(String a, String b) {
        String x = normalize(a);
        String y = normalize(b);
        if (x.isEmpty() && y.isEmpty()) {
            return 1.0;
        }
        if (x.isEmpty() || y.isEmpty()) {
            return 0.0;
        }
        int n = x.length();
        int m = y.length();
        int[] prev = new int[m + 1];
        int[] cur = new int[m + 1];
        for (int j = 0; j <= m; j++) {
            prev[j] = j;
        }
        for (int i = 1; i <= n; i++) {
            cur[0] = i;
            for (int j = 1; j <= m; j++) {
                int cost = x.charAt(i - 1) == y.charAt(j - 1) ? 0 : 1;
                cur[j] = Math.min(Math.min(cur[j - 1] + 1, prev[j] + 1), prev[j - 1] + cost);
            }
            int[] swap = prev;
            prev = cur;
            cur = swap;
        }
        int distance = prev[m];
        return 1.0 - (double) distance / Math.max(n, m);
    }

    public static Optional<String> firstMatch(String text, Collection<String> words) {
        if (isBlank(text) || words == null) {
            return Optional.empty();
        }
        for (String word : words) {
            if (word != null && !word.isEmpty() && text.contains(word)) {
                return Optional.of(word);
            }
        }
        return Optional.empty();
    }

    public static boolean containsAny(String text, Collection<String> words) {
        return firstMatch(text, words).isPresent();
    }

    /** 归一化后按给定分隔符切分（内容里用 "|" 写多个关键词时用）。 */
    public static List<String> splitWords(String raw) {
        if (isBlank(raw)) {
            return List.of();
        }
        return List.of(raw.split("\\s*\\|\\s*"));
    }
}
