package com.medcomm.judge;

import java.util.Optional;

/** 一轮判定的三件产物。 */
public record JudgmentResult(Judgment judgment, Repeat repeat, Optional<Mismatch> mismatch) {

    public JudgmentResult {
        mismatch = mismatch == null ? Optional.empty() : mismatch;
    }

    public boolean hasMismatch() {
        return mismatch.isPresent();
    }

    public boolean isEmphasis() {
        return repeat != null && repeat.isEmphasis();
    }

    public boolean isParroting() {
        return repeat != null && repeat.isParroting();
    }
}
