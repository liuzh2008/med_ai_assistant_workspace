package com.medcomm.session;

import com.medcomm.support.JudgeType;
import java.util.ArrayList;
import java.util.LinkedHashSet;
import java.util.List;
import java.util.Optional;
import java.util.Set;

/**
 * 事件流：整场对话的可审计记录（实现方案 M9 的输入）。
 *
 * <p>为什么要独立于九字段状态：状态是"现在是什么样"，事件流是"怎么变成这样的"。
 * 报告、回放、门槛都必须读事件流——只有状态的话，"第几句踩了禁语"这类结论就永远算不出来。
 */
public final class Transcript {

    private final List<Entry> entries;

    private Transcript(List<Entry> entries) {
        this.entries = List.copyOf(entries);
    }

    public static Transcript empty() {
        return new Transcript(List.of());
    }

    public Transcript append(Entry entry) {
        if (entry == null) {
            return this;
        }
        List<Entry> next = new ArrayList<>(entries);
        next.add(entry);
        return new Transcript(next);
    }

    public List<Entry> entries() {
        return entries;
    }

    public int size() {
        return entries.size();
    }

    public List<Entry> doctorTurns() {
        return entries.stream().filter(Entry::isDoctor).toList();
    }

    public List<Entry> patientTurns() {
        return entries.stream().filter(entry -> !entry.isDoctor()).toList();
    }

    public Optional<Entry> last() {
        return entries.isEmpty() ? Optional.empty() : Optional.of(entries.get(entries.size() - 1));
    }

    public Optional<String> lastPatientText() {
        List<Entry> patient = patientTurns();
        return patient.isEmpty() ? Optional.empty() : Optional.of(patient.get(patient.size() - 1).text());
    }

    /** 全部命中的禁语规则 id（去重保序）。 */
    public Set<String> bannedRuleIds() {
        Set<String> ids = new LinkedHashSet<>();
        entries.forEach(entry -> ids.addAll(entry.bannedRuleIds()));
        return ids;
    }

    /** 全部理解标记（去重保序）。 */
    public Set<String> markers() {
        Set<String> labels = new LinkedHashSet<>();
        entries.forEach(entry -> labels.addAll(entry.markers()));
        return labels;
    }

    public List<String> warnings() {
        return entries.stream().flatMap(entry -> entry.warnings().stream()).toList();
    }

    public boolean isEmpty() {
        return entries.isEmpty();
    }

    /**
     * 一条轮次。judgment 为空表示家属台词；markers 用标签而不是枚举，避免 session 反向依赖 marker 包。
     */
    public record Entry(
            int seq,
            Speaker speaker,
            String text,
            JudgeType judgment,
            List<String> bannedRuleIds,
            List<String> checklistItemIds,
            int emotionAfter,
            List<String> markers,
            List<String> warnings) {

        public Entry {
            bannedRuleIds = bannedRuleIds == null ? List.of() : List.copyOf(bannedRuleIds);
            checklistItemIds = checklistItemIds == null ? List.of() : List.copyOf(checklistItemIds);
            markers = markers == null ? List.of() : List.copyOf(markers);
            warnings = warnings == null ? List.of() : List.copyOf(warnings);
        }

        public static Entry doctor(int seq, String text, JudgeType judgment, List<String> checklistItemIds,
                                   int emotionAfter) {
            return new Entry(seq, Speaker.DOCTOR, text, judgment, List.of(), checklistItemIds, emotionAfter,
                    List.of(), List.of());
        }

        public static Entry patient(int seq, String text, List<String> markers, int emotionAfter) {
            return new Entry(seq, Speaker.PATIENT, text, null, List.of(), List.of(), emotionAfter, markers,
                    List.of());
        }

        public Entry withBanned(List<String> ruleIds) {
            return new Entry(seq, speaker, text, judgment, ruleIds, checklistItemIds, emotionAfter, markers, warnings);
        }

        public Entry withWarnings(List<String> newWarnings) {
            return new Entry(seq, speaker, text, judgment, bannedRuleIds, checklistItemIds, emotionAfter, markers,
                    newWarnings);
        }

        public boolean isDoctor() {
            return speaker == Speaker.DOCTOR;
        }
    }
}
