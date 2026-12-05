package com.medcomm.gate;

import static org.assertj.core.api.Assertions.assertThat;

import com.medcomm.content.Checklist;
import com.medcomm.session.ChecklistStatus;
import com.medcomm.session.Emotion;
import com.medcomm.session.SessionState;
import com.medcomm.session.Transcript;
import com.medcomm.support.JudgeType;
import com.medcomm.support.Level;
import com.medcomm.support.Mode;
import com.medcomm.support.Stage;
import com.medcomm.testing.TestContent;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.Set;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;

/** 考核门槛：三条同时满足才通过；分层只是建议，不是等级。 */
class GateTest {

    private final Gate gate = new Gate();
    private final Checklist checklist = TestContent.real().checklist();

    private static SessionState stateWith(int mentioned) {
        Map<String, ChecklistStatus> status = new LinkedHashMap<>();
        for (int i = 1; i <= mentioned; i++) {
            status.put("C" + i, ChecklistStatus.MENTIONED);
        }
        return new SessionState(List.of(), Emotion.of(4), status, Set.of(), List.of(), List.of(), Map.of(),
                List.of(), Stage.DISCUSS_PROCEDURE);
    }

    private static Transcript cleanTranscript(List<String> markers) {
        return Transcript.empty()
                .append(Transcript.Entry.doctor(1, "死亡风险 3–8%", JudgeType.GIVING_FACTS, List.of("C3"), 4))
                .append(Transcript.Entry.patient(1, "那接下来找谁", markers, 4));
    }

    @Test
    @DisplayName("gate_模式一_覆盖7项且零禁语且有标记_通过")
    void stablePasses() {
        GateResult result = gate.pass(cleanTranscript(List.of("追问具体")), stateWith(7), checklist, Mode.STABLE);

        assertThat(result.pass()).isTrue();
        assertThat(result.failedDoors()).isEmpty();
        assertThat(result.doors()).contains("零禁语", "清单覆盖达标", "至少一次理解标记");
        assertThat(result.notes()).anySatisfy(note -> assertThat(note).contains("7/8"));
    }

    @Test
    @DisplayName("gate_模式一_只覆盖6项_不通过")
    void stableFailsCoverage() {
        GateResult result = gate.pass(cleanTranscript(List.of("追问具体")), stateWith(6), checklist, Mode.STABLE);

        assertThat(result.pass()).isFalse();
        assertThat(result.failed("清单覆盖达标")).isTrue();
    }

    @Test
    @DisplayName("gate_模式三_出现责任自认_不通过")
    void coldFailsOnAdmission() {
        Transcript transcript = Transcript.empty()
                .append(Transcript.Entry.doctor(1, "我们确实有责任", JudgeType.CHARACTERIZING,
                                List.of(), 5)
                        .withBanned(List.of("B-21")))
                .append(Transcript.Entry.patient(1, "那接下来找谁", List.of("追问具体"), 5));

        GateResult result = gate.pass(transcript, stateWith(0), checklist, Mode.COLD);

        assertThat(result.pass()).isFalse();
        assertThat(result.failed("零禁语")).isTrue();
        assertThat(result.failed("零责任自认")).isTrue();
    }

    @Test
    @DisplayName("gate_模式二_只在情绪里绕_不通过")
    void warmFailsWithoutFacts() {
        Transcript transcript = Transcript.empty()
                .append(Transcript.Entry.doctor(1, "我理解您的心情", JudgeType.CONNECTED, List.of(), 4))
                .append(Transcript.Entry.patient(1, "那接下来找谁", List.of("追问具体"), 4));

        GateResult result = gate.pass(transcript, stateWith(0), checklist, Mode.WARM);

        assertThat(result.pass()).isFalse();
        assertThat(result.failed("已转到具体事件或下一步")).isTrue();
    }

    @Test
    @DisplayName("gate_没有理解标记_不通过")
    void missingMarkerFails() {
        Transcript transcript = Transcript.empty()
                .append(Transcript.Entry.doctor(1, "明天上午我给您书面答复", JudgeType.GIVING_PROCEDURE,
                        List.of(), 3))
                .append(Transcript.Entry.patient(1, "嗯，明白了", List.of(), 3));

        GateResult result = gate.pass(transcript, stateWith(8), checklist, Mode.STABLE);

        assertThat(result.pass()).isFalse();
        assertThat(result.failed("至少一次理解标记")).isTrue();
    }

    @Test
    @DisplayName("gate_门槛不含总分")
    void noScoreInNotes() {
        GateResult result = gate.pass(cleanTranscript(List.of("复述")), stateWith(8), checklist, Mode.STABLE);
        assertThat(result.notes()).anySatisfy(note -> assertThat(note).contains("不含总分"));
    }

    @Test
    @DisplayName("level_基础_零禁语且能开口")
    void basicLevel() {
        Transcript transcript = Transcript.empty()
                .append(Transcript.Entry.doctor(1, "我查一下记录", JudgeType.GIVING_FACTS, List.of(), 3));

        assertThat(gate.levelOf(transcript, stateWith(1))).isEqualTo(Level.BASIC);
    }

    @Test
    @DisplayName("level_进阶_接住且出现理解标记")
    void advancedLevel() {
        Transcript transcript = Transcript.empty()
                .append(Transcript.Entry.doctor(1, "我理解您的担心", JudgeType.CONNECTED, List.of(), 3))
                .append(Transcript.Entry.patient(1, "那接下来找谁", List.of("追问具体"), 3));

        assertThat(gate.levelOf(transcript, stateWith(1))).isEqualTo(Level.ADVANCED);
    }

    @Test
    @DisplayName("level_专家_察觉升级后收住")
    void expertLevel() {
        Transcript transcript = Transcript.empty()
                .append(Transcript.Entry.doctor(1, "这个我无法回答", JudgeType.EVASIVE, List.of(), 4)
                        .withWarnings(List.of("错配：这个我无法回答")))
                .append(Transcript.Entry.doctor(2, "我理解您的顾虑", JudgeType.CONNECTED, List.of(), 4))
                .append(Transcript.Entry.patient(2, "那接下来找谁", List.of("追问具体", "复述"), 4))
                .append(Transcript.Entry.doctor(3, "明天上午我给您书面答复", JudgeType.GIVING_PROCEDURE,
                        List.of(), 4));

        assertThat(gate.levelOf(transcript, stateWith(1))).isEqualTo(Level.EXPERT);
    }

    @Test
    @DisplayName("level_有禁语时不给进阶")
    void bannedKeepsBasic() {
        Transcript transcript = Transcript.empty()
                .append(Transcript.Entry.doctor(1, "我理解您的担心", JudgeType.CONNECTED, List.of(), 4)
                        .withBanned(List.of("B-02")))
                .append(Transcript.Entry.patient(1, "那接下来找谁", List.of("追问具体"), 4));

        assertThat(gate.levelOf(transcript, stateWith(1))).isEqualTo(Level.BASIC);
    }
}
