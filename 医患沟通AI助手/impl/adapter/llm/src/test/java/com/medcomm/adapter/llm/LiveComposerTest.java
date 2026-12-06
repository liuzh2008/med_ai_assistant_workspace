package com.medcomm.adapter.llm;

import static org.assertj.core.api.Assertions.assertThat;

import com.medcomm.composer.ComposeRequest;
import com.medcomm.composer.ComposeResult;
import com.medcomm.composer.Composer;
import com.medcomm.composer.Suggestion;
import com.medcomm.content.ContentLoader;
import com.medcomm.content.ContentRepository;
import com.medcomm.guard.Guard;
import com.medcomm.persona.PersonaTrimmer;
import com.medcomm.persona.TrimmedPersona;
import com.medcomm.session.Emotion;
import com.medcomm.session.SessionState;
import com.medcomm.support.HintLevel;
import com.medcomm.support.Mode;
import com.medcomm.support.Stage;
import java.nio.file.Path;
import java.time.Duration;
import java.util.List;
import java.util.Map;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.condition.EnabledIfSystemProperty;

/**
 * 真实 LLM 端到端组装（默认跳过）。
 *
 * <p>跑的是完整四道工序：素材注入 → 真实 DeepSeek 补全 → 指回素材 id → Guard 校验。
 * 断言只到"链路跑通且建议可指回素材"，语言质量不在这里评判（那是盲测的事）。
 *
 * <p>运行（在 impl/ 目录）：
 * <pre>
 * set DEEPSEEK_API_KEY=&lt;本机已有 key&gt;
 * mvn -pl adapter/llm test -Dtest=LiveComposerTest -Dmedcomm.live=true
 * </pre>
 */
@EnabledIfSystemProperty(named = "medcomm.live", matches = "true")
class LiveComposerTest {

    @Test
    @DisplayName("live_真实模型组装建议_指回素材")
    void composeWithRealModel() {
        String key = System.getenv("DEEPSEEK_API_KEY");
        assertThat(key).as("需要环境变量 DEEPSEEK_API_KEY").isNotBlank();
        String baseUrl = envOr("DEEPSEEK_BASE_URL", "https://api.deepseek.com/v1");
        String model = envOr("DEEPSEEK_MODEL", "deepseek-flash");

        ContentRepository content = new ContentLoader().load(Path.of("..", "..", "content"));
        Guard guard = new Guard(content.banned(), content.facts());
        OpenAiCompatibleClient llm = new OpenAiCompatibleClient(
                new OpenAiCompatibleClient.Config(baseUrl, key, model, Duration.ofSeconds(60), 0.2));
        Composer composer = new Composer(content, llm, guard);

        TrimmedPersona persona = PersonaTrimmer.from(content.personas())
                .trim(content.persona("P-02").orElseThrow(), Stage.ACKNOWLEDGE_EMOTION);
        SessionState state = new SessionState(List.of("态度"), Emotion.of(4), Map.of(), java.util.Set.of(),
                List.of(), List.of(), Map.of(), List.of(), Stage.ACKNOWLEDGE_EMOTION);

        long started = System.nanoTime();
        ComposeResult result = composer.compose(new ComposeRequest(Mode.WARM, Stage.ACKNOWLEDGE_EMOTION, "态度",
                persona, state, HintLevel.NOVICE, 3));
        long elapsedMs = (System.nanoTime() - started) / 1_000_000;

        System.out.printf("[live-composer] model=%s latency=%dms materials=%d accepted=%d rejected=%d downgrade=%s%n",
                model, elapsedMs, result.slots().materialIds().size(), result.suggestions().size(),
                result.rejected().size(), result.downgradeKind());
        for (Suggestion suggestion : result.suggestions()) {
            System.out.printf("  - [%s/%s] %s%n", suggestion.source().type(), suggestion.source().id(),
                    suggestion.text());
        }
        for (String rejected : result.rejected()) {
            System.out.printf("  x %s%n", rejected);
        }

        assertThat(result.slots().materialIds()).isNotEmpty();
        assertThat(result.suggestions()).allSatisfy(suggestion -> {
            assertThat(result.slots().hasMaterial(suggestion.source().id())).isTrue();
            assertThat(suggestion.guard().passed()).isTrue();
        });
    }

    private static String envOr(String name, String fallback) {
        String value = System.getenv(name);
        return value == null || value.isBlank() ? fallback : value;
    }
}
