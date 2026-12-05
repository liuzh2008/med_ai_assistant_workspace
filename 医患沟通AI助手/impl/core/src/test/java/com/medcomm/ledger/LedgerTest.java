package com.medcomm.ledger;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

import com.medcomm.testing.MutableClock;
import java.time.Duration;
import java.time.Instant;
import java.util.Set;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;

/** 贯通账本：三字段 + 7 天 TTL（时钟注入，不 sleep）。 */
class LedgerTest {

    private static final Instant START = Instant.parse("2026-12-05T10:00:00Z");
    private static final Set<String> FIELDS = Set.of("承诺命中", "清单缺项", "理解确认");

    private final MutableClock clock = new MutableClock(START);
    private final Ledger ledger = new Ledger(clock, 7, FIELDS);

    @Test
    @DisplayName("ledger_三字段可读回")
    void recordsThreeFields() {
        ledger.record("p-1", "s-1", "承诺命中", "三天内给答复");
        ledger.record("p-1", "s-1", "清单缺项", "C3");
        ledger.record("p-1", "s-1", "清单缺项", "C5");
        ledger.record("p-1", "s-1", "理解确认", "未确认");

        Ledger.Snapshot snapshot = ledger.fetch("p-1");

        assertThat(snapshot.has("承诺命中")).isTrue();
        assertThat(snapshot.values("清单缺项")).containsExactly("C3", "C5");
        assertThat(snapshot.values("理解确认")).containsExactly("未确认");
        assertThat(snapshot.coldStart()).isFalse();
        assertThat(ledger.coldStart("p-1")).isFalse();
        assertThat(ledger.ttlDays()).isEqualTo(7);
    }

    @Test
    @DisplayName("ledger_7天内仍有效_第8天降级冷启动")
    void ttlExpiresAfterSevenDays() {
        ledger.record("p-1", "s-1", "承诺命中", "三天内给答复");

        clock.advance(Duration.ofDays(6));
        assertThat(ledger.fetch("p-1").coldStart()).isFalse();

        clock.advance(Duration.ofDays(2));
        Ledger.Snapshot snapshot = ledger.fetch("p-1");
        assertThat(snapshot.coldStart()).isTrue();
        assertThat(snapshot.expiredCount()).isEqualTo(1);
        assertThat(snapshot.values("承诺命中")).isEmpty();
    }

    @Test
    @DisplayName("ledger_第7天整仍算新鲜")
    void boundaryStillFresh() {
        ledger.record("p-1", "s-1", "理解确认", "已确认");

        clock.advance(Duration.ofDays(7));
        assertThat(ledger.fetch("p-1").coldStart()).isFalse();
    }

    @Test
    @DisplayName("ledger_未记录患者为冷启动")
    void unknownPatientIsColdStart() {
        assertThat(ledger.coldStart("nobody")).isTrue();
        assertThat(ledger.fetch("nobody").fieldNames()).isEmpty();
    }

    @Test
    @DisplayName("ledger_非法输入被拒绝")
    void invalidInputs() {
        assertThatThrownBy(() -> ledger.record(null, "s", "承诺命中", "x"))
                .isInstanceOf(IllegalArgumentException.class);
        assertThatThrownBy(() -> ledger.record("p", "s", "不存在的字段", "x"))
                .isInstanceOf(IllegalArgumentException.class);
        assertThatThrownBy(() -> ledger.record("p", "s", "承诺命中", "  "))
                .isInstanceOf(IllegalArgumentException.class);
        assertThatThrownBy(() -> new Ledger(clock, 0, FIELDS))
                .isInstanceOf(IllegalArgumentException.class);
    }

    @Test
    @DisplayName("ledger_多会话值去重保序")
    void deduplicatesValues() {
        ledger.record("p-1", "s-1", "承诺命中", "三天内给答复");
        ledger.record("p-1", "s-2", "承诺命中", "三天内给答复");
        ledger.record("p-1", "s-2", "承诺命中", "明天给书面答复");

        assertThat(ledger.fetch("p-1").values("承诺命中")).containsExactly("三天内给答复", "明天给书面答复");
    }

    @Test
    @DisplayName("ledger_新鲜与过期混合_只返回新鲜")
    void mixedFreshAndExpired() {
        ledger.record("p-1", "s-1", "清单缺项", "C3");
        clock.advance(Duration.ofDays(8));
        ledger.record("p-1", "s-2", "清单缺项", "C5");

        Ledger.Snapshot snapshot = ledger.fetch("p-1");

        assertThat(snapshot.values("清单缺项")).containsExactly("C5");
        assertThat(snapshot.expiredCount()).isEqualTo(1);
        assertThat(snapshot.fresh()).hasSize(1);
    }
}
