package com.medcomm.admin;

import java.time.Clock;
import java.time.Instant;
import java.util.ArrayList;
import java.util.Collections;
import java.util.List;

/**
 * 缺口日志（实现方案 §4.6）：每轮"没找到合适反应"时记一条。
 *
 * <p>这份日志就是内容团队每周的工作清单——"每一轮都像"能被持续维持的唯一办法。
 * 反过来说：不许用"通用默认台词"把缺口盖掉，那等于把缺口藏起来。
 */
public final class GapLog {

    private final Clock clock;
    private final List<Entry> entries = Collections.synchronizedList(new ArrayList<>());

    public GapLog(Clock clock) {
        this.clock = clock == null ? Clock.systemUTC() : clock;
    }

    public void record(int turn, String kind, String reason, String snippet) {
        entries.add(new Entry(turn, kind, reason == null ? "" : reason, snippet == null ? "" : snippet,
                clock.instant()));
    }

    public List<Entry> entries() {
        synchronized (entries) {
            return List.copyOf(entries);
        }
    }

    public int size() {
        return entries.size();
    }

    public List<Entry> byKind(String kind) {
        return entries().stream().filter(entry -> entry.kind().equals(kind)).toList();
    }

    public record Entry(int turn, String kind, String reason, String snippet, Instant at) {
    }
}
