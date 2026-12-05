package com.medcomm.reactor;

import java.util.List;

/** 家属这一轮的反应：台词、取用的锚点、情绪结果、是否让步。 */
public record Reaction(
        String speakerId,
        String text,
        String anchorUsed,
        int emotionAfter,
        boolean concession,
        List<String> notes) {

    public Reaction {
        notes = notes == null ? List.of() : List.copyOf(notes);
    }
}
