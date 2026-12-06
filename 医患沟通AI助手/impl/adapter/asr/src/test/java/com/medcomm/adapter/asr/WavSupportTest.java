package com.medcomm.adapter.asr;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

import java.nio.charset.StandardCharsets;
import java.util.Arrays;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;

/** WAV 解析：只认 16bit PCM，找不到 data 块就报错（不猜格式）。 */
class WavSupportTest {

    /** 造一个最小 WAV：RIFF/WAVE + fmt(16) + data。 */
    private static byte[] wav(int bitsPerSample, byte[] pcm) {
        int fmtSize = 16;
        int dataSize = pcm.length;
        int riffSize = 4 + 8 + fmtSize + 8 + dataSize;
        byte[] wav = new byte[8 + riffSize];
        int at = 0;
        at = put(wav, at, "RIFF");
        at = putInt(wav, at, riffSize);
        at = put(wav, at, "WAVE");
        at = put(wav, at, "fmt ");
        at = putInt(wav, at, fmtSize);
        at = putShort(wav, at, (short) 1);          // PCM
        at = putShort(wav, at, (short) 1);          // mono
        at = putInt(wav, at, 16000);                // sample rate
        at = putInt(wav, at, 32000);                // byte rate
        at = putShort(wav, at, (short) 2);          // block align
        at = putShort(wav, at, (short) bitsPerSample);
        at = put(wav, at, "data");
        at = putInt(wav, at, dataSize);
        System.arraycopy(pcm, 0, wav, at, dataSize);
        return wav;
    }

    private static int put(byte[] target, int at, String text) {
        byte[] bytes = text.getBytes(StandardCharsets.US_ASCII);
        System.arraycopy(bytes, 0, target, at, bytes.length);
        return at + bytes.length;
    }

    private static int putInt(byte[] target, int at, int value) {
        target[at] = (byte) value;
        target[at + 1] = (byte) (value >> 8);
        target[at + 2] = (byte) (value >> 16);
        target[at + 3] = (byte) (value >> 24);
        return at + 4;
    }

    private static int putShort(byte[] target, int at, short value) {
        target[at] = (byte) value;
        target[at + 1] = (byte) (value >> 8);
        return at + 2;
    }

    @Test
    @DisplayName("wav_抽出裸PCM")
    void extractsPcm() {
        byte[] pcm = new byte[] {1, 2, 3, 4};
        assertThat(WavSupport.pcm16le(wav(16, pcm))).isEqualTo(pcm);
    }

    @Test
    @DisplayName("wav_非16bit_明确报错")
    void rejects8Bit() {
        assertThatThrownBy(() -> WavSupport.pcm16le(wav(8, new byte[] {1, 2})))
                .isInstanceOf(IllegalArgumentException.class)
                .hasMessageContaining("16bit");
    }

    @Test
    @DisplayName("wav_缺RIFF标记_明确报错")
    void rejectsNonRiff() {
        byte[] broken = new byte[64];
        Arrays.fill(broken, (byte) 0);
        assertThatThrownBy(() -> WavSupport.pcm16le(broken))
                .isInstanceOf(IllegalArgumentException.class)
                .hasMessageContaining("RIFF");
    }

    @Test
    @DisplayName("wav_过短或空_明确报错")
    void rejectsTooShort() {
        assertThatThrownBy(() -> WavSupport.pcm16le(null))
                .isInstanceOf(IllegalArgumentException.class);
        assertThatThrownBy(() -> WavSupport.pcm16le(new byte[10]))
                .isInstanceOf(IllegalArgumentException.class)
                .hasMessageContaining("长度不足");
    }
}
