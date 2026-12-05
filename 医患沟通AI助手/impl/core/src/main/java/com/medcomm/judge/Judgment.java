package com.medcomm.judge;

import com.medcomm.support.JudgeType;
import java.util.List;

/**
 * 一句医生的判定结果。每条判定必须带 basis——说不出依据的判定不许出。
 *
 * <p>emotionDelta 是"这一句本身把情绪推向哪"，跨轮的不对称转移在 Session 里算；
 * 这里只给出方向，不替状态机做决定。
 */
public record Judgment(JudgeType type, List<String> basis, int emotionDelta, double confidence, String ruleId) {

    public Judgment {
        basis = basis == null ? List.of() : List.copyOf(basis);
    }

    public static Judgment of(JudgeType type, int delta, double confidence, String ruleId, String... basis) {
        return new Judgment(type, List.of(basis), delta, confidence, ruleId);
    }

    public boolean escalates() {
        return type.escalates();
    }

    public boolean effective() {
        return type.effective();
    }

    public String explain() {
        return type.label() + "[" + ruleId + "]：" + String.join("、", basis);
    }
}
