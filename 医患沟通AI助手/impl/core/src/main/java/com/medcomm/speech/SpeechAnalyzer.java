package com.medcomm.speech;

import com.medcomm.support.TextUtil;

import java.util.ArrayList;
import java.util.Comparator;
import java.util.List;

/**
 * 从 ASR 结果算四指标（纯函数）。
 *
 * <p>卡壳判据：相邻两个词之间沉默超过 {@value #STALL_GAP_MS} 毫秒。这个阈值是可调参数，
 * 定得太低会把正常换气算成卡壳，定得太高会把"想不起来"漏掉——先给 1.2 秒，等真实语料校准。
 */
public final class SpeechAnalyzer {

    /** 卡壳阈值：词间沉默超过该毫秒数记一次。 */
    public static final long STALL_GAP_MS = 1200;

    public SpeechMetrics analyze(AsrResult result) {
        if (result == null) {
            return SpeechMetrics.silence();
        }
        List<AsrResult.Sentence> finished = result.sentences().stream()
                .filter(sentence -> !TextUtil.isBlank(sentence.text()))
                .sorted(Comparator.comparingInt(AsrResult.Sentence::id))
                .toList();
        if (finished.isEmpty()) {
            return SpeechMetrics.silence();
        }

        List<String> texts = finished.stream().map(sentence -> sentence.text().strip()).toList();
        long begin = finished.stream().mapToLong(AsrResult.Sentence::beginMs).min().orElse(0);
        long end = finished.stream().mapToLong(AsrResult.Sentence::endMs).max().orElse(0);
        long duration = Math.max(0, end - begin);

        List<SpeechMetrics.Stall> stalls = new ArrayList<>();
        for (AsrResult.Sentence sentence : finished) {
            List<AsrResult.Word> words = sentence.words();
            for (int i = 1; i < words.size(); i++) {
                long gap = words.get(i).beginMs() - words.get(i - 1).endMs();
                if (gap > STALL_GAP_MS) {
                    stalls.add(new SpeechMetrics.Stall(words.get(i).beginMs(), gap));
                }
            }
        }

        int totalChars = texts.stream().mapToInt(text -> TextUtil.normalize(text).length()).sum();
        double average = texts.isEmpty() ? 0.0 : (double) totalChars / texts.size();
        // 平均保留一位小数，报告里好读
        average = Math.round(average * 10.0) / 10.0;

        String note = "共 " + texts.size() + " 句，平均 " + average + " 字/句，说话 "
                + String.format("%.1f", duration / 1000.0) + " 秒，卡壳 " + stalls.size() + " 次";
        return new SpeechMetrics(true, duration, stalls.size(), texts.size(), average, stalls, texts, note);
    }

    /** 只看文本时长不够时用：把多个结果拼成一次训练的整体指标。 */
    public SpeechMetrics merge(List<SpeechMetrics> parts) {
        if (parts == null || parts.isEmpty()) {
            return SpeechMetrics.silence();
        }
        long duration = 0;
        int stalls = 0;
        int sentences = 0;
        int chars = 0;
        List<String> texts = new ArrayList<>();
        List<SpeechMetrics.Stall> stallPoints = new ArrayList<>();
        for (SpeechMetrics part : parts) {
            duration += part.durationMs();
            stalls += part.stallCount();
            sentences += part.sentenceCount();
            chars += (int) Math.round(part.averageSentenceChars() * part.sentenceCount());
            texts.addAll(part.sentences());
            stallPoints.addAll(part.stalls());
        }
        double average = sentences == 0 ? 0.0 : Math.round(10.0 * chars / sentences) / 10.0;
        return new SpeechMetrics(sentences > 0, duration, stalls, sentences, average, stallPoints, texts,
                "合并 " + parts.size() + " 段：共 " + sentences + " 句，平均 " + average + " 字/句，卡壳 " + stalls + " 次");
    }
}
