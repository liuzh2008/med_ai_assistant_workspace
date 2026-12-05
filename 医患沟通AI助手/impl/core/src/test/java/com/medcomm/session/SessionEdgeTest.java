package com.medcomm.session;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

import com.medcomm.support.JudgeType;
import com.medcomm.support.Stage;
import java.util.ArrayList;
import java.util.LinkedHashMap;
import java.util.LinkedHashSet;
import java.util.List;
import java.util.Map;
import java.util.Set;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;

/** 状态模块的边角与不变量：正常路径之外的每一条，都可能成为回放对不上的原因。 */
class SessionEdgeTest {

    // ---------- Emotion / Trend / ChecklistStatus / Turn ----------

    @Test
    @DisplayName("emotion_边界与走势")
    void emotionEdges() {
        assertThat(Emotion.of(1).value()).isEqualTo(1);
        assertThat(Emotion.neutral()).isEqualTo(new Emotion(3, Trend.FLAT));
        assertThat(Emotion.of(5).shift(1)).isEqualTo(new Emotion(5, Trend.FLAT));
        assertThat(Emotion.of(1).shift(-1)).isEqualTo(new Emotion(1, Trend.FLAT));
        assertThat(Emotion.of(3).shift(0).trend()).isEqualTo(Trend.FLAT);
        assertThat(Emotion.of(4).shift(-2).trend()).isEqualTo(Trend.DOWN);
        assertThat(Trend.between(3, 4)).isEqualTo(Trend.UP);
        assertThat(Trend.DOWN.label()).isEqualTo("降");
        assertThatThrownBy(() -> new Emotion(0, Trend.FLAT)).isInstanceOf(IllegalArgumentException.class);
        assertThatThrownBy(() -> Emotion.of(6)).isInstanceOf(IllegalArgumentException.class);
    }

    @Test
    @DisplayName("checklistStatus_级别与标签")
    void checklistStatus() {
        assertThat(ChecklistStatus.MISSING.rank()).isZero();
        assertThat(ChecklistStatus.MENTIONED.label()).isEqualTo("提过");
        assertThat(ChecklistStatus.EMPHASIZED.label()).isEqualTo("强调过");
    }

    @Test
    @DisplayName("turn_医生与家属两条构造路径")
    void turnFactories() {
        Turn doctor = Turn.doctor("我查一下", JudgeType.GIVING_FACTS, true);
        Turn patient = Turn.patient("为什么恶化");

        assertThat(doctor.isDoctor()).isTrue();
        assertThat(doctor.speaker()).isEqualTo(Speaker.DOCTOR);
        assertThat(doctor.effective()).isTrue();
        assertThat(patient.isDoctor()).isFalse();
        assertThat(patient.judgment()).isNull();
        assertThat(Speaker.PATIENT.label()).isEqualTo("家属");
    }

    // ---------- SessionState ----------

    @Test
    @DisplayName("state_空状态的默认值")
    void emptyStateDefaults() {
        SessionState state = SessionState.empty(Stage.ACKNOWLEDGE_EMOTION);

        assertThat(state.statusOf("C1")).isEqualTo(ChecklistStatus.MISSING);
        assertThat(state.askedTimesOf("为什么")).isZero();
        assertThat(state.hasUnanswered("为什么")).isFalse();
        assertThat(state.mentionedItems()).isEmpty();
        assertThat(state.trailingEffectiveStreak()).isZero();
        assertThat(state.emotion()).isEqualTo(Emotion.neutral());
    }

    @Test
    @DisplayName("state_未回应集合与已讲集合可查")
    void mentionedAndUnanswered() {
        Map<String, ChecklistStatus> checklist = new LinkedHashMap<>();
        checklist.put("C1", ChecklistStatus.MENTIONED);
        checklist.put("C3", ChecklistStatus.EMPHASIZED);
        checklist.put("C5", ChecklistStatus.MISSING);
        SessionState state = new SessionState(List.of(), Emotion.of(3), checklist, Set.of("C3"), List.of(),
                List.of("为什么"), Map.of("为什么", 2), List.of(), Stage.GIVE_FACTS);

        assertThat(state.mentionedItems()).containsExactly("C1", "C3");
        assertThat(state.hasUnanswered("为什么")).isTrue();
        assertThat(state.askedTimesOf("为什么")).isEqualTo(2);
    }

    // ---------- SessionEngine 边角 ----------

    @Test
    @DisplayName("engine_空状态与空事件不炸")
    void engineNullTolerance() {
        SessionEngine engine = new SessionEngine();

        assertThat(engine.apply(null).state()).isEqualTo(SessionState.empty(Stage.GIVE_FACTS));
        assertThat(engine.apply(SessionState.empty(Stage.CLOSE), (SessionEvent) null).state())
                .isEqualTo(SessionState.empty(Stage.CLOSE));
        assertThat(engine.apply(SessionState.empty(Stage.CLOSE), (List<SessionEvent>) null).state())
                .isEqualTo(SessionState.empty(Stage.CLOSE));
    }

    @Test
    @DisplayName("engine_空清单命中被忽略")
    void engineIgnoresBlankChecklistHit() {
        SessionState state = new SessionEngine().apply(SessionState.empty(Stage.GIVE_FACTS),
                new SessionEvent.DoctorTurn("我查一下", JudgeType.GIVING_FACTS,
                        List.of(new SessionEvent.ChecklistHit("", true), new SessionEvent.ChecklistHit(null, false)),
                        null)).state();

        assertThat(state.checklist()).isEmpty();
        assertThat(state.emphasized()).isEmpty();
    }

    @Test
    @DisplayName("engine_未给承诺时不写承诺")
    void engineIgnoresBlankPromise() {
        SessionState state = new SessionEngine().apply(SessionState.empty(Stage.GIVE_FACTS),
                new SessionEvent.DoctorTurn("我查一下", JudgeType.GIVING_FACTS, List.of(), "  ")).state();

        assertThat(state.promised()).isEmpty();
    }

    @Test
    @DisplayName("engine_重复承诺不重复记录")
    void engineDeduplicatesPromise() {
        SessionEngine engine = new SessionEngine();
        SessionState state = engine.apply(SessionState.empty(Stage.GIVE_FACTS),
                new SessionEvent.DoctorTurn("明天给您答复", JudgeType.GIVING_PROCEDURE, List.of(), "明天给您答复"),
                new SessionEvent.DoctorTurn("再说一次，明天给您答复", JudgeType.GIVING_PROCEDURE, List.of(),
                        "明天给您答复")).state();

        assertThat(state.promised()).containsExactly("明天给您答复");
    }

    // ---------- StateInvariants ----------

    @Test
    @DisplayName("invariants_逐条能抓到破坏")
    void invariantsCatchViolations() {
        assertThat(StateInvariants.check(null)).isNotEmpty();
        assertThat(StateInvariants.holds(SessionState.empty(Stage.CLOSE))).isTrue();
        assertThatThrownBy(() -> StateInvariants.requireValid(null)).isInstanceOf(IllegalStateException.class);

        // 已强调但清单未标强调
        SessionState emphasizedWithoutStatus = new SessionState(List.of(), Emotion.of(3), Map.of(),
                Set.of("C3"), List.of(), List.of(), Map.of(), List.of(), Stage.CLOSE);
        assertThat(StateInvariants.check(emphasizedWithoutStatus))
                .anySatisfy(v -> assertThat(v).contains("已强调但清单未标强调"));

        // 清单标强调但未进集合
        SessionState statusWithoutEmphasized = new SessionState(List.of(), Emotion.of(3),
                Map.of("C3", ChecklistStatus.EMPHASIZED), Set.of(), List.of(), List.of(), Map.of(), List.of(),
                Stage.CLOSE);
        assertThat(StateInvariants.check(statusWithoutEmphasized))
                .anySatisfy(v -> assertThat(v).contains("清单标强调但未进已强调集合"));

        // 提问次数小于 1
        SessionState badAskedTimes = new SessionState(List.of(), Emotion.of(3), Map.of(), Set.of(), List.of(),
                List.of(), Map.of("为什么", 0), List.of(), Stage.CLOSE);
        assertThat(StateInvariants.check(badAskedTimes))
                .anySatisfy(v -> assertThat(v).contains("提问次数小于 1"));

        // 重复项
        SessionState duplicates = new SessionState(List.of("a", "a"), Emotion.of(3), Map.of(), Set.of(),
                List.of("p", "p"), List.of("q", "q"), Map.of(), List.of(), Stage.CLOSE);
        assertThat(StateInvariants.check(duplicates)).hasSize(3);

        // 医生轮次缺判定
        SessionState doctorWithoutJudgment = new SessionState(List.of(), Emotion.of(3), Map.of(), Set.of(),
                List.of(), List.of(), Map.of(), List.of(new Turn(Speaker.DOCTOR, "嗯", null, false)), Stage.CLOSE);
        assertThat(StateInvariants.check(doctorWithoutJudgment))
                .anySatisfy(v -> assertThat(v).contains("医生轮次缺少判定类型"));

        // 轮次超限
        List<Turn> many = new ArrayList<>();
        for (int i = 0; i < SessionState.MAX_RECENT_TURNS + 1; i++) {
            many.add(Turn.patient("第 " + i + " 句"));
        }
        SessionState tooManyTurns = new SessionState(List.of(), Emotion.of(3), Map.of(), Set.of(), List.of(),
                List.of(), Map.of(), many, Stage.CLOSE);
        assertThat(StateInvariants.check(tooManyTurns))
                .anySatisfy(v -> assertThat(v).contains("最近轮次超过"));

        // 轮次文本为 null
        SessionState nullTextTurn = new SessionState(List.of(), Emotion.of(3), Map.of(), Set.of(), List.of(),
                List.of(), Map.of(), List.of(Turn.patient(null)), Stage.CLOSE);
        assertThat(StateInvariants.check(nullTextTurn))
                .anySatisfy(v -> assertThat(v).contains("轮次文本为 null"));

        // 清单状态为 null
        Map<String, ChecklistStatus> withNullStatus = new LinkedHashMap<>();
        withNullStatus.put("C1", null);
        SessionState nullStatus = new SessionState(List.of(), Emotion.of(3), withNullStatus, Set.of(), List.of(),
                List.of(), Map.of(), List.of(), Stage.CLOSE);
        assertThat(StateInvariants.check(nullStatus))
                .anySatisfy(v -> assertThat(v).contains("清单状态为 null"));
    }

    @Test
    @DisplayName("invariants_升级轮次可统计")
    void invariantEscalatingTurns() {
        SessionState state = new SessionEngine().apply(SessionState.empty(Stage.DISCUSS_PROCEDURE),
                new SessionEvent.DoctorTurn("这是规定", JudgeType.EVASIVE, List.of(), null),
                new SessionEvent.DoctorTurn("我查一下", JudgeType.GIVING_FACTS, List.of(), null),
                new SessionEvent.PatientUtterance("哼")).state();

        assertThat(StateInvariants.escalatingTurns(state)).isEqualTo(1);
    }

    // ---------- Snapshot / TransitionResult ----------

    @Test
    @DisplayName("snapshot_坏JSON明确抛错")
    void snapshotRejectsBadJson() {
        assertThatThrownBy(() -> SessionSnapshots.fromJson("{ 不是数组 }"))
                .isInstanceOf(IllegalStateException.class)
                .hasMessageContaining("反序列化失败");
    }

    @Test
    @DisplayName("snapshot_九字段空状态可往返")
    void snapshotEmptyState() {
        SessionState state = SessionState.empty(Stage.GIVE_FACTS);
        assertThat(SessionSnapshots.roundTrip(state)).isEqualTo(state);
    }

    @Test
    @DisplayName("transitionResult_提示检索")
    void transitionResultNotes() {
        TransitionResult result = new TransitionResult(SessionState.empty(Stage.CLOSE), List.of("先问清他卡在哪"));

        assertThat(result.hasNote("卡在哪")).isTrue();
        assertThat(result.hasNote("不存在")).isFalse();
        assertThat(new TransitionResult(SessionState.empty(Stage.CLOSE), null).notes()).isEmpty();
    }

    @Test
    @DisplayName("state_拷贝构造防御外部修改")
    void stateCopiesCollections() {
        Map<String, ChecklistStatus> checklist = new LinkedHashMap<>();
        checklist.put("C1", ChecklistStatus.MENTIONED);
        Set<String> emphasized = new LinkedHashSet<>();
        List<String> promised = new ArrayList<>();
        promised.add("三天内给答复");

        SessionState state = new SessionState(List.of(), Emotion.of(3), checklist, emphasized, promised,
                List.of(), Map.of(), List.of(), Stage.CLOSE);
        checklist.put("C2", ChecklistStatus.MENTIONED);
        promised.add("别的");

        assertThat(state.checklist()).containsOnlyKeys("C1");
        assertThat(state.promised()).containsExactly("三天内给答复");
    }
}
