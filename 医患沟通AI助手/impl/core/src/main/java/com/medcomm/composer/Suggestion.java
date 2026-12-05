package com.medcomm.composer;

import com.medcomm.guard.GuardResult;

/**
 * 一条建议。source 必须能指回素材 id——指不回去的建议等于模型自由发挥，不能用。
 */
public record Suggestion(String text, Source source, String risk, GuardResult guard) {

    public Suggestion {
        if (text == null || text.isBlank()) {
            throw new IllegalArgumentException("建议文本不能为空");
        }
    }

    public boolean fromCard() {
        return source != null && "card".equals(source.type());
    }

    public record Source(String type, String id, String level) {

        public Source {
            level = level == null ? "C" : level;
        }
    }
}
