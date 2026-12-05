package com.medcomm.support;

/**
 * 分层判据档位（设计方案 §7.5）。与"提示强度"（{@link HintLevel}）是两条正交的轴：
 * 档位说的是学员需要练什么，提示强度说的是系统给多少脚手架。
 *
 * <p>分层是内容路径，不是给人贴标签，也不产生排名。
 */
public enum Level {
    BASIC("基础"),
    ADVANCED("进阶"),
    EXPERT("专家");

    private final String label;

    Level(String label) {
        this.label = label;
    }

    public String label() {
        return label;
    }
}
