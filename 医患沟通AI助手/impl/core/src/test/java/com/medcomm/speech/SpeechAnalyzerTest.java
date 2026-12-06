package com.medcomm.speech;

import static org.assertj.core.api.Assertions.assertThat;

import java.util.List;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;

/** 录音四指标：全部来自时间戳与文本长度，不需要"听懂内容"。 */
class SpeechAnalyzerTest {

    private final SpeechAnalyzer analyzer = new SpeechAnalyzer();

    private static AsrResult.Sentence sentence(int id, long begin, long end, String text, AsrResult.Word... words) {
        return new AsrResult.Sentence(id, begin, end, text, List.of(words));
    }

    @Test
    @DisplayName("speech_四指标_时长句长卡壳")
    void fourMetrics() {
        AsrResult result = new AsrResult("医生说我父亲需要马上做手术。我们想知道有什么风险。",
                List.of(
                        sentence(1, 200, 3000, "医生说我父亲需要马上做手术。",
                                new AsrResult.Word(200, 600, "医生"),
                                new AsrResult.Word(600, 1200, "说"),
                                new AsrResult.Word(3000, 3400, "手术")),
                        sentence(2, 4000, 6500, "我们想知道有什么风险。",
                                new AsrResult.Word(4000, 4400, "我们"),
                                new AsrResult.Word(4400, 5200, "想"),
                                new AsrResult.Word(5200, 5700, "风险"))),
                6500, "fun-asr-realtime-2026-02-28");

        SpeechMetrics metrics = analyzer.analyze(result);

        assertThat(metrics.hasSpeech()).isTrue();
        assertThat(metrics.durationMs()).isEqualTo(6300);
        assertThat(metrics.sentenceCount()).isEqualTo(2);
        assertThat(metrics.averageSentenceChars()).isGreaterThan(5);
        // 第 1 句内 1200→3000 的 1800ms 空白记一次卡壳
        assertThat(metrics.stallCount()).isEqualTo(1);
        assertThat(metrics.stalls().get(0).gapMs()).isEqualTo(1800);
        assertThat(metrics.note()).contains("卡壳 1 次");
    }

    @Test
    @DisplayName("speech_没有语音_给沉默结论")
    void silence() {
        assertThat(analyzer.analyze(null).hasSpeech()).isFalse();
        assertThat(analyzer.analyze(AsrResult.empty("m")).note()).isEqualTo("未检测到语音");
        assertThat(analyzer.analyze(new AsrResult("", List.of(sentence(1, 0, 10, " ")), 10, "m"))
                .hasSpeech()).isFalse();
    }

    @Test
    @DisplayName("speech_增量半句不算一句")
    void ignoresEmptySentences() {
        AsrResult result = new AsrResult("你好",
                List.of(sentence(1, 0, 500, ""), sentence(2, 500, 1200, "你好")), 1200, "m");

        SpeechMetrics metrics = analyzer.analyze(result);

        assertThat(metrics.sentenceCount()).isEqualTo(1);
        assertThat(metrics.sentences()).containsExactly("你好");
    }

    @Test
    @DisplayName("speech_多段合并")
    void merge() {
        SpeechMetrics first = analyzer.analyze(new AsrResult("你好",
                List.of(sentence(1, 0, 1000, "你好", new AsrResult.Word(0, 500, "你好"))), 1000, "m"));
        SpeechMetrics second = analyzer.analyze(new AsrResult("我们想问风险",
                List.of(sentence(1, 0, 2000, "我们想问风险", new AsrResult.Word(0, 500, "我们"))), 2000, "m"));

        SpeechMetrics merged = analyzer.merge(List.of(first, second));

        assertThat(merged.sentenceCount()).isEqualTo(2);
        assertThat(merged.durationMs()).isEqualTo(3000);
        assertThat(merged.note()).contains("合并 2 段");
        assertThat(analyzer.merge(List.of()).hasSpeech()).isFalse();
        assertThat(analyzer.merge(null).hasSpeech()).isFalse();
    }
}
