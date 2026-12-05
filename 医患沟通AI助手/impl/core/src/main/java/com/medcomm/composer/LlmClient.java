package com.medcomm.composer;

/**
 * 模型端口（六边形架构里的"端口"）。core 只声明"我要一次补全"，不知道对面是 DeepSeek、
 * 是本地模型还是桩——具体实现放在 adapter/llm。
 *
 * <p>这是 core 与模型之间唯一的接触面：它不是"顺便留的扩展点"，而是"core 不依赖厂商"的证明。
 */
public interface LlmClient {

    Response complete(Request request);

    record Request(String system, String user) {
    }

    record Response(String text, String model) {
    }

    class LlmException extends RuntimeException {
        public LlmException(String message) {
            super(message);
        }

        public LlmException(String message, Throwable cause) {
            super(message, cause);
        }
    }
}
