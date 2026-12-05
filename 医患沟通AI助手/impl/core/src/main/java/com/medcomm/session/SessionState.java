package com.medcomm.session;

import com.fasterxml.jackson.annotation.JsonIgnoreProperties;
import com.medcomm.support.Stage;
import java.util.Collections;
import java.util.LinkedHashMap;
import java.util.LinkedHashSet;
import java.util.List;
import java.util.Map;
import java.util.Set;

/**
 * 会话状态：九字段，一个不多（设计方案 §9.11 / 实现方案 §4.1）。
 *
 * <p>九个字段：诉求、情绪值与走势、清单（提过/强调过）、已强调、已承诺、未回应质疑、
 * 提问次数、最近 6 轮、当前舞台。
 *
 * <p>为什么不加字段：状态膨胀的代价不是内存，是"读不全"。九字段是能一眼看完、能整份塞进
 * 快照、能在报告里逐项重新计算的上限。需要新信息时先问：能不能用这九个表达？
 */
@JsonIgnoreProperties(ignoreUnknown = true)
public record SessionState(
        List<String> claims,
        Emotion emotion,
        Map<String, ChecklistStatus> checklist,
        Set<String> emphasized,
        List<String> promised,
        List<String> unanswered,
        Map<String, Integer> askedTimes,
        List<Turn> recentTurns,
        Stage stage) {

    public static final int MAX_RECENT_TURNS = 6;

    public SessionState {
        claims = claims == null ? List.of() : List.copyOf(claims);
        emotion = emotion == null ? Emotion.neutral() : emotion;
        // 用 LinkedHashMap 保序：报告与 diff 的输出顺序必须是稳定的，否则每次跑都不一样
        checklist = checklist == null ? Map.of() : Collections.unmodifiableMap(new LinkedHashMap<>(checklist));
        emphasized = emphasized == null ? Set.of() : Collections.unmodifiableSet(new LinkedHashSet<>(emphasized));
        promised = promised == null ? List.of() : List.copyOf(promised);
        unanswered = unanswered == null ? List.of() : List.copyOf(unanswered);
        askedTimes = askedTimes == null ? Map.of() : Collections.unmodifiableMap(new LinkedHashMap<>(askedTimes));
        recentTurns = recentTurns == null ? List.of() : List.copyOf(recentTurns);
        stage = stage == null ? Stage.GIVE_FACTS : stage;
    }

    public static SessionState empty(Stage stage) {
        return new SessionState(List.of(), Emotion.neutral(), Map.of(), Set.of(), List.of(), List.of(),
                Map.of(), List.of(), stage);
    }

    public ChecklistStatus statusOf(String itemId) {
        return checklist.getOrDefault(itemId, ChecklistStatus.MISSING);
    }

    public int askedTimesOf(String question) {
        return askedTimes.getOrDefault(question, 0);
    }

    public boolean hasUnanswered(String question) {
        return unanswered.contains(question);
    }

    /** 已讲过的清单项（提过 + 强调过）。 */
    public Set<String> mentionedItems() {
        Set<String> mentioned = new LinkedHashSet<>();
        checklist.forEach((id, status) -> {
            if (status != ChecklistStatus.MISSING) {
                mentioned.add(id);
            }
        });
        return mentioned;
    }

    /** 最近 6 轮里，末尾连续"有效回应"的医生轮次数量（家属轮次不打断连续性）。 */
    public int trailingEffectiveStreak() {
        int streak = 0;
        for (int i = recentTurns.size() - 1; i >= 0; i--) {
            Turn turn = recentTurns.get(i);
            if (!turn.isDoctor()) {
                continue;
            }
            if (turn.effective()) {
                streak++;
            } else {
                break;
            }
        }
        return streak;
    }
}
