package com.medcomm.judge;

/**
 * 三种重复，三种处理（设计方案 §7.6）。
 *
 * <ul>
 *   <li>PARROTING：同措辞复读——记"原地打转"，不升级为强调；</li>
 *   <li>EMPHASIS：同一清单项换说法重讲——升级为强调过；</li>
 *   <li>NONE：没有重复。</li>
 * </ul>
 * 二者混为一谈，系统就会把"强调"误判成"啰嗦"，或把敷衍的复读当成讲清了。
 */
public enum RepeatKind {
    NONE("无重复"),
    PARROTING("原地打转（复读）"),
    EMPHASIS("换说法强调");

    private final String label;

    RepeatKind(String label) {
        this.label = label;
    }

    public String label() {
        return label;
    }
}
