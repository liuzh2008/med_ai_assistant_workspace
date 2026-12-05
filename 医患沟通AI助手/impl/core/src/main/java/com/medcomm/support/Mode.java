package com.medcomm.support;

import com.fasterxml.jackson.annotation.JsonCreator;
import com.fasterxml.jackson.annotation.JsonValue;

/**
 * 三种模式（设计方案 §3.2）。
 *
 * <p>模式决定"禁忌方向"：一防承诺、二防激化、三两个都防且更严。判错模式，建议会反向——
 * 所以模式不提供手动切换，由场景（Unit）自带。
 */
public enum Mode {
    /** 模式一 · 高利害沟通（稳）。 */
    STABLE(1, "稳", "模式一 · 高利害沟通"),
    /** 模式二 · 情绪冲突（暖）。 */
    WARM(2, "暖", "模式二 · 情绪冲突"),
    /** 模式三 · 责任对峙（冷）。 */
    COLD(3, "冷", "模式三 · 责任对峙");

    private final int code;
    private final String shortLabel;
    private final String title;

    Mode(int code, String shortLabel, String title) {
        this.code = code;
        this.shortLabel = shortLabel;
        this.title = title;
    }

    @JsonValue
    public int code() {
        return code;
    }

    public String shortLabel() {
        return shortLabel;
    }

    public String title() {
        return title;
    }

    @JsonCreator
    public static Mode fromCode(int code) {
        for (Mode m : values()) {
            if (m.code == code) {
                return m;
            }
        }
        throw new IllegalArgumentException("未知模式编号：" + code + "（只允许 1/2/3）");
    }
}
