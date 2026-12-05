package com.medcomm.marker;

/**
 * 理解五标记（设计方案 §3.3）。跨模式通用。
 *
 * <p>两条反例必须写进规则：点头说"明白了"不算，沉默也不算。前者是假懂，后者可能是放弃，
 * 也可能是压着火。
 */
public enum Marker {
    RESTATE("复述", 5),
    ASK_SPECIFIC("追问具体", 4),
    CONDITIONAL_ACCEPT("条件化接受", 3),
    TARGET_SHIFT("攻击对象转移", 3),
    CLAIM_CONCRETIZE("诉求由抽象转具体", 3);

    private final String label;
    private final int weight;

    Marker(String label, int weight) {
        this.label = label;
        this.weight = weight;
    }

    public String label() {
        return label;
    }

    public int weight() {
        return weight;
    }
}
