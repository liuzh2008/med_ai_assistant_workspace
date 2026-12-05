package com.medcomm.assessor;

import com.medcomm.content.Checklist;
import com.medcomm.content.ChecklistItem;
import com.medcomm.session.SessionState;
import com.medcomm.session.Transcript;
import com.medcomm.support.JudgeType;
import com.medcomm.support.TextUtil;

import java.util.ArrayList;
import java.util.LinkedHashSet;
import java.util.List;
import java.util.Set;

/**
 * 评分与报告（实现方案 M9）。纯函数：事件流 + 状态 → 报告，不存储、不调模型。
 *
 * <p>三栏对比的"更好"用五条可计算判据（更短/更口语/更具体/更贴合/覆盖更多）；
 * 不可量化的（人情味、个人风格）不评分，只给教师"标记更好"的入口。
 */
public final class Assessor {

    private static final List<String> FORMAL_CONNECTORS = List.of(
            "此外", "因此", "综上", "关于", "以及", "并且", "然而", "鉴于", "由于", "另一方面");
    private static final List<String> ORAL_MARKERS = List.of(
            "那个", "就是说", "您看", "咱们", "其实", "我这么跟您说", "啊", "呢", "吧", "嘛");
    private static final List<String> SELF_CORRECTION = List.of(
            "不对", "我说错了", "我不是这个意思", "重说", "换个说法", "说回来");
    private static final List<String> CONCRETE_WORDS = List.of(
            "今天", "明天", "后天", "上午", "下午", "点前", "分钟", "小时", "天内", "工作日",
            "我查", "我核实", "我调", "我联系", "我找", "我去问");

    public AssessorReport report(Transcript transcript, SessionState state, Checklist checklist) {
        Transcript turns = transcript == null ? Transcript.empty() : transcript;
        SessionState current = state == null ? SessionState.empty(com.medcomm.support.Stage.GIVE_FACTS) : state;
        List<String> notes = new ArrayList<>();

        List<AssessorReport.BannedFinding> banned = new ArrayList<>();
        for (Transcript.Entry entry : turns.entries()) {
            for (String ruleId : entry.bannedRuleIds()) {
                banned.add(new AssessorReport.BannedFinding(entry.seq(), ruleId, entry.text(), entry.judgment()));
            }
        }

        AssessorReport.Coverage coverage = coverage(current, checklist);
        List<AssessorReport.TrajectoryPoint> trajectory = new ArrayList<>();
        for (Transcript.Entry entry : turns.entries()) {
            String label = entry.judgment() == null ? "家属" : entry.judgment().label();
            trajectory.add(new AssessorReport.TrajectoryPoint(entry.seq(), entry.emotionAfter(), label));
        }

        AssessorReport.HardnessScore hardness = averageHardness(turns);

        notes.add(banned.isEmpty() ? "禁令线：零命中" : "禁令线：命中 " + banned.size() + " 处");
        if (checklist != null) {
            notes.add("覆盖线：强调 " + coverage.emphasized().size() + " 项 / 提过 "
                    + coverage.mentioned().size() + " 项 / 漏 " + coverage.missing().size() + " 项");
            List<String> keyMissing = coverage.missing().stream()
                    .filter(id -> id.startsWith("C"))
                    .toList();
            if (!keyMissing.isEmpty()) {
                notes.add("关键项未覆盖：" + String.join("、", keyMissing));
            }
        }
        notes.add(trajectory.isEmpty() ? "轨迹线：无轮次"
                : "轨迹线：情绪 " + trajectory.get(0).emotionAfter() + " → "
                + trajectory.get(trajectory.size() - 1).emotionAfter());

        return new AssessorReport(banned, coverage, trajectory, new ArrayList<>(turns.markers()), hardness,
                AssessorReport.Comparison.empty(), notes);
    }

    /** 生硬度：五项表面特征加权。句长 > 30 字是最显著的一项。 */
    public AssessorReport.HardnessScore hardness(String text) {
        if (TextUtil.isBlank(text)) {
            return new AssessorReport.HardnessScore(0.0, List.of("空文本"));
        }
        String normalized = TextUtil.normalize(text);
        List<String> reasons = new ArrayList<>();
        double score = 0.0;

        if (normalized.length() > 30) {
            score += 0.30;
            reasons.add("句长 " + normalized.length() + " 字（口语基准 15–20 字）");
        }
        String connector = TextUtil.firstMatch(text, FORMAL_CONNECTORS).orElse(null);
        if (connector != null) {
            score += 0.20;
            reasons.add("含书面连接词：" + connector);
        }
        if (TextUtil.firstMatch(text, ORAL_MARKERS).isEmpty()) {
            score += 0.25;
            reasons.add("零口语标记");
        }
        if (looksLikeWrittenSentence(text)) {
            score += 0.15;
            reasons.add("句句完整，没有口语碎句");
        }
        if (TextUtil.firstMatch(text, SELF_CORRECTION).isEmpty()) {
            score += 0.10;
            reasons.add("从不改口");
        }
        return new AssessorReport.HardnessScore(round(score), reasons);
    }

    /**
     * 三栏对比。missing/extra 按清单项算；better 用五条判据，**可以为空**。
     */
    public AssessorReport.Comparison compare(String mine, List<String> suggested, Checklist checklist,
                                             String lastPatientUtterance) {
        List<String> suggestions = suggested == null ? List.of() : suggested;
        List<String> better = new ArrayList<>();
        if (checklist == null) {
            return AssessorReport.Comparison.empty();
        }

        Set<String> mineItems = itemsHit(mine, checklist);
        Set<String> suggestedItems = new LinkedHashSet<>();
        for (String suggestion : suggestions) {
            suggestedItems.addAll(itemsHit(suggestion, checklist));
        }

        List<String> missing = new ArrayList<>();
        for (String id : checklist.itemIds()) {
            if (suggestedItems.contains(id) && !mineItems.contains(id)) {
                missing.add(label(checklist, id));
            }
        }
        List<String> extra = new ArrayList<>();
        for (String id : checklist.itemIds()) {
            if (mineItems.contains(id) && !suggestedItems.contains(id)) {
                extra.add(label(checklist, id));
            }
        }

        int mineLength = TextUtil.normalize(mine).length();
        int shortestSuggestion = suggestions.stream()
                .mapToInt(text -> TextUtil.normalize(text).length())
                .filter(length -> length > 0)
                .min().orElse(0);
        if (shortestSuggestion > 0 && mineLength > 0 && mineLength < shortestSuggestion) {
            better.add("更短（" + mineLength + " 字 vs " + shortestSuggestion + " 字）");
        }

        double mineHardness = hardness(mine).score();
        double bestHardness = suggestions.stream().mapToDouble(text -> hardness(text).score()).min().orElse(1.0);
        if (mineLength > 0 && mineHardness + 0.15 < bestHardness) {
            better.add("更口语（生硬度 " + mineHardness + " vs " + round(bestHardness) + "）");
        }

        boolean mineConcrete = TextUtil.containsAny(mine, CONCRETE_WORDS);
        boolean suggestionConcrete = suggestions.stream().anyMatch(text -> TextUtil.containsAny(text, CONCRETE_WORDS));
        if (mineConcrete && !suggestionConcrete) {
            better.add("更具体（给了时间点或具体动作）");
        }

        if (!TextUtil.isBlank(lastPatientUtterance) && sharesFragment(mine, lastPatientUtterance, 4)) {
            better.add("更贴合（引用了家属刚才的话）");
        }

        int maxSuggestionItems = 0;
        for (String suggestion : suggestions) {
            maxSuggestionItems = Math.max(maxSuggestionItems, itemsHit(suggestion, checklist).size());
        }
        if (mineItems.size() > maxSuggestionItems) {
            better.add("覆盖更多（" + mineItems.size() + " 项 vs " + maxSuggestionItems + " 项）");
        }

        return new AssessorReport.Comparison(missing, extra, better);
    }

    private AssessorReport.Coverage coverage(SessionState state, Checklist checklist) {
        if (checklist == null) {
            return new AssessorReport.Coverage(List.of(), List.of(), List.of());
        }
        List<String> mentioned = new ArrayList<>();
        List<String> emphasized = new ArrayList<>();
        List<String> missing = new ArrayList<>();
        Set<String> stateMentioned = state.mentionedItems();
        for (String id : checklist.itemIds()) {
            if (!stateMentioned.contains(id)) {
                missing.add(id);
            } else {
                mentioned.add(id);
                if (state.emphasized().contains(id)) {
                    emphasized.add(id);
                }
            }
        }
        return new AssessorReport.Coverage(mentioned, emphasized, missing);
    }

    private AssessorReport.HardnessScore averageHardness(Transcript transcript) {
        List<Transcript.Entry> doctorTurns = transcript.doctorTurns();
        if (doctorTurns.isEmpty()) {
            return new AssessorReport.HardnessScore(0.0, List.of("无医生发言"));
        }
        double sum = 0.0;
        Set<String> reasons = new LinkedHashSet<>();
        for (Transcript.Entry entry : doctorTurns) {
            AssessorReport.HardnessScore score = hardness(entry.text());
            sum += score.score();
            reasons.addAll(score.reasons());
        }
        List<String> limited = reasons.stream().limit(6).toList();
        return new AssessorReport.HardnessScore(round(sum / doctorTurns.size()), limited);
    }

    private static boolean looksLikeWrittenSentence(String text) {
        String trimmed = text.strip();
        if (trimmed.isEmpty()) {
            return false;
        }
        boolean endsWithStop = "。！？!?".indexOf(trimmed.charAt(trimmed.length() - 1)) >= 0;
        return endsWithStop && !trimmed.contains("，") && !trimmed.contains(",");
    }

    private static boolean sharesFragment(String text, String source, int minLength) {
        if (text == null || source == null || text.length() < minLength) {
            return false;
        }
        for (int i = 0; i + minLength <= text.length(); i++) {
            if (source.contains(text.substring(i, i + minLength))) {
                return true;
            }
        }
        return false;
    }

    private static Set<String> itemsHit(String text, Checklist checklist) {
        Set<String> hit = new LinkedHashSet<>();
        if (TextUtil.isBlank(text)) {
            return hit;
        }
        for (ChecklistItem item : checklist.items()) {
            if (item.matches(text)) {
                hit.add(item.id());
            }
        }
        return hit;
    }

    private static String label(Checklist checklist, String itemId) {
        return checklist.item(itemId).map(item -> item.id() + " " + item.name()).orElse(itemId);
    }

    private static double round(double value) {
        return Math.round(value * 100.0) / 100.0;
    }

    /** 判定为定性的轮次——报告与门槛都会用到。 */
    public static boolean isCharacterizing(Transcript.Entry entry) {
        return entry.judgment() == JudgeType.CHARACTERIZING;
    }
}
