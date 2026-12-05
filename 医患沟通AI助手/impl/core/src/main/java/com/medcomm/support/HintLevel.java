package com.medcomm.support;

/**
 * 提示强度（设计方案 §8.1）：新手给答案、进阶只给禁令、考核零提示。
 *
 * <p>它与模式正交：模式决定"给什么内容"，强度决定"给什么形式"。混为一谈，就会出现
 * "模式三新手档只给禁令于是学员干脆沉默"这类事故。
 */
public enum HintLevel {
    NOVICE("新手（给答案）"),
    GUIDED("进阶（只给禁令）"),
    EXAM("考核（零提示）");

    private final String label;

    HintLevel(String label) {
        this.label = label;
    }

    public String label() {
        return label;
    }
}
