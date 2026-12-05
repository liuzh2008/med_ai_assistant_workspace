package com.medcomm.support;

/** 从文本里抽出来的一个数字：值、单位、原文写法。 */
public record NumberToken(String raw, double value, String unit) {

    public boolean hasUnit() {
        return unit != null && !unit.isEmpty();
    }

    @Override
    public String toString() {
        return raw + unit;
    }
}
