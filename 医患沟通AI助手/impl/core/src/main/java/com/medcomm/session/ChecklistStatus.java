package com.medcomm.session;

/**
 * 清单项的两级状态（设计方案 §7.6）。
 *
 * <p>MISSING → MENTIONED（说过一次）→ EMPHASIZED（换说法重讲/让对方复述/开场与收尾各一次）。
 * 同一句话讲三遍**不**升级：家属听到的是敷衍。
 */
public enum ChecklistStatus {
    MISSING("未讲"),
    MENTIONED("提过"),
    EMPHASIZED("强调过");

    private final String label;

    ChecklistStatus(String label) {
        this.label = label;
    }

    public String label() {
        return label;
    }

    public int rank() {
        return ordinal();
    }
}
