package com.medcomm.adapter.asr;

/**
 * WAV → 裸 PCM。实时 ASR 只收裸 PCM，而录音文件一定是 WAV，所以这一步必须做对。
 *
 * <p>只支持 16bit PCM（DashScope 实时识别要求）。找不到 data 块就明确报错，不做猜测——
 * 传错格式的音频，服务端只会返回 EmptyAudio，排查成本比这里直接报错高得多。
 */
public final class WavSupport {

    private WavSupport() {
    }

    public static byte[] pcm16le(byte[] wav) {
        if (wav == null || wav.length < 44) {
            throw new IllegalArgumentException("不是合法的 WAV：长度不足");
        }
        if (wav[0] != 'R' || wav[1] != 'I' || wav[2] != 'F' || wav[3] != 'F'
                || wav[8] != 'W' || wav[9] != 'A' || wav[10] != 'V' || wav[11] != 'E') {
            throw new IllegalArgumentException("不是合法的 WAV：缺少 RIFF/WAVE 标记");
        }
        int offset = 12;
        while (offset + 8 <= wav.length) {
            String chunkId = new String(wav, offset, 4, java.nio.charset.StandardCharsets.US_ASCII);
            int chunkSize = readInt(wav, offset + 4);
            int dataStart = offset + 8;
            if ("fmt ".equals(chunkId)) {
                int bitsPerSample = readShort(wav, dataStart + 14);
                if (bitsPerSample != 16) {
                    throw new IllegalArgumentException("只支持 16bit PCM，当前 " + bitsPerSample + "bit");
                }
            }
            if ("data".equals(chunkId)) {
                int end = Math.min(wav.length, dataStart + chunkSize);
                byte[] pcm = new byte[end - dataStart];
                System.arraycopy(wav, dataStart, pcm, 0, pcm.length);
                return pcm;
            }
            offset = dataStart + chunkSize + (chunkSize % 2);
        }
        throw new IllegalArgumentException("WAV 中找不到 data 块");
    }

    private static int readInt(byte[] data, int offset) {
        return (data[offset] & 0xff) | ((data[offset + 1] & 0xff) << 8)
                | ((data[offset + 2] & 0xff) << 16) | ((data[offset + 3] & 0xff) << 24);
    }

    private static int readShort(byte[] data, int offset) {
        return (data[offset] & 0xff) | ((data[offset + 1] & 0xff) << 8);
    }
}
