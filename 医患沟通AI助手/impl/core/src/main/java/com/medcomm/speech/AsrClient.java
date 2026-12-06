package com.medcomm.speech;

/**
 * ASR 端口：core 只声明"我要一段录音的文字与时间戳"，不知道对面是 DashScope 还是本地模型。
 *
 * <p>与 {@code composer.LlmClient} 同构——两个外部能力都靠端口隔离，厂商协议留在 adapter。
 */
public interface AsrClient {

    /**
     * 识别一段 16bit 小端单声道 PCM。
     *
     * @param pcm16leMono 裸 PCM（不含 WAV 头）
     * @param sampleRate  采样率（实时识别固定 16000）
     */
    AsrResult recognize(byte[] pcm16leMono, int sampleRate);

    class AsrException extends RuntimeException {
        public AsrException(String message) {
            super(message);
        }

        public AsrException(String message, Throwable cause) {
            super(message, cause);
        }
    }
}
