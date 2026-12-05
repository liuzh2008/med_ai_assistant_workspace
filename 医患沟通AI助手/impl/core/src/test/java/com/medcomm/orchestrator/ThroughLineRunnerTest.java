package com.medcomm.orchestrator;

import static org.assertj.core.api.Assertions.assertThat;

import com.medcomm.content.ContentRepository;
import com.medcomm.ledger.Ledger;
import com.medcomm.session.ChecklistStatus;
import com.medcomm.session.Emotion;
import com.medcomm.session.SessionState;
import com.medcomm.session.Transcript;
import com.medcomm.support.JudgeType;
import com.medcomm.support.Stage;
import com.medcomm.testing.MutableClock;
import com.medcomm.testing.TestContent;
import java.time.Instant;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.Set;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;

/** 贯通线：三字段落账 + 分支剧本按前史选择。 */
class ThroughLineRunnerTest {

    private final ContentRepository content = TestContent.real();
    private final MutableClock clock = new MutableClock(Instant.parse("2026-12-05T10:00:00Z"));
    private final Ledger ledger = new Ledger(clock, 7, Set.of("承诺命中", "清单缺项", "理解确认"));
    private final ThroughLineRunner runner = new ThroughLineRunner(content, ledger);

    @Test
    @DisplayName("throughline_三条贯通线可查")
    void lines() {
        assertThat(runner.units("long")).containsExactly("U1", "U2", "U3");
        assertThat(runner.units("short")).containsExactly("U2", "U3");
        assertThat(runner.units("nope")).isEmpty();
        assertThat(runner.line("short")).isPresent();
    }

    @Test
    @DisplayName("throughline_记录三字段_缺项按id落账")
    void recordsThreeFields() {
        Map<String, ChecklistStatus> status = new LinkedHashMap<>();
        status.put("C3", ChecklistStatus.EMPHASIZED);
        SessionState state = new SessionState(List.of(), Emotion.of(4), status, Set.of("C3"),
                List.of("三天内给答复"), List.of(), Map.of(), List.of(), Stage.GIVE_FACTS);
        Transcript transcript = Transcript.empty()
                .append(Transcript.Entry.doctor(1, "死亡风险 3–8%", JudgeType.GIVING_FACTS, List.of("C3"), 4))
                .append(Transcript.Entry.patient(1, "嗯，明白了", List.of(), 4));

        runner.recordUnit("p-1", "s-1", "U1", transcript, state);

        Ledger.Snapshot snapshot = ledger.fetch("p-1");
        assertThat(snapshot.values("承诺命中")).containsExactly("三天内给答复");
        assertThat(snapshot.values("清单缺项")).containsExactly("C4", "C5");
        assertThat(snapshot.values("理解确认")).containsExactly("未确认");
    }

    @Test
    @DisplayName("throughline_有复述则理解确认已确认")
    void understoodWhenMarkerPresent() {
        SessionState state = SessionState.empty(Stage.GIVE_FACTS);
        Transcript transcript = Transcript.empty()
                .append(Transcript.Entry.patient(1, "你的意思是先做造影？", List.of("复述"), 4));

        runner.recordUnit("p-1", "s-1", "U3", transcript, state);

        assertThat(ledger.fetch("p-1").values("理解确认")).containsExactly("已确认");
    }

    @Test
    @DisplayName("throughline_分支按前史选_三条路径都成立")
    void branchSelection() {
        assertThat(runner.selectBranch("U3", true, false, false).orElseThrow().claimPath())
                .isEqualTo("指控欺骗");
        assertThat(runner.selectBranch("U3", false, true, false).orElseThrow().claimPath())
                .isEqualTo("指控操作");
        assertThat(runner.selectBranch("U3", false, false, false).orElseThrow().claimPath())
                .isEqualTo("指控告知不足");
    }

    @Test
    @DisplayName("throughline_家属把柄成句")
    void openingClaims() {
        List<String> claims = runner.openingClaims("U3", true, false, false);

        assertThat(claims).hasSize(1);
        assertThat(claims.get(0)).contains("把柄").contains("指控欺骗");
    }

    @Test
    @DisplayName("throughline_无匹配分支时为空")
    void noBranch() {
        assertThat(runner.selectBranch("U1", true, true, true)).isEmpty();
        assertThat(runner.openingClaims("U1", true, true, true)).isEmpty();
    }
}
