package com.medcomm.judge;

/**
 * 一次重复判定。target 是命中的清单项 id（没有清单上下文时为空）。
 */
public record Repeat(RepeatKind kind, String target, double similarity) {

    public static Repeat none(double similarity) {
        return new Repeat(RepeatKind.NONE, null, similarity);
    }

    public boolean isEmphasis() {
        return kind == RepeatKind.EMPHASIS;
    }

    public boolean isParroting() {
        return kind == RepeatKind.PARROTING;
    }
}
