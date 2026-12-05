package com.medcomm.session;

import java.util.List;

/**
 * 一次转移的结果：新状态 + 这一轮该给学员的提示。
 *
 * <p>提示（notes）刻意不写进状态：它是"这一轮说完给什么"，不是需要跨轮保存的事实。
 */
public record TransitionResult(SessionState state, List<String> notes) {

    public TransitionResult {
        notes = notes == null ? List.of() : List.copyOf(notes);
    }

    public boolean hasNote(String fragment) {
        return notes.stream().anyMatch(n -> n.contains(fragment));
    }
}
