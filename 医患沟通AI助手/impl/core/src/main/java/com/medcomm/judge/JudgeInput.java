package com.medcomm.judge;

import com.medcomm.session.SessionState;
import com.medcomm.support.Mode;

/**
 * 判定输入：一句话（可能为空）+ 静默秒数 + 当前模式 + 当前状态。
 *
 * <p>状态进输入，是因为同一句话在不同位置含义不同——第二次解释和第三次解释，
 * 判定一样、该给的动作不一样。
 */
public record JudgeInput(String text, int silentSeconds, Mode mode, SessionState state) {

    public static JudgeInput of(String text) {
        return new JudgeInput(text, 0, Mode.COLD, null);
    }

    public static JudgeInput of(String text, Mode mode) {
        return new JudgeInput(text, 0, mode, null);
    }

    public static JudgeInput silent(int seconds) {
        return new JudgeInput("", seconds, Mode.COLD, null);
    }

    public JudgeInput withState(SessionState state) {
        return new JudgeInput(text, silentSeconds, mode, state);
    }
}
