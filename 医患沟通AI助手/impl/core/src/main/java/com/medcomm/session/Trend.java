package com.medcomm.session;

/** 情绪走势。由"变化前后的值"决定，不由调用方声明——声明会撒谎，差值不会。 */
public enum Trend {
    UP("升"), FLAT("平"), DOWN("降");

    private final String label;

    Trend(String label) {
        this.label = label;
    }

    public String label() {
        return label;
    }

    public static Trend between(int before, int after) {
        if (after > before) {
            return UP;
        }
        if (after < before) {
            return DOWN;
        }
        return FLAT;
    }
}
