package com.medcomm.speech;

import java.util.List;

/**
 * 录音四指标（设计方案 §11.1）：说了没有 / 说了多久 / 卡壳几次 / 句长。
 *
 * <p>这四项全部来自时间戳与文本长度，不需要准确转写——"把听懂内容的需求降到最低，
 * 是这个产品能规模化的前提"。
 */
public record SpeechMetrics(
        boolean spoken,
        long durationMs,
        int stallCount,
        int sentenceCount,
        double averageSentenceChars,
        List<Stall> stalls,
        List<String> sentences,
        String note) {

    public SpeechMetrics {
        stalls = stalls == null ? List.of() : List.copyOf(stalls);
        sentences = sentences == null ? List.of() : List.copyOf(sentences);
        note = note == null ? "" : note;
    }

    public static SpeechMetrics silence() {
        return new SpeechMetrics(false, 0, 0, 0, 0.0, List.of(), List.of(), "未检测到语音");
    }

    public boolean hasSpeech() {
        return spoken && !sentences.isEmpty();
    }

    /** 停顿超过阈值的位置：复盘时点开就能听见"卡在哪"。 */
    public record Stall(long atMs, long gapMs) {
    }
}
