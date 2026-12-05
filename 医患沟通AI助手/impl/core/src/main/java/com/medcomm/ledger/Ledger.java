package com.medcomm.ledger;

import java.time.Clock;
import java.time.Instant;
import java.time.temporal.ChronoUnit;
import java.util.ArrayList;
import java.util.Collections;
import java.util.LinkedHashMap;
import java.util.LinkedHashSet;
import java.util.List;
import java.util.Map;
import java.util.Set;
import java.util.concurrent.ConcurrentHashMap;

/**
 * 贯通账本（实现方案 M11）：三个字段（承诺命中 / 清单缺项 / 理解确认）+ 7 天 TTL。
 *
 * <p>超过 7 天一律降级为冷启动——家属不再引用学员的原话，改用预设瑕疵。
 * 理由与"文本 7 天自动清除"同一条：给"数据不留存"一个统一口径。
 *
 * <p>时钟是注入的：TTL 测试不能靠 sleep。
 */
public final class Ledger {

    private final Clock clock;
    private final int ttlDays;
    private final Set<String> allowedFields;
    private final Map<String, List<Entry>> entries = new ConcurrentHashMap<>();

    public Ledger(Clock clock, int ttlDays, Set<String> allowedFields) {
        if (ttlDays <= 0) {
            throw new IllegalArgumentException("TTL 必须为正数天数：" + ttlDays);
        }
        this.clock = clock == null ? Clock.systemUTC() : clock;
        this.ttlDays = ttlDays;
        this.allowedFields = allowedFields == null ? Set.of() : Set.copyOf(allowedFields);
    }

    public void record(String patientKey, String sessionId, String field, String value) {
        if (patientKey == null || patientKey.isBlank()) {
            throw new IllegalArgumentException("patientKey 不能为空");
        }
        if (field == null || field.isBlank()) {
            throw new IllegalArgumentException("field 不能为空");
        }
        if (!allowedFields.isEmpty() && !allowedFields.contains(field)) {
            throw new IllegalArgumentException("未知账本字段：" + field + "（只允许 " + allowedFields + "）");
        }
        if (value == null || value.isBlank()) {
            throw new IllegalArgumentException("value 不能为空");
        }
        entries.computeIfAbsent(patientKey, key -> Collections.synchronizedList(new ArrayList<>()))
                .add(new Entry(patientKey, sessionId, field, value, clock.instant()));
    }

    public Snapshot fetch(String patientKey) {
        Instant now = clock.instant();
        List<Entry> all = entries.getOrDefault(patientKey, List.of());
        List<Entry> fresh = all.stream().filter(entry -> !expired(entry, now)).toList();
        int expiredCount = all.size() - fresh.size();

        Map<String, List<String>> fields = new LinkedHashMap<>();
        for (String field : allowedFields) {
            List<String> values = fresh.stream()
                    .filter(entry -> entry.field().equals(field))
                    .map(Entry::value)
                    .distinct()
                    .toList();
            if (!values.isEmpty()) {
                fields.put(field, values);
            }
        }
        // 允许字段表之外的字段（调用方未提供白名单时）也要能读出来
        for (Entry entry : fresh) {
            if (!fields.containsKey(entry.field())) {
                fields.put(entry.field(), List.of(entry.value()));
            }
        }
        return new Snapshot(patientKey, fields, fresh, expiredCount);
    }

    /** 冷启动：没有任何新鲜字段。超期与从未记录，在行为上是同一件事。 */
    public boolean coldStart(String patientKey) {
        return fetch(patientKey).coldStart();
    }

    public int ttlDays() {
        return ttlDays;
    }

    private boolean expired(Entry entry, Instant now) {
        return entry.at().plus(ttlDays, ChronoUnit.DAYS).isBefore(now);
    }

    public record Entry(String patientKey, String sessionId, String field, String value, Instant at) {
    }

    public record Snapshot(String patientKey, Map<String, List<String>> fields, List<Entry> fresh, int expiredCount) {

        public Snapshot {
            fields = fields == null ? Map.of() : Collections.unmodifiableMap(new LinkedHashMap<>(fields));
            fresh = fresh == null ? List.of() : List.copyOf(fresh);
        }

        public boolean coldStart() {
            return fields.isEmpty();
        }

        public boolean has(String field) {
            return fields.containsKey(field) && !fields.get(field).isEmpty();
        }

        public List<String> values(String field) {
            return fields.getOrDefault(field, List.of());
        }

        public Set<String> fieldNames() {
            return new LinkedHashSet<>(fields.keySet());
        }
    }
}
