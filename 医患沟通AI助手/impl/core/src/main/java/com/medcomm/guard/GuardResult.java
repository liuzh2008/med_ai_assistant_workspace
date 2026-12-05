package com.medcomm.guard;

import java.util.List;

/**
 * 校验结论。passed=false 时必须带 ruleId——"被拦下了"但说不出按哪条拦的，等于没拦。
 *
 * <p>warning 是"放行但要说一声"：例如模式三里的第③级道歉，可以放行但标"慎用"。
 */
public record GuardResult(boolean passed, String ruleId, String reason, String warning, List<String> violations) {

    public GuardResult {
        violations = violations == null ? List.of() : List.copyOf(violations);
    }

    public static GuardResult pass() {
        return new GuardResult(true, null, null, null, List.of());
    }

    public static GuardResult passWithWarning(String warning) {
        return new GuardResult(true, null, null, warning, List.of());
    }

    public static GuardResult reject(String ruleId, String reason, List<String> violations) {
        return new GuardResult(false, ruleId, reason, null, violations);
    }

    public static GuardResult reject(String ruleId, String reason) {
        return reject(ruleId, reason, List.of());
    }

    public boolean hasWarning() {
        return warning != null && !warning.isBlank();
    }
}
