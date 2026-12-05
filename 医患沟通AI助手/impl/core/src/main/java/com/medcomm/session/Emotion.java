package com.medcomm.session;

import com.fasterxml.jackson.annotation.JsonIgnoreProperties;

/**
 * 情绪值（1–5）+ 走势。值域写死在类型里：1 以下和 5 以上没有语义，允许就越界。
 */
@JsonIgnoreProperties(ignoreUnknown = true)
public record Emotion(int value, Trend trend) {

    public static final int MIN = 1;
    public static final int MAX = 5;

    public Emotion {
        if (value < MIN || value > MAX) {
            throw new IllegalArgumentException("情绪值必须在 " + MIN + "–" + MAX + " 之间，收到 " + value);
        }
        if (trend == null) {
            trend = Trend.FLAT;
        }
    }

    public static Emotion of(int value) {
        return new Emotion(value, Trend.FLAT);
    }

    public static Emotion neutral() {
        return new Emotion(3, Trend.FLAT);
    }

    /** 按增量移动，并记录走势；越界时停在边界，走势按"实际发生了什么"算。 */
    public Emotion shift(int delta) {
        int next = Math.max(MIN, Math.min(MAX, value + delta));
        return new Emotion(next, Trend.between(value, next));
    }
}
