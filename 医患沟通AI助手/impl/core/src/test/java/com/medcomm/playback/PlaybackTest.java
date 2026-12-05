package com.medcomm.playback;

import static org.assertj.core.api.Assertions.assertThat;

import com.medcomm.content.Checklist;
import com.medcomm.ledger.Ledger;
import com.medcomm.session.Speaker;
import com.medcomm.session.Transcript;
import com.medcomm.support.JudgeType;
import com.medcomm.testing.MutableClock;
import com.medcomm.testing.TestContent;
import java.time.Instant;
import java.util.List;
import java.util.Set;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;

/** 回放：按句跳转 + 三字段跨单元对照。 */
class PlaybackTest {

    private final Playback playback = new Playback();
    private final Checklist checklist = TestContent.real().checklist();

    private static Transcript transcript() {
        return Transcript.empty()
                .append(Transcript.Entry.doctor(1, "先说风险。再说费用。", JudgeType.GIVING_FACTS, List.of("C3"), 3))
                .append(Transcript.Entry.patient(1, "那接下来找谁？", List.of("追问具体"), 3))
                .append(Transcript.Entry.patient(2, "你当时说三天内给答复的。", List.of("复述"), 3))
                .append(Transcript.Entry.patient(3, "死亡风险你们从来没说过。", List.of(), 4));
    }

    @Test
    @DisplayName("playback_按句切分并保留轮次")
    void segmentsSplitBySentence() {
        List<Playback.Segment> segments = playback.segments(transcript());

        assertThat(segments).hasSize(5);
        assertThat(segments.get(0).seq()).isEqualTo(1);
        assertThat(segments.get(0).sentenceIndex()).isZero();
        assertThat(segments.get(0).text()).isEqualTo("先说风险。");
        assertThat(segments.get(1).sentenceIndex()).isEqualTo(1);
        assertThat(segments.get(2).speaker()).isEqualTo(Speaker.PATIENT);
    }

    @Test
    @DisplayName("playback_按轮次跳转_取该轮第一句")
    void jumpToSeq() {
        assertThat(playback.jump(transcript(), 1)).get().extracting(Playback.Segment::text)
                .isEqualTo("先说风险。");
        assertThat(playback.jump(transcript(), 2)).get().extracting(Playback.Segment::text)
                .isEqualTo("你当时说三天内给答复的。");
        assertThat(playback.jump(transcript(), 99)).isEmpty();
    }

    @Test
    @DisplayName("playback_空流不抛错")
    void emptyTranscript() {
        assertThat(playback.segments(null)).isEmpty();
        assertThat(playback.jump(null, 1)).isEmpty();
    }

    @Test
    @DisplayName("playback_跨单元三字段对照")
    void crossUnitDiffs() {
        MutableClock clock = new MutableClock(Instant.parse("2026-12-05T10:00:00Z"));
        Ledger ledger = new Ledger(clock, 7, Set.of("承诺命中", "清单缺项", "理解确认"));
        ledger.record("p-1", "u1", "承诺命中", "三天内给答复");
        ledger.record("p-1", "u1", "清单缺项", "C3");
        ledger.record("p-1", "u1", "理解确认", "未确认");

        List<Playback.CrossUnitDiff> diffs = playback.crossUnit(ledger.fetch("p-1"), transcript(), checklist);

        assertThat(diffs).anySatisfy(diff -> assertThat(diff.field()).isEqualTo("承诺命中"));
        assertThat(diffs).anySatisfy(diff -> assertThat(diff.field()).isEqualTo("清单缺项"));
        assertThat(diffs).anySatisfy(diff -> assertThat(diff.field()).isEqualTo("理解确认"));
        assertThat(diffs).anySatisfy(diff -> assertThat(diff.note()).contains("引用"));
    }

    @Test
    @DisplayName("playback_冷启动账本没有对照")
    void coldStartHasNoDiffs() {
        MutableClock clock = new MutableClock(Instant.parse("2026-12-05T10:00:00Z"));
        Ledger ledger = new Ledger(clock, 7, Set.of("承诺命中", "清单缺项", "理解确认"));

        assertThat(playback.crossUnit(ledger.fetch("nobody"), transcript(), checklist)).isEmpty();
        assertThat(playback.crossUnit(null, transcript(), checklist)).isEmpty();
    }

    @Test
    @DisplayName("playback_后续单元没提缺项就不算翻出来")
    void noDiffWhenNotQuoted() {
        MutableClock clock = new MutableClock(Instant.parse("2026-12-05T10:00:00Z"));
        Ledger ledger = new Ledger(clock, 7, Set.of("承诺命中", "清单缺项", "理解确认"));
        ledger.record("p-1", "u1", "清单缺项", "C3");

        Transcript unrelated = Transcript.empty()
                .append(Transcript.Entry.patient(1, "我们就是想问清楚流程", List.of(), 3));

        assertThat(playback.crossUnit(ledger.fetch("p-1"), unrelated, checklist)).isEmpty();
    }
}
