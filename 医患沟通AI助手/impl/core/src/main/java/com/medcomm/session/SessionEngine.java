package com.medcomm.session;

import com.medcomm.support.JudgeType;
import com.medcomm.support.TextUtil;
import java.util.ArrayList;
import java.util.LinkedHashMap;
import java.util.LinkedHashSet;
import java.util.List;
import java.util.Map;
import java.util.Set;

/**
 * 状态转移纯函数（T10 / T11）。输入旧状态与事件，输出新状态，不碰任何外部资源。
 *
 * <p>三条不对称规则写死在这里，因为它们是这个产品的价值主张：
 * <ul>
 *   <li>升级易：一次禁语或一次敷衍就升一级；</li>
 *   <li>缓和难：连续两次有效回应才降一级；</li>
 *   <li>沉默也是输入：没有文本也要走转移。</li>
 * </ul>
 */
public final class SessionEngine {

    public static final String HINT_ASK_WHAT_BLOCKS = "先问清他卡在哪";

    public TransitionResult apply(SessionState state, SessionEvent... events) {
        // 用 Arrays.asList 而不是 List.of：事件数组里允许出现 null（调用方漏填时不至于整场崩）
        return apply(state, events == null ? List.of() : java.util.Arrays.asList(events));
    }

    public TransitionResult apply(SessionState state, List<SessionEvent> events) {
        SessionState current = state == null ? SessionState.empty(com.medcomm.support.Stage.GIVE_FACTS) : state;
        List<String> notes = new ArrayList<>();
        if (events != null) {
            for (SessionEvent event : events) {
                if (event == null) {
                    continue;
                }
                current = step(current, event, notes);
            }
        }
        return new TransitionResult(current, notes);
    }

    private SessionState step(SessionState state, SessionEvent event, List<String> notes) {
        return switch (event) {
            case SessionEvent.DoctorTurn turn -> doctorTurn(state, turn, notes);
            case SessionEvent.PatientQuestion question -> patientQuestion(state, question, notes);
            case SessionEvent.PatientUtterance utterance -> withTurns(state, append(state.recentTurns(),
                    Turn.patient(utterance.text())));
            case SessionEvent.QuestionAnswered answered -> withUnanswered(state, remove(state.unanswered(),
                    answered.question()));
            case SessionEvent.ClaimShift claim -> withClaims(state, appendOnce(state.claims(), claim.claim()));
            case SessionEvent.StageShift stage -> new SessionState(state.claims(), state.emotion(),
                    new LinkedHashMap<>(state.checklist()), new LinkedHashSet<>(state.emphasized()),
                    new ArrayList<>(state.promised()), new ArrayList<>(state.unanswered()),
                    new LinkedHashMap<>(state.askedTimes()), new ArrayList<>(state.recentTurns()),
                    stage.stage());
            case SessionEvent.EmotionAdjusted adjusted -> withEmotion(state, state.emotion().shift(adjusted.delta()));
        };
    }

    private SessionState doctorTurn(SessionState state, SessionEvent.DoctorTurn event, List<String> notes) {
        JudgeType judgment = event.judgment() == null ? JudgeType.EVASIVE : event.judgment();
        boolean effective = judgment.effective();
        List<Turn> turns = append(state.recentTurns(), Turn.doctor(event.text(), judgment, effective));

        Emotion emotion = state.emotion();
        if (judgment.escalates()) {
            emotion = emotion.shift(1);
        } else if (effective) {
            // 家属轮次不打断连续性：真实对话里医生说完家属接一句是常态
            int streak = trailingEffective(turns);
            if (streak > 0 && streak % 2 == 0) {
                emotion = emotion.shift(-1);
                notes.add("连续 2 次有效回应：情绪降一级（缓和需两次，升级只需一次）");
            }
        }

        Map<String, ChecklistStatus> checklist = new LinkedHashMap<>(state.checklist());
        Set<String> emphasized = new LinkedHashSet<>(state.emphasized());
        for (SessionEvent.ChecklistHit hit : event.hits()) {
            if (hit == null || TextUtil.isBlank(hit.itemId())) {
                continue;
            }
            ChecklistStatus previous = checklist.getOrDefault(hit.itemId(), ChecklistStatus.MISSING);
            ChecklistStatus next;
            if (hit.emphasis()) {
                next = ChecklistStatus.EMPHASIZED;
            } else if (previous == ChecklistStatus.MISSING) {
                next = ChecklistStatus.MENTIONED;
            } else {
                next = previous;
            }
            checklist.put(hit.itemId(), next);
            if (next == ChecklistStatus.EMPHASIZED) {
                emphasized.add(hit.itemId());
            } else {
                emphasized.remove(hit.itemId());
            }
        }

        List<String> promised = state.promised();
        if (!TextUtil.isBlank(event.promise())) {
            promised = appendOnce(promised, event.promise());
        }

        return new SessionState(state.claims(), emotion, checklist, emphasized, promised, state.unanswered(),
                state.askedTimes(), turns, state.stage());
    }

    private SessionState patientQuestion(SessionState state, SessionEvent.PatientQuestion event, List<String> notes) {
        String question = event.question() == null ? "" : event.question();
        int times = state.askedTimesOf(question) + 1;
        Map<String, Integer> asked = new LinkedHashMap<>(state.askedTimes());
        asked.put(question, times);

        List<String> unanswered = state.unanswered().contains(question)
                ? state.unanswered()
                : append(state.unanswered(), question);

        List<Turn> turns = append(state.recentTurns(), Turn.patient(question));

        if (times == 1) {
            notes.add("家属第 1 次问：没听清，重讲一遍");
        } else if (times == 2) {
            notes.add("家属第 2 次问：没听懂，换个说法讲，不要重复");
        } else {
            notes.add("家属第 " + times + " 次问：不要再解释，" + HINT_ASK_WHAT_BLOCKS);
        }

        return new SessionState(state.claims(), state.emotion(), new LinkedHashMap<>(state.checklist()),
                new LinkedHashSet<>(state.emphasized()), new ArrayList<>(state.promised()), unanswered, asked, turns,
                state.stage());
    }

    private static int trailingEffective(List<Turn> turns) {
        int streak = 0;
        for (int i = turns.size() - 1; i >= 0; i--) {
            Turn turn = turns.get(i);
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

    private static List<Turn> append(List<Turn> turns, Turn turn) {
        List<Turn> next = new ArrayList<>(turns);
        next.add(turn);
        while (next.size() > SessionState.MAX_RECENT_TURNS) {
            next.remove(0);
        }
        return List.copyOf(next);
    }

    private static List<String> append(List<String> values, String value) {
        List<String> next = new ArrayList<>(values);
        next.add(value);
        return List.copyOf(next);
    }

    private static List<String> appendOnce(List<String> values, String value) {
        if (values.contains(value)) {
            return values;
        }
        return append(values, value);
    }

    private static List<String> remove(List<String> values, String value) {
        List<String> next = new ArrayList<>(values);
        next.removeIf(v -> v.equals(value));
        return List.copyOf(next);
    }

    private static SessionState withTurns(SessionState state, List<Turn> turns) {
        return new SessionState(state.claims(), state.emotion(), new LinkedHashMap<>(state.checklist()),
                new LinkedHashSet<>(state.emphasized()), new ArrayList<>(state.promised()),
                new ArrayList<>(state.unanswered()), new LinkedHashMap<>(state.askedTimes()), turns, state.stage());
    }

    private static SessionState withUnanswered(SessionState state, List<String> unanswered) {
        return new SessionState(state.claims(), state.emotion(), new LinkedHashMap<>(state.checklist()),
                new LinkedHashSet<>(state.emphasized()), new ArrayList<>(state.promised()), unanswered,
                new LinkedHashMap<>(state.askedTimes()), new ArrayList<>(state.recentTurns()), state.stage());
    }

    private static SessionState withClaims(SessionState state, List<String> claims) {
        return new SessionState(claims, state.emotion(), new LinkedHashMap<>(state.checklist()),
                new LinkedHashSet<>(state.emphasized()), new ArrayList<>(state.promised()),
                new ArrayList<>(state.unanswered()), new LinkedHashMap<>(state.askedTimes()),
                new ArrayList<>(state.recentTurns()), state.stage());
    }

    private static SessionState withEmotion(SessionState state, Emotion emotion) {
        return new SessionState(state.claims(), emotion, new LinkedHashMap<>(state.checklist()),
                new LinkedHashSet<>(state.emphasized()), new ArrayList<>(state.promised()),
                new ArrayList<>(state.unanswered()), new LinkedHashMap<>(state.askedTimes()),
                new ArrayList<>(state.recentTurns()), state.stage());
    }
}
