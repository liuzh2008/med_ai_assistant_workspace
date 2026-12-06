package com.medcomm.adapter.asr;

import static org.assertj.core.api.Assertions.assertThat;

import com.medcomm.speech.AsrResult;
import com.medcomm.speech.SpeechAnalyzer;
import com.medcomm.speech.SpeechMetrics;
import java.nio.file.Files;
import java.nio.file.Path;
import java.time.Duration;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.condition.EnabledIfSystemProperty;

/**
 * 真实 ASR 联调（默认跳过）。
 *
 * <p>运行（在 impl/ 目录）：
 * <pre>
 * set DASHSCOPE_ASR_KEY=&lt;本机已有语音 key&gt;
 * set DASHSCOPE_ASR_WS=&lt;key 所属业务空间&gt;
 * mvn -pl adapter/asr test -Dtest=LiveAsrTest -Dmedcomm.live=true -Dmedcomm.asr.wav=temp/asr-sample.wav
 * </pre>
 *
 * <p>三个必须同时满足的协议细节见 {@link DashScopeRealtimeAsrClient} 的类注释；
 * 这个测试同时也是"四指标"链路的真机验证：识别结果 → SpeechAnalyzer → 说了没有/多久/卡壳/句长。
 */
@EnabledIfSystemProperty(named = "medcomm.live", matches = "true")
class LiveAsrTest {

    @Test
    @DisplayName("live_真实DashScope实时识别_并算出四指标")
    void realRecognition() throws Exception {
        String key = System.getenv("DASHSCOPE_ASR_KEY");
        String workspace = System.getenv("DASHSCOPE_ASR_WS");
        String wavPath = System.getProperty("medcomm.asr.wav", "temp/asr-sample.wav");
        assertThat(key).as("需要环境变量 DASHSCOPE_ASR_KEY").isNotBlank();

        byte[] wav = Files.readAllBytes(Path.of(wavPath));
        byte[] pcm = WavSupport.pcm16le(wav);

        DashScopeRealtimeAsrClient client = new DashScopeRealtimeAsrClient(DashScopeRealtimeAsrClient.Config.of(
                key, workspace, System.getenv().getOrDefault("DASHSCOPE_ASR_MODEL", "fun-asr-realtime-2026-02-28")));

        long started = System.nanoTime();
        AsrResult result = client.recognize(pcm, 16000);
        long elapsedMs = (System.nanoTime() - started) / 1_000_000;

        SpeechMetrics metrics = new SpeechAnalyzer().analyze(result);

        System.out.printf("[live-asr] pcm=%d bytes latency=%dms sentences=%d text=%s%n",
                pcm.length, elapsedMs, result.sentences().size(), result.text());
        System.out.printf("[live-asr] metrics: spoken=%s duration=%dms stalls=%d avgChars=%.1f (%s)%n",
                metrics.spoken(), metrics.durationMs(), metrics.stallCount(),
                metrics.averageSentenceChars(), metrics.note());

        assertThat(result.text()).isNotBlank();
        assertThat(metrics.hasSpeech()).isTrue();
        assertThat(metrics.durationMs()).isGreaterThan(0);
        assertThat(result.text()).contains("手术");
        assertThat(Duration.ofMillis(metrics.durationMs()).toSeconds()).isBetween(1L, 120L);
    }
}
