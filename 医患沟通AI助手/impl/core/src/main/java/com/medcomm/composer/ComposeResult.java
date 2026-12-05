package com.medcomm.composer;

import com.medcomm.guard.Downgrade;

import java.util.List;

/**
 * 组装结果：通过校验的建议 + 降级兜底 + 实际注入的槽位 + 被丢弃的候选。
 *
 * <p>被丢弃的候选要留着：它们既是"模型自由发挥"的证据，也是内容团队补素材的线索。
 */
public record ComposeResult(
        List<Suggestion> suggestions,
        Downgrade downgrade,
        PromptSlots slots,
        List<String> rejected) {

    public ComposeResult {
        suggestions = suggestions == null ? List.of() : List.copyOf(suggestions);
        rejected = rejected == null ? List.of() : List.copyOf(rejected);
    }

    public boolean empty() {
        return suggestions.isEmpty();
    }

    public String downgradeKind() {
        return downgrade == null ? Downgrade.NONE : downgrade.kind();
    }
}
