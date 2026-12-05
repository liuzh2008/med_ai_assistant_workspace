package com.medcomm.adapter.llm;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import com.fasterxml.jackson.databind.node.ArrayNode;
import com.fasterxml.jackson.databind.node.ObjectNode;
import com.medcomm.composer.LlmClient;

import java.net.URI;
import java.net.http.HttpClient;
import java.net.http.HttpRequest;
import java.net.http.HttpResponse;
import java.time.Duration;

/**
 * OpenAI 兼容协议的模型适配器（DeepSeek / vLLM / 本地部署都走这套）。
 *
 * <p>为什么是"兼容协议"而不是某个厂商 SDK：医院内网可能换成任何一家，协议是唯一稳定面。
 * 这一层也负责把"HTTP 失败"翻译成 {@link LlmException}——core 不该看到 500 或超时。
 */
public final class OpenAiCompatibleClient implements LlmClient {

    private final Config config;
    private final HttpClient http;
    private final ObjectMapper mapper;

    public OpenAiCompatibleClient(Config config) {
        this(config, HttpClient.newBuilder().connectTimeout(config.timeout()).build(), new ObjectMapper());
    }

    OpenAiCompatibleClient(Config config, HttpClient http, ObjectMapper mapper) {
        this.config = config;
        this.http = http;
        this.mapper = mapper;
    }

    @Override
    public Response complete(Request request) {
        if (request == null || request.user() == null || request.user().isBlank()) {
            throw new LlmException("请求为空：没有可发送的内容");
        }
        ObjectNode body = mapper.createObjectNode();
        body.put("model", config.model());
        body.put("temperature", config.temperature());
        body.put("stream", false);
        ArrayNode messages = body.putArray("messages");
        if (request.system() != null && !request.system().isBlank()) {
            ObjectNode system = messages.addObject();
            system.put("role", "system");
            system.put("content", request.system());
        }
        ObjectNode user = messages.addObject();
        user.put("role", "user");
        user.put("content", request.user());

        HttpRequest httpRequest;
        try {
            httpRequest = HttpRequest.newBuilder()
                    .uri(URI.create(config.baseUrl() + "/chat/completions"))
                    .timeout(config.timeout())
                    .header("Content-Type", "application/json")
                    .header("Authorization", "Bearer " + config.apiKey())
                    .POST(HttpRequest.BodyPublishers.ofString(mapper.writeValueAsString(body)))
                    .build();
        } catch (Exception e) {
            throw new LlmException("请求构造失败：" + e.getMessage(), e);
        }

        HttpResponse<String> httpResponse;
        try {
            httpResponse = http.send(httpRequest, HttpResponse.BodyHandlers.ofString());
        } catch (InterruptedException e) {
            Thread.currentThread().interrupt();
            throw new LlmException("模型调用被中断", e);
        } catch (Exception e) {
            throw new LlmException("模型调用失败：" + e.getMessage(), e);
        }

        if (httpResponse.statusCode() / 100 != 2) {
            throw new LlmException("模型返回 HTTP " + httpResponse.statusCode() + "："
                    + snippet(httpResponse.body()));
        }
        return parse(httpResponse.body());
    }

    private Response parse(String raw) {
        try {
            JsonNode root = mapper.readTree(raw);
            JsonNode content = root.path("choices").path(0).path("message").path("content");
            if (content.isMissingNode() || content.isNull()) {
                throw new LlmException("模型响应缺少 choices[0].message.content：" + snippet(raw));
            }
            String model = root.path("model").asText(config.model());
            return new Response(content.asText(), model);
        } catch (LlmException e) {
            throw e;
        } catch (Exception e) {
            throw new LlmException("模型响应不是合法 JSON：" + snippet(raw), e);
        }
    }

    private static String snippet(String body) {
        if (body == null) {
            return "";
        }
        return body.length() <= 200 ? body : body.substring(0, 200) + "…";
    }

    public record Config(String baseUrl, String apiKey, String model, Duration timeout, double temperature) {

        public Config {
            if (baseUrl == null || baseUrl.isBlank()) {
                throw new IllegalArgumentException("baseUrl 不能为空");
            }
            if (apiKey == null || apiKey.isBlank()) {
                throw new IllegalArgumentException("apiKey 不能为空（无鉴权的内网部署可填 no-key）");
            }
            if (model == null || model.isBlank()) {
                throw new IllegalArgumentException("model 不能为空");
            }
            if (timeout == null || timeout.isNegative() || timeout.isZero()) {
                timeout = Duration.ofSeconds(20);
            }
        }

        public static Config of(String baseUrl, String apiKey, String model) {
            return new Config(baseUrl, apiKey, model, Duration.ofSeconds(20), 0.2);
        }
    }
}
