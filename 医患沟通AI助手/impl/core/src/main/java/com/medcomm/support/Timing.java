package com.medcomm.support;

/** 提示时机（设计方案 §8.4）。模式一事后为主、模式二即时、模式三混合。 */
public enum Timing {
    IMMEDIATE("即时"),
    AFTER("事后"),
    PASSIVE("被动查看"),
    MIXED("混合（承诺即时／定性事后）");

    private final String label;

    Timing(String label) {
        this.label = label;
    }

    public String label() {
        return label;
    }
}
