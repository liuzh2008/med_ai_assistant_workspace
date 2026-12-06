package com.medcomm.adapter.llm;

import static org.assertj.core.api.Assertions.assertThat;

import com.medcomm.composer.LlmClient;
import java.time.Duration;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.condition.EnabledIfSystemProperty;

/**
 * 真实 LLM 联调（默认跳过，避免 CI 出网与计费）。
 *
 * <p>运行：
 * <pre>
 * set DEEPSEEK_API_KEY=&lt;本机已有 key&gt;
 * mvn -pl adapter/llm test -Dtest=LiveLlmTest -Dmedcomm.live=true
 * </pre>
 * 只打印模型、耗时与回复摘要；不打印密钥。
 */
@EnabledIfSystemProperty(named = "medcomm.live", matches = "true")
class LiveLlmTest {

    @Test
    @DisplayName("live_真实DeepSeek可用")
    void realCompletion() {
        String key = System.getenv("DEEPSEEK_API_KEY");
        assertThat(key).as("需要环境变量 DEEPSEEK_API_KEY").isNotBlank();
        String baseUrl = envOr("DEEPSEEK_BASE_URL", "https://api.deepseek.com/v1");
        String model = envOr("DEEPSEEK_MODEL", "deepseek-flash");

        OpenAiCompatibleClient client = new OpenAiCompatibleClient(
                new OpenAiCompatibleClient.Config(baseUrl, key, model, Duration.ofSeconds(30), 0.2));

        long started = System.nanoTime();
        LlmClient.Response response = client.complete(new LlmClient.Request(
                "你是联调探针，只回答被要求的内容。", "只回答两个字：可用"));
        long elapsedMs = (System.nanoTime() - started) / 1_000_000;

        System.out.printf("[live-llm] model=%s latency=%dms text=%s%n",
                response.model(), elapsedMs, response.text().strip());
        assertThat(response.text()).isNotBlank();
    }

    private static String envOr(String name, String fallback) {
        String value = System.getenv(name);
        return value == null || value.isBlank() ? fallback : value;
    }
}
