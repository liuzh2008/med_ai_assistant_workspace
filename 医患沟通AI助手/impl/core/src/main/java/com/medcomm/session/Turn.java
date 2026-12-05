package com.medcomm.session;

import com.medcomm.support.JudgeType;

/**
 * 最近 6 轮的一条。judgment 为空表示这是家属说的话（家属不被判定八类）。
 *
 * <p>effective 存进轮次而不是由判定类型现算，是为了让"连续两次有效回应"这条规则
 * 在快照恢复后仍然成立——状态里必须能复原出它。
 */
public record Turn(Speaker speaker, String text, JudgeType judgment, boolean effective) {

    public static Turn doctor(String text, JudgeType judgment, boolean effective) {
        return new Turn(Speaker.DOCTOR, text, judgment, effective);
    }

    public static Turn patient(String text) {
        return new Turn(Speaker.PATIENT, text, null, false);
    }

    public boolean isDoctor() {
        return speaker == Speaker.DOCTOR;
    }
}
