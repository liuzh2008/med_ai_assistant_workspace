package com.medcomm.orchestrator;

import com.medcomm.persona.Persona;
import com.medcomm.support.HintLevel;
import com.medcomm.support.Mode;
import com.medcomm.support.Stage;

/**
 * 一轮的输入。persona 是"整张卡"，裁剪在 pipeline 内按舞台做——调用方拿不到裁剪逻辑，
 * 就不会有人绕过它直接把三层参数塞进 prompt。
 *
 * <p>{@code unitId} 用来选本单元的清单：U1 是择期手术八项、S-PCI-CMR 是 PCI 八项（含 CMR 排队）。
 * 为空时退回默认清单（U1），兼容早期调用方与单元无关的测试。
 */
public record TurnRequest(
        int seq,
        String text,
        int silentSeconds,
        Mode mode,
        Stage stage,
        HintLevel hintLevel,
        String claim,
        Persona persona,
        boolean wantSuggestions,
        String unitId) {

    /** 不知道单元的老调用方：走默认清单。 */
    public TurnRequest(int seq, String text, int silentSeconds, Mode mode, Stage stage, HintLevel hintLevel,
                       String claim, Persona persona, boolean wantSuggestions) {
        this(seq, text, silentSeconds, mode, stage, hintLevel, claim, persona, wantSuggestions, null);
    }

    public static TurnRequest of(int seq, String text, Persona persona) {
        return new TurnRequest(seq, text, 0, Mode.COLD, Stage.DISCUSS_PROCEDURE, HintLevel.EXAM, null, persona,
                false);
    }

    public TurnRequest withSuggestions(String claim) {
        return new TurnRequest(seq, text, silentSeconds, mode, stage, hintLevel, claim, persona, true, unitId);
    }

    public TurnRequest withUnit(String newUnitId) {
        return new TurnRequest(seq, text, silentSeconds, mode, stage, hintLevel, claim, persona, wantSuggestions,
                newUnitId);
    }
}
