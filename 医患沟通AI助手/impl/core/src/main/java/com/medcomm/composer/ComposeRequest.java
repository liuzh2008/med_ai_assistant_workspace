package com.medcomm.composer;

import com.medcomm.guard.Downgrade;
import com.medcomm.session.SessionState;
import com.medcomm.support.HintLevel;
import com.medcomm.support.Mode;
import com.medcomm.support.Stage;
import com.medcomm.persona.TrimmedPersona;

import java.util.List;

/** 一次组装的输入。患方被裁剪过：给模型的只能是这一轮舞台允许的参数。 */
public record ComposeRequest(
        Mode mode,
        Stage stage,
        String claim,
        TrimmedPersona persona,
        SessionState state,
        HintLevel hintLevel,
        int maxSuggestions) {

    public ComposeRequest {
        maxSuggestions = maxSuggestions <= 0 ? 3 : Math.min(maxSuggestions, 3);
    }

    public static ComposeRequest of(Mode mode, Stage stage, String claim, TrimmedPersona persona,
                                    SessionState state) {
        return new ComposeRequest(mode, stage, claim, persona, state, HintLevel.NOVICE, 3);
    }
}
