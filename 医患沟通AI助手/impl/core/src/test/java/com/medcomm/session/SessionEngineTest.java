package com.medcomm.session;

import static org.assertj.core.api.Assertions.assertThat;

import com.medcomm.support.JudgeType;
import com.medcomm.support.Stage;
import java.util.List;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;

/**
 * 周期 11（T10 状态转移）。
 *
 * <p>红：第三次提问要计数并触发"先问清他卡在哪"；承诺不许丢；情绪下降要记走势。
 * 绿：九字段对象 + apply()。重构：不变量抽出（{@link StateInvariants}）。
 */
class SessionEngineTest {

    private final SessionEngine engine = new SessionEngine();

    private static SessionState base(int emotion) {
        return new SessionState(List.of(), Emotion.of(emotion), java.util.Map.of(),
                java.util.Set.of(), List.of(), List.of(), java.util.Map.of(), List.of(), Stage.GIVE_FACTS);
    }

    private static SessionEvent doctor(SessionState state) {
        return new SessionEvent.DoctorTurn("我查一下当时的记录", JudgeType.GIVING_FACTS, List.of(), null);
    }

    @Test
    @DisplayName("state_第三次提问_计数")
    void thirdQuestionCountsAndTriggersHint() {
        SessionState state = base(4);
        state = engine.apply(state, new SessionEvent.PatientQuestion("为什么恶化")).state();
        state = engine.apply(state, new SessionEvent.PatientQuestion("为什么恶化")).state();
        TransitionResult third = engine.apply(state, new SessionEvent.PatientQuestion("为什么恶化"));

        assertThat(third.state().askedTimesOf("为什么恶化")).isEqualTo(3);
        assertThat(third.notes()).anySatisfy(note -> assertThat(note).contains("先问清他卡在哪"));
        assertThat(third.state().unanswered()).containsExactly("为什么恶化");
        StateInvariants.requireValid(third.state());
    }

    @Test
    @DisplayName("state_第一次与第二次提问_给不同动作")
    void firstAndSecondQuestionGiveDifferentHints() {
        TransitionResult first = engine.apply(base(3), new SessionEvent.PatientQuestion("为什么恶化"));
        TransitionResult second = engine.apply(first.state(), new SessionEvent.PatientQuestion("为什么恶化"));

        assertThat(first.notes()).anySatisfy(n -> assertThat(n).contains("重讲一遍"));
        assertThat(second.notes()).anySatisfy(n -> assertThat(n).contains("换个说法"));
    }

    @Test
    @DisplayName("state_承诺_不丢失")
    void promiseIsKept() {
        SessionState state = engine.apply(base(3), new SessionEvent.DoctorTurn(
                "三天内给答复", JudgeType.GIVING_PROCEDURE, List.of(), "三天内给答复")).state();
        state = engine.apply(state, doctor(state)).state();
        state = engine.apply(state, new SessionEvent.PatientUtterance("那我等你消息")).state();

        assertThat(state.promised()).containsExactly("三天内给答复");
        StateInvariants.requireValid(state);
    }

    @Test
    @DisplayName("state_情绪下降_trend")
    void emotionDropRecordsTrend() {
        SessionState state = base(4);
        state = engine.apply(state, doctor(state)).state();
        // 第一次有效回应不降级：缓和难，需要连续两次
        assertThat(state.emotion().value()).isEqualTo(4);
        assertThat(state.emotion().trend()).isEqualTo(Trend.FLAT);

        state = engine.apply(state, doctor(state)).state();
        assertThat(state.emotion().value()).isEqualTo(3);
        assertThat(state.emotion().trend()).isEqualTo(Trend.DOWN);
    }

    @Test
    @DisplayName("state_家用轮次不打断有效连续性")
    void patientTurnDoesNotBreakStreak() {
        SessionState state = base(4);
        state = engine.apply(state, doctor(state)).state();
        state = engine.apply(state, new SessionEvent.PatientUtterance("嗯")).state();
        state = engine.apply(state, doctor(state)).state();

        assertThat(state.emotion().value()).isEqualTo(3);
    }

    @Test
    @DisplayName("state_一次敷衍就升一档")
    void escalationIsImmediate() {
        SessionState state = engine.apply(base(3), new SessionEvent.DoctorTurn(
                "这是规定", JudgeType.EVASIVE, List.of(), null)).state();

        assertThat(state.emotion().value()).isEqualTo(4);
        assertThat(state.emotion().trend()).isEqualTo(Trend.UP);
    }

    @Test
    @DisplayName("state_清单两级_提过到强调")
    void checklistTwoLevels() {
        SessionState state = engine.apply(base(3), new SessionEvent.DoctorTurn(
                "死亡风险 3–8%", JudgeType.GIVING_FACTS,
                List.of(new SessionEvent.ChecklistHit("C3", false)), null)).state();
        assertThat(state.statusOf("C3")).isEqualTo(ChecklistStatus.MENTIONED);
        assertThat(state.emphasized()).isEmpty();

        state = engine.apply(state, new SessionEvent.DoctorTurn(
                "最要命的是死亡风险这条，我再讲一遍", JudgeType.GIVING_FACTS,
                List.of(new SessionEvent.ChecklistHit("C3", true)), null)).state();
        assertThat(state.statusOf("C3")).isEqualTo(ChecklistStatus.EMPHASIZED);
        assertThat(state.emphasized()).containsExactly("C3");
        StateInvariants.requireValid(state);
    }

    @Test
    @DisplayName("state_同一句复读不升级为强调")
    void parrotingDoesNotEmphasize() {
        SessionState state = base(3);
        for (int i = 0; i < 3; i++) {
            state = engine.apply(state, new SessionEvent.DoctorTurn(
                    "死亡风险 3–8%", JudgeType.GIVING_FACTS,
                    List.of(new SessionEvent.ChecklistHit("C3", false)), null)).state();
        }
        assertThat(state.statusOf("C3")).isEqualTo(ChecklistStatus.MENTIONED);
        assertThat(state.emphasized()).isEmpty();
    }

    @Test
    @DisplayName("state_最近六轮滚动保留")
    void recentTurnsRollAtSix() {
        SessionState state = base(3);
        for (int i = 0; i < 9; i++) {
            state = engine.apply(state, new SessionEvent.PatientUtterance("第 " + i + " 句")).state();
        }
        assertThat(state.recentTurns()).hasSize(SessionState.MAX_RECENT_TURNS);
        assertThat(state.recentTurns().get(SessionState.MAX_RECENT_TURNS - 1).text()).isEqualTo("第 8 句");
    }

    @Test
    @DisplayName("state_回应质疑后从未回应列表移除")
    void answeredQuestionRemoved() {
        SessionState state = engine.apply(base(3), new SessionEvent.PatientQuestion("为什么恶化")).state();
        assertThat(state.unanswered()).contains("为什么恶化");

        state = engine.apply(state, new SessionEvent.QuestionAnswered("为什么恶化")).state();
        assertThat(state.unanswered()).isEmpty();
        // 次数不因回应而归零：家属问过几次是事实
        assertThat(state.askedTimesOf("为什么恶化")).isEqualTo(1);
    }

    @Test
    @DisplayName("state_诉求迁移与舞台切换")
    void claimAndStageShift() {
        SessionState state = engine.apply(base(3),
                new SessionEvent.ClaimShift("必须负责"),
                new SessionEvent.ClaimShift("费用怎么算"),
                new SessionEvent.ClaimShift("费用怎么算"),
                new SessionEvent.StageShift(Stage.DISCUSS_PROCEDURE)).state();

        assertThat(state.claims()).containsExactly("必须负责", "费用怎么算");
        assertThat(state.stage()).isEqualTo(Stage.DISCUSS_PROCEDURE);
        StateInvariants.requireValid(state);
    }

    @Test
    @DisplayName("state_外部情绪调整_边界内截断")
    void emotionAdjustmentClamps() {
        SessionState state = engine.apply(base(5), new SessionEvent.EmotionAdjusted(2)).state();
        assertThat(state.emotion().value()).isEqualTo(5);

        state = engine.apply(state, new SessionEvent.EmotionAdjusted(-9)).state();
        assertThat(state.emotion().value()).isEqualTo(1);
        assertThat(state.emotion().trend()).isEqualTo(Trend.DOWN);
    }

    @Test
    @DisplayName("state_沉默也是输入_照样升一档")
    void silenceIsInput() {
        SessionState state = engine.apply(base(3), new SessionEvent.DoctorTurn("", JudgeType.SILENT, List.of(), null))
                .state();
        assertThat(state.emotion().value()).isEqualTo(4);
        assertThat(state.recentTurns()).hasSize(1);
    }

    @Test
    @DisplayName("state_空事件序列_原状态不变")
    void emptyEventsKeepState() {
        SessionState state = base(3);
        TransitionResult result = engine.apply(state);
        assertThat(result.state()).isEqualTo(state);
        assertThat(result.notes()).isEmpty();
    }

    @Test
    @DisplayName("state_快照恢复_逐字段相等")
    void snapshotRestoresEqual() {
        SessionState state = engine.apply(base(4),
                new SessionEvent.DoctorTurn("我查一下", JudgeType.GIVING_FACTS,
                        List.of(new SessionEvent.ChecklistHit("C4", true)), "明天给您答复"),
                new SessionEvent.PatientQuestion("为什么恶化"),
                new SessionEvent.ClaimShift("要一句承认")).state();

        SessionState restored = SessionSnapshots.roundTrip(state);

        assertThat(restored).isEqualTo(state);
        assertThat(restored.checklist()).isEqualTo(state.checklist());
        assertThat(restored.emotion()).isEqualTo(state.emotion());
        assertThat(restored.recentTurns()).isEqualTo(state.recentTurns());
        StateInvariants.requireValid(restored);
    }
}
