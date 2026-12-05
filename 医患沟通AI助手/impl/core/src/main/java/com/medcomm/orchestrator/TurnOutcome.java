package com.medcomm.orchestrator;

import com.medcomm.composer.ComposeResult;
import com.medcomm.judge.JudgmentResult;
import com.medcomm.marker.MarkerHit;
import com.medcomm.reactor.Reaction;
import com.medcomm.session.SessionState;
import com.medcomm.session.Transcript;

import java.util.List;

/** 一轮的产物：新状态、新事件流、判定、家属反应、理解标记、建议候选。 */
public record TurnOutcome(
        SessionState state,
        Transcript transcript,
        JudgmentResult judgment,
        Reaction reaction,
        List<MarkerHit> patientMarkers,
        ComposeResult suggestions,
        List<String> notes) {

    public TurnOutcome {
        patientMarkers = patientMarkers == null ? List.of() : List.copyOf(patientMarkers);
        notes = notes == null ? List.of() : List.copyOf(notes);
    }

    public boolean hasSuggestions() {
        return suggestions != null && !suggestions.empty();
    }
}
