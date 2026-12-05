package com.medcomm.session;

import com.medcomm.support.JudgeType;
import java.util.ArrayList;
import java.util.HashSet;
import java.util.List;
import java.util.Map;
import java.util.Set;

/**
 * 状态不变量（T11）。它们不是"顺便检查一下"，而是状态机的定义的一部分：
 * 任何一次转移后不成立，就说明转移写错了。
 */
public final class StateInvariants {

    private StateInvariants() {
    }

    public static List<String> check(SessionState state) {
        List<String> violations = new ArrayList<>();
        if (state == null) {
            violations.add("状态为 null");
            return violations;
        }
        // 情绪值域由 Emotion 的构造器强制，这里不再重复检查（重复检查等于写给 air 的代码）
        if (state.recentTurns().size() > SessionState.MAX_RECENT_TURNS) {
            violations.add("最近轮次超过 " + SessionState.MAX_RECENT_TURNS + "：" + state.recentTurns().size());
        }
        for (Turn turn : state.recentTurns()) {
            if (turn.text() == null) {
                violations.add("轮次文本为 null（说话人 " + turn.speaker().label() + "）");
            }
            if (turn.isDoctor() && turn.judgment() == null) {
                violations.add("医生轮次缺少判定类型：" + turn.text());
            }
        }
        // 已强调 ⊆ 已讲，且两处表示必须一致
        for (String id : state.emphasized()) {
            if (state.statusOf(id) != ChecklistStatus.EMPHASIZED) {
                violations.add("已强调但清单未标强调：" + id);
            }
        }
        for (Map.Entry<String, ChecklistStatus> entry : state.checklist().entrySet()) {
            if (entry.getValue() == ChecklistStatus.EMPHASIZED && !state.emphasized().contains(entry.getKey())) {
                violations.add("清单标强调但未进已强调集合：" + entry.getKey());
            }
            if (entry.getValue() == null) {
                violations.add("清单状态为 null：" + entry.getKey());
            }
        }
        for (Map.Entry<String, Integer> entry : state.askedTimes().entrySet()) {
            if (entry.getValue() == null || entry.getValue() < 1) {
                violations.add("提问次数小于 1：" + entry.getKey());
            }
        }
        violations.addAll(noDuplicates("未回应质疑", state.unanswered()));
        violations.addAll(noDuplicates("已承诺", state.promised()));
        violations.addAll(noDuplicates("诉求", state.claims()));
        return List.copyOf(violations);
    }

    public static boolean holds(SessionState state) {
        return check(state).isEmpty();
    }

    public static void requireValid(SessionState state) {
        List<String> violations = check(state);
        if (!violations.isEmpty()) {
            throw new IllegalStateException("状态不变量被破坏：" + String.join("；", violations));
        }
    }

    /** 报告中"零禁语"之类断言用得上：医生轮次里被判定为升级的次数。 */
    public static int escalatingTurns(SessionState state) {
        int count = 0;
        for (Turn turn : state.recentTurns()) {
            JudgeType judgment = turn.judgment();
            if (judgment != null && judgment.escalates()) {
                count++;
            }
        }
        return count;
    }

    private static List<String> noDuplicates(String field, List<String> values) {
        List<String> violations = new ArrayList<>();
        Set<String> seen = new HashSet<>();
        for (String value : values) {
            if (!seen.add(value)) {
                violations.add(field + "存在重复项：" + value);
            }
        }
        return violations;
    }
}
