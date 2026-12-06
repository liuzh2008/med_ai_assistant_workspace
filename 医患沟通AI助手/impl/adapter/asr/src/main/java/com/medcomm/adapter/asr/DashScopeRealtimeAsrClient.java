package com.medcomm.adapter.asr;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import com.fasterxml.jackson.databind.node.ArrayNode;
import com.fasterxml.jackson.databind.node.ObjectNode;
import com.medcomm.speech.AsrClient;
import com.medcomm.speech.AsrResult;

import java.net.URI;
import java.net.http.HttpClient;
import java.net.http.WebSocket;
import java.time.Duration;
import java.util.ArrayList;
import java.util.Comparator;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.UUID;
import java.util.concurrent.CompletionStage;
import java.util.concurrent.CountDownLatch;
import java.util.concurrent.TimeUnit;

/**
 * DashScope 实时语音识别适配器（fun-asr-realtime 系列）。
 *
 * <p>三个协议细节都是实测踩出来的，写在这里免得下一个人再踩：
 * <ol>
 *   <li>必须带 <b>业务空间头</b> {@code X-DashScope-WorkSpace}，否则 403 Model.AccessDenied；</li>
 *   <li>该空间的模型必须写<b>版本化全名</b>（如 fun-asr-realtime-2026-02-28），别名会被拒；</li>
 *   <li>{@code result-generated} 是<b>增量</b>事件：同一句会反复推送越来越长的文本，
 *       只取 {@code sentence_end=true} 的最后一条，否则会把半句当成一句。</li>
 * </ol>
 */
public final class DashScopeRealtimeAsrClient implements AsrClient {

    private static final String DEFAULT_URL = "wss://dashscope.aliyuncs.com/api-ws/v1/inference";

    private final Config config;
    private final HttpClient http;
    private final ObjectMapper mapper;

    public DashScopeRealtimeAsrClient(Config config) {
        this(config, HttpClient.newBuilder().connectTimeout(config.timeout()).build(), new ObjectMapper());
    }

    DashScopeRealtimeAsrClient(Config config, HttpClient http, ObjectMapper mapper) {
        this.config = config;
        this.http = http;
        this.mapper = mapper;
    }

    @Override
    public AsrResult recognize(byte[] pcm16leMono, int sampleRate) {
        if (pcm16leMono == null || pcm16leMono.length == 0) {
            return AsrResult.empty(config.model());
        }
        String taskId = UUID.randomUUID().toString();
        Collector collector = new Collector(mapper, config.model());
        WebSocket.Builder builder = http.newWebSocketBuilder()
                .connectTimeout(config.timeout())
                .header("Authorization", "bearer " + config.apiKey());
        if (config.workspace() != null && !config.workspace().isBlank()) {
            builder.header("X-DashScope-WorkSpace", config.workspace());
        }

        WebSocket socket;
        try {
            socket = builder.buildAsync(URI.create(config.baseUrl()), collector).join();
        } catch (Exception e) {
            throw new AsrException("ASR 连接失败：" + e.getMessage(), e);
        }

        try {
            sendText(socket, runTask(taskId, sampleRate));
            if (!collector.awaitStarted(config.timeout())) {
                throw new AsrException("ASR 未返回 task-started：" + collector.failure());
            }

            int frameSize = Math.max(2, sampleRate / 10 * 2); // 100ms
            for (int offset = 0; offset < pcm16leMono.length; offset += frameSize) {
                int length = Math.min(frameSize, pcm16leMono.length - offset);
                byte[] frame = new byte[length];
                System.arraycopy(pcm16leMono, offset, frame, 0, length);
                socket.sendBinary(java.nio.ByteBuffer.wrap(frame), true).join();
                // 略慢于实时（40ms/100ms 帧）：既避免服务端判 EmptyAudio，也不至于把长录音拖太久
                Thread.sleep(40);
            }
            sendText(socket, finishTask(taskId));
            if (!collector.awaitFinished(config.timeout())) {
                throw new AsrException("ASR 未返回 task-finished：" + collector.failure());
            }
        } catch (InterruptedException e) {
            Thread.currentThread().interrupt();
            throw new AsrException("ASR 调用被中断", e);
        } finally {
            socket.sendClose(WebSocket.NORMAL_CLOSURE, "done");
        }
        return collector.toResult();
    }

    private void sendText(WebSocket socket, String json) {
        socket.sendText(json, true).join();
    }

    private String runTask(String taskId, int sampleRate) {
        ObjectNode root = mapper.createObjectNode();
        ObjectNode header = root.putObject("header");
        header.put("action", "run-task");
        header.put("task_id", taskId);
        header.put("streaming", "duplex");
        ObjectNode payload = root.putObject("payload");
        payload.put("task_group", "audio");
        payload.put("task", "asr");
        payload.put("function", "recognition");
        payload.put("model", config.model());
        ObjectNode parameters = payload.putObject("parameters");
        parameters.put("format", "pcm");
        parameters.put("sample_rate", sampleRate);
        payload.putObject("input");
        return root.toString();
    }

    private String finishTask(String taskId) {
        ObjectNode root = mapper.createObjectNode();
        ObjectNode header = root.putObject("header");
        header.put("action", "finish-task");
        header.put("task_id", taskId);
        root.putObject("payload").putObject("input");
        return root.toString();
    }

    public record Config(String baseUrl, String apiKey, String workspace, String model, Duration timeout) {

        public Config {
            baseUrl = (baseUrl == null || baseUrl.isBlank()) ? DEFAULT_URL : baseUrl;
            if (apiKey == null || apiKey.isBlank()) {
                throw new IllegalArgumentException("ASR apiKey 不能为空");
            }
            if (model == null || model.isBlank()) {
                throw new IllegalArgumentException("ASR model 不能为空（必须写版本化全名）");
            }
            if (timeout == null || timeout.isZero() || timeout.isNegative()) {
                timeout = Duration.ofSeconds(60);
            }
        }

        public static Config of(String apiKey, String workspace, String model) {
            return new Config(DEFAULT_URL, apiKey, workspace, model, Duration.ofSeconds(60));
        }
    }

    /** WebSocket 回调收集器：只认 sentence_end=true 的最终句。 */
    static final class Collector implements WebSocket.Listener {

        private final ObjectMapper mapper;
        private final String model;
        private final CountDownLatch started = new CountDownLatch(1);
        private final CountDownLatch finished = new CountDownLatch(1);
        private final StringBuilder text = new StringBuilder();
        private final Map<Integer, AsrResult.Sentence> finalSentences = new LinkedHashMap<>();
        private volatile String failure;

        Collector(ObjectMapper mapper, String model) {
            this.mapper = mapper;
            this.model = model;
        }

        @Override
        public void onOpen(WebSocket webSocket) {
            webSocket.request(1);
        }

        @Override
        public CompletionStage<?> onText(WebSocket webSocket, CharSequence data, boolean last) {
            try {
                handle(data.toString());
            } catch (Exception e) {
                failure = "解析事件失败：" + e.getMessage();
            } finally {
                webSocket.request(1);
            }
            return null;
        }

        @Override
        public CompletionStage<?> onClose(WebSocket webSocket, int statusCode, String reason) {
            started.countDown();
            finished.countDown();
            return null;
        }

        @Override
        public void onError(WebSocket webSocket, Throwable error) {
            failure = "WebSocket 错误：" + error.getMessage();
            started.countDown();
            finished.countDown();
        }

        private void handle(String raw) throws Exception {
            JsonNode event = mapper.readTree(raw).path("header").path("event");
            switch (event.asText("")) {
                case "task-started" -> started.countDown();
                case "task-finished" -> finished.countDown();
                case "task-failed", "error" -> {
                    failure = raw.length() > 300 ? raw.substring(0, 300) : raw;
                    started.countDown();
                    finished.countDown();
                }
                case "result-generated" -> collectSentence(raw);
                default -> { }
            }
        }

        private void collectSentence(String raw) throws Exception {
            JsonNode sentence = mapper.readTree(raw).path("payload").path("output").path("sentence");
            if (!sentence.path("sentence_end").asBoolean(false)) {
                return;
            }
            String sentenceText = sentence.path("text").asText("");
            if (sentenceText.isBlank()) {
                return;
            }
            List<AsrResult.Word> words = new ArrayList<>();
            JsonNode wordsNode = sentence.path("words");
            if (wordsNode.isArray()) {
                for (JsonNode word : wordsNode) {
                    words.add(new AsrResult.Word(word.path("begin_time").asLong(),
                            word.path("end_time").asLong(), word.path("text").asText("")));
                }
            }
            int id = sentence.path("sentence_id").asInt(finalSentences.size() + 1);
            finalSentences.put(id, new AsrResult.Sentence(id, sentence.path("begin_time").asLong(),
                    sentence.path("end_time").asLong(), sentenceText, words));
            text.append(sentenceText);
        }

        boolean awaitStarted(Duration timeout) {
            try {
                return started.await(timeout.toMillis(), TimeUnit.MILLISECONDS);
            } catch (InterruptedException e) {
                Thread.currentThread().interrupt();
                return false;
            }
        }

        boolean awaitFinished(Duration timeout) {
            try {
                return finished.await(timeout.toMillis(), TimeUnit.MILLISECONDS);
            } catch (InterruptedException e) {
                Thread.currentThread().interrupt();
                return false;
            }
        }

        String failure() {
            return failure == null ? "（无错误信息）" : failure;
        }

        AsrResult toResult() {
            List<AsrResult.Sentence> sentences = new ArrayList<>(finalSentences.values());
            sentences.sort(Comparator.comparingInt(AsrResult.Sentence::id));
            long begin = sentences.stream().mapToLong(AsrResult.Sentence::beginMs).min().orElse(0);
            long end = sentences.stream().mapToLong(AsrResult.Sentence::endMs).max().orElse(0);
            return new AsrResult(text.toString(), sentences, Math.max(0, end - begin), model);
        }
    }
}
