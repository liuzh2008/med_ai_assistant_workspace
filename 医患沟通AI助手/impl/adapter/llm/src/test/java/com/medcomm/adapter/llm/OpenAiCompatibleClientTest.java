package com.medcomm.adapter.llm;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

import com.medcomm.composer.LlmClient;
import com.sun.net.httpserver.HttpServer;
import java.io.IOException;
import java.io.OutputStream;
import java.net.InetSocketAddress;
import java.nio.charset.StandardCharsets;
import java.time.Duration;
import java.util.concurrent.atomic.AtomicReference;
import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;

/**
 * 适配器测试：用 JDK 自带 HttpServer 起一个本地假模型，验证请求形态与响应解析。
 *
 * <p>不打外网、不要 API Key —— 适配层的契约是"请求长什么样、响应怎么翻译"，
 * 这两件事与真实模型无关。
 */
class OpenAiCompatibleClientTest {

    private HttpServer server;
    private final AtomicReference<String> lastBody = new AtomicReference<>();
    private final AtomicReference<String> lastAuth = new AtomicReference<>();
    private volatile int status = 200;
    private volatile String responseBody = """
            {"model":"deepseek-chat","choices":[{"message":{"content":"{\\"suggestions\\":[]}"}}]}
            """;

    @BeforeEach
    void startServer() throws IOException {
        server = HttpServer.create(new InetSocketAddress("127.0.0.1", 0), 0);
        server.createContext("/v1/chat/completions", exchange -> {
            lastAuth.set(exchange.getRequestHeaders().getFirst("Authorization"));
            lastBody.set(new String(exchange.getRequestBody().readAllBytes(), StandardCharsets.UTF_8));
            byte[] bytes = responseBody.getBytes(StandardCharsets.UTF_8);
            exchange.getResponseHeaders().add("Content-Type", "application/json");
            exchange.sendResponseHeaders(status, bytes.length);
            try (OutputStream out = exchange.getResponseBody()) {
                out.write(bytes);
            }
        });
        server.start();
    }

    @AfterEach
    void stopServer() {
        if (server != null) {
            server.stop(0);
        }
    }

    private OpenAiCompatibleClient client() {
        String baseUrl = "http://127.0.0.1:" + server.getAddress().getPort() + "/v1";
        return new OpenAiCompatibleClient(
                new OpenAiCompatibleClient.Config(baseUrl, "test-key", "deepseek-chat", Duration.ofSeconds(5), 0.2));
    }

    @Test
    @DisplayName("adapter_请求形态_含鉴权与消息顺序")
    void requestShape() {
        LlmClient.Response response = client().complete(new LlmClient.Request("系统指令", "用户内容"));

        assertThat(response.model()).isEqualTo("deepseek-chat");
        assertThat(response.text()).contains("suggestions");
        assertThat(lastAuth.get()).isEqualTo("Bearer test-key");
        assertThat(lastBody.get())
                .contains("\"model\":\"deepseek-chat\"")
                .contains("\"role\":\"system\"")
                .contains("\"role\":\"user\"")
                .contains("系统指令")
                .contains("用户内容");
        assertThat(lastBody.get().indexOf("system")).isLessThan(lastBody.get().indexOf("user"));
    }

    @Test
    @DisplayName("adapter_没有system时只发user")
    void withoutSystem() {
        client().complete(new LlmClient.Request(null, "只有用户内容"));

        assertThat(lastBody.get()).doesNotContain("\"system\"");
        assertThat(lastBody.get()).contains("\"user\"");
    }

    @Test
    @DisplayName("adapter_HTTP错误翻译成LlmException")
    void httpError() {
        status = 503;
        responseBody = "{\"error\":\"busy\"}";

        assertThatThrownBy(() -> client().complete(new LlmClient.Request("s", "u")))
                .isInstanceOf(LlmClient.LlmException.class)
                .hasMessageContaining("HTTP 503")
                .hasMessageContaining("busy");
    }

    @Test
    @DisplayName("adapter_响应不是JSON_翻译成LlmException")
    void malformedResponse() {
        responseBody = "这不是 JSON";

        assertThatThrownBy(() -> client().complete(new LlmClient.Request("s", "u")))
                .isInstanceOf(LlmClient.LlmException.class)
                .hasMessageContaining("不是合法 JSON");
    }

    @Test
    @DisplayName("adapter_响应缺少content_翻译成LlmException")
    void missingContent() {
        responseBody = "{\"choices\":[]}";

        assertThatThrownBy(() -> client().complete(new LlmClient.Request("s", "u")))
                .isInstanceOf(LlmClient.LlmException.class)
                .hasMessageContaining("缺少 choices");
    }

    @Test
    @DisplayName("adapter_空请求不发送")
    void blankRequestRejected() {
        assertThatThrownBy(() -> client().complete(new LlmClient.Request("s", "  ")))
                .isInstanceOf(LlmClient.LlmException.class)
                .hasMessageContaining("请求为空");
    }

    @Test
    @DisplayName("adapter_配置校验")
    void configValidation() {
        assertThatThrownBy(() -> OpenAiCompatibleClient.Config.of(" ", "k", "m"))
                .isInstanceOf(IllegalArgumentException.class);
        assertThatThrownBy(() -> OpenAiCompatibleClient.Config.of("http://x", "", "m"))
                .isInstanceOf(IllegalArgumentException.class);
        assertThatThrownBy(() -> OpenAiCompatibleClient.Config.of("http://x", "k", ""))
                .isInstanceOf(IllegalArgumentException.class);
    }
}
