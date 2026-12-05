package com.medcomm.session;

/** 说话人。家属台词也要进最近 6 轮，否则家属的反应没有上下文。 */
public enum Speaker {
    DOCTOR("医生"), PATIENT("家属");

    private final String label;

    Speaker(String label) {
        this.label = label;
    }

    public String label() {
        return label;
    }
}
