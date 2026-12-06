package com.medcomm.speech;

import java.util.List;

/**
 * ASR 识别结果（core 侧 DTO，不含任何厂商字段）。
 *
 * <p>为什么保留句子与词的时间戳：产品只关心四件事——说了没有、说了多久、卡壳几次、句长多少。
 * 这四项都能从时间戳算出来，不需要"听懂内容"。
 */
public record AsrResult(String text, List<Sentence> sentences, long durationMs, String model) {

    public AsrResult {
        text = text == null ? "" : text;
        sentences = sentences == null ? List.of() : List.copyOf(sentences);
        model = model == null ? "" : model;
    }

    public static AsrResult empty(String model) {
        return new AsrResult("", List.of(), 0, model);
    }

    public record Sentence(int id, long beginMs, long endMs, String text, List<Word> words) {

        public Sentence {
            text = text == null ? "" : text;
            words = words == null ? List.of() : List.copyOf(words);
        }
    }

    public record Word(long beginMs, long endMs, String text) {

        public Word {
            text = text == null ? "" : text;
        }
    }
}
