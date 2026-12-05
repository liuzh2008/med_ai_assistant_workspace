package com.medcomm.support;

/**
 * 舞台：当前这一轮该给模型看哪一组患方参数（TDD 指南 T3 / 实现方案 M2）。
 *
 * <p>裁剪的目的不是"少给点"，是"只给这一轮用得到的"。舞台由当前该做的动作决定：
 * 接情绪时不看学历，谈程序时不看识字。
 */
public enum Stage {
    ACKNOWLEDGE_EMOTION("接情绪"),
    GIVE_FACTS("给事实"),
    DISCUSS_PROCEDURE("谈程序"),
    CLOSE("收束");

    private final String label;

    Stage(String label) {
        this.label = label;
    }

    public String label() {
        return label;
    }

    /** 中文字段名反查；内容文件里若用中文写舞台，也能识别。 */
    public static Stage fromLabel(String label) {
        for (Stage s : values()) {
            if (s.label.equals(label) || s.name().equals(label)) {
                return s;
            }
        }
        throw new IllegalArgumentException("未知舞台：" + label);
    }
}
