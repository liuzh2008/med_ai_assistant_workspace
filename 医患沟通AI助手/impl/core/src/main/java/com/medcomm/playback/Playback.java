package com.medcomm.playback;

import com.medcomm.content.Checklist;
import com.medcomm.content.ChecklistItem;
import com.medcomm.ledger.Ledger;
import com.medcomm.session.Speaker;
import com.medcomm.session.Transcript;
import com.medcomm.support.TextUtil;

import java.util.ArrayList;
import java.util.List;
import java.util.Optional;

/**
 * 回放（实现方案 M13）：按句跳转、三字段跨单元对照、单轮对比串成轨迹。
 *
 * <p>回放不做评分：它的价值是让医生第一次听见自己跟家属说话的声音，以及看见
 * "U1 说的这 6 个字，是 U3 家属那句指控的来源"。
 */
public final class Playback {

    private static final String[] SENTENCE_ENDINGS = {"。", "！", "？", "；", "!", "?", ";"};

    /** 按句切分并编号；同一轮内的句子共享 seq。 */
    public List<Segment> segments(Transcript transcript) {
        Transcript turns = transcript == null ? Transcript.empty() : transcript;
        List<Segment> segments = new ArrayList<>();
        for (Transcript.Entry entry : turns.entries()) {
            List<String> sentences = split(entry.text());
            for (int i = 0; i < sentences.size(); i++) {
                segments.add(new Segment(entry.seq(), entry.speaker(), i, sentences.get(i)));
            }
        }
        return List.copyOf(segments);
    }

    /** 按轮次跳转：返回该轮的第一句。 */
    public Optional<Segment> jump(Transcript transcript, int seq) {
        return segments(transcript).stream().filter(segment -> segment.seq() == seq).findFirst();
    }

    /**
     * 三字段跨单元对照：前任单元留下的"把柄"在后续单元怎么被引用。
     */
    public List<CrossUnitDiff> crossUnit(Ledger.Snapshot earlier, Transcript later, Checklist checklist) {
        List<CrossUnitDiff> diffs = new ArrayList<>();
        if (earlier == null || earlier.coldStart()) {
            return diffs;
        }
        Transcript turns = later == null ? Transcript.empty() : later;
        String patientText = turns.patientTurns().stream().map(Transcript.Entry::text).reduce("", String::concat);

        for (String promise : earlier.values("承诺命中")) {
            if (sharesFragment(promise, patientText, 4)) {
                diffs.add(new CrossUnitDiff("承诺命中", promise, quoteAround(patientText, promise),
                        "家属在后续单元引用了这句承诺"));
            }
        }

        if (checklist != null) {
            for (String itemId : earlier.values("清单缺项")) {
                ChecklistItem item = checklist.item(itemId).orElse(null);
                if (item != null && item.matches(patientText)) {
                    diffs.add(new CrossUnitDiff("清单缺项", itemId + " " + item.name(),
                            item.matchedKeyword(patientText).orElse(""),
                            "U1 漏讲的项被家属在后续单元翻出来"));
                }
            }
        }

        if (earlier.values("理解确认").contains("未确认")) {
            String laterQuote = patientText.contains("我们以为") ? "我们以为" : "（未见明确复述）";
            diffs.add(new CrossUnitDiff("理解确认", "未确认", laterQuote,
                    "U1 没做过理解确认，后续单元表现为假懂"));
        }
        return List.copyOf(diffs);
    }

    private static List<String> split(String text) {
        if (TextUtil.isBlank(text)) {
            return List.of();
        }
        List<String> sentences = new ArrayList<>();
        StringBuilder current = new StringBuilder();
        for (int i = 0; i < text.length(); i++) {
            char c = text.charAt(i);
            if (c == '\n' || c == '\r') {
                flush(sentences, current);
                continue;
            }
            current.append(c);
            if (isEnding(c)) {
                flush(sentences, current);
            }
        }
        flush(sentences, current);
        return sentences;
    }

    private static void flush(List<String> sentences, StringBuilder current) {
        String sentence = current.toString().strip();
        if (!sentence.isEmpty()) {
            sentences.add(sentence);
        }
        current.setLength(0);
    }

    private static boolean isEnding(char c) {
        for (String ending : SENTENCE_ENDINGS) {
            if (ending.charAt(0) == c) {
                return true;
            }
        }
        return false;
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

    private static String quoteAround(String patientText, String promise) {
        int index = patientText.indexOf(promise.substring(0, Math.min(4, promise.length())));
        if (index < 0) {
            return patientText;
        }
        int start = Math.max(0, index - 4);
        int end = Math.min(patientText.length(), index + promise.length() + 4);
        return patientText.substring(start, end);
    }

    public record Segment(int seq, Speaker speaker, int sentenceIndex, String text) {
    }

    public record CrossUnitDiff(String field, String earlier, String later, String note) {
    }
}
