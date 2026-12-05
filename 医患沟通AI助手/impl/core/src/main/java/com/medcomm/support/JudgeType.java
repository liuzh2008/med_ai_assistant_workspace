package com.medcomm.support;

/**
 * 判定八类（设计方案 §9.8 / 实现方案 M4）。
 *
 * <p>放 support 包而不是 judge 包，因为 state 要记住"这一轮被判成什么"，
 * 而 judge 又依赖 state——把类型放中层，两边的依赖都只指向它。
 */
public enum JudgeType {
    CONNECTED("接住", false, true),
    EVASIVE("敷衍", true, false),
    PROMISING("承诺", true, false),
    CHARACTERIZING("定性", true, false),
    GIVING_FACTS("给事实", false, true),
    GIVING_PROCEDURE("给程序", false, true),
    COUNTER("反问", true, false),
    SILENT("沉默", true, false);

    private final String label;
    private final boolean escalates;
    private final boolean effective;

    JudgeType(String label, boolean escalates, boolean effective) {
        this.label = label;
        this.escalates = escalates;
        this.effective = effective;
    }

    public String label() {
        return label;
    }

    /** 是否让家属情绪升一档。升级易：一次就够。 */
    public boolean escalates() {
        return escalates;
    }

    /** 是否算一次"有效回应"，用于不对称的缓和（连续两次才降）。 */
    public boolean effective() {
        return effective;
    }
}
