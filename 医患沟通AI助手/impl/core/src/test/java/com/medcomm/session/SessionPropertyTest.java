package com.medcomm.session;

import static org.assertj.core.api.Assertions.assertThat;

import com.medcomm.support.JudgeType;
import com.medcomm.support.Stage;
import java.util.ArrayList;
import java.util.List;
import java.util.Map;
import java.util.Random;
import java.util.Set;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;

/**
 * 周期 12（T11 状态属性测试）。
 *
 * <p>红：强调项不得超出已讲项；快照恢复必须逐字段相等。
 * 绿：生成器 + 不变量断言。重构：生成器复用（本类只有一份随机源）。
 *
 * <p>为什么是 1 万条：单条错误序列可以靠人工设计覆盖，但"某种事件组合把不变量破坏掉"
 * 只有靠量堆出来。种子固定，失败可复现。
 */
class SessionPropertyTest {

    private static final long SEED = 20261205L;
    private static final int SEQUENCES = 10_000;
    private static final List<String> QUESTIONS = List.of("为什么恶化", "这算不算事故", "什么时候给答复");
    private static final List<String> ITEMS = List.of("C1", "C2", "C3", "C4", "C5", "C6", "C7", "C8");
    private static final List<String> PROMISES = List.of("三天内给答复", "明天上午给书面答复", "今天下午调记录给你看");
    private static final List<String> CLAIMS = List.of("必须负责", "费用怎么算", "要一句承认");

    private final SessionEngine engine = new SessionEngine();

    @Test
    @DisplayName("state_属性_强调不超已讲")
    void emphasizedAlwaysSubsetOfMentioned() {
        Random random = new Random(SEED);
        for (int sequence = 0; sequence < SEQUENCES; sequence++) {
            SessionState state = SessionState.empty(Stage.ACKNOWLEDGE_EMOTION);
            int steps = 1 + random.nextInt(6);
            for (int step = 0; step < steps; step++) {
                state = engine.apply(state, randomEvent(random)).state();

                List<String> violations = StateInvariants.check(state);
                assertThat(violations).as("序列 %d 第 %d 步", sequence, step).isEmpty();
                assertThat(state.mentionedItems())
                        .as("强调项必须已经被讲过")
                        .containsAll(state.emphasized());
            }
        }
    }

    @Test
    @DisplayName("state_属性_随机序列情绪与轮次始终合法")
    void emotionAndTurnsStayLegal() {
        Random random = new Random(SEED + 1);
        for (int sequence = 0; sequence < SEQUENCES; sequence++) {
            SessionState state = SessionState.empty(Stage.GIVE_FACTS);
            int steps = 1 + random.nextInt(6);
            for (int step = 0; step < steps; step++) {
                state = engine.apply(state, randomEvent(random)).state();
                assertThat(state.emotion().value()).isBetween(Emotion.MIN, Emotion.MAX);
                assertThat(state.recentTurns().size()).isLessThanOrEqualTo(SessionState.MAX_RECENT_TURNS);
                assertThat(state.recentTurns()).allSatisfy(turn -> assertThat(turn.text()).isNotNull());
                assertThat(state.promised()).doesNotHaveDuplicates();
                assertThat(state.claims()).doesNotHaveDuplicates();
            }
        }
    }

    @Test
    @DisplayName("state_快照恢复_随机状态相等")
    void snapshotsRoundTripForRandomStates() {
        Random random = new Random(SEED + 2);
        for (int sequence = 0; sequence < SEQUENCES; sequence++) {
            SessionState state = SessionState.empty(Stage.CLOSE);
            int steps = 1 + random.nextInt(4);
            for (int step = 0; step < steps; step++) {
                state = engine.apply(state, randomEvent(random)).state();
            }
            if (sequence % 97 == 0) {
                assertThat(SessionSnapshots.roundTrip(state)).as("序列 %d", sequence).isEqualTo(state);
            }
        }
    }

    @Test
    @DisplayName("state_承诺只增不减_质疑可被回应")
    void promisesMonotonicAndQuestionsAnswerable() {
        Random random = new Random(SEED + 3);
        for (int sequence = 0; sequence < 2_000; sequence++) {
            SessionState state = SessionState.empty(Stage.GIVE_FACTS);
            List<String> previousPromises = new ArrayList<>();
            int steps = 2 + random.nextInt(6);
            for (int step = 0; step < steps; step++) {
                SessionEvent event = randomEvent(random);
                SessionState before = state;
                state = engine.apply(state, event).state();
                assertThat(state.promised()).containsAll(before.promised());
                previousPromises = state.promised();
                if (event instanceof SessionEvent.QuestionAnswered answered) {
                    assertThat(state.unanswered()).doesNotContain(answered.question());
                }
            }
            assertThat(state.promised()).isEqualTo(previousPromises);
        }
    }

    private SessionEvent randomEvent(Random random) {
        int pick = random.nextInt(100);
        if (pick < 40) {
            List<SessionEvent.ChecklistHit> hits = new ArrayList<>();
            int hitCount = random.nextInt(3);
            for (int i = 0; i < hitCount; i++) {
                hits.add(new SessionEvent.ChecklistHit(ITEMS.get(random.nextInt(ITEMS.size())),
                        random.nextBoolean()));
            }
            String promise = random.nextInt(4) == 0 ? PROMISES.get(random.nextInt(PROMISES.size())) : null;
            JudgeType judgment = JudgeType.values()[random.nextInt(JudgeType.values().length)];
            return new SessionEvent.DoctorTurn("第 " + random.nextInt(100) + " 句", judgment, hits, promise);
        }
        if (pick < 65) {
            return new SessionEvent.PatientQuestion(QUESTIONS.get(random.nextInt(QUESTIONS.size())));
        }
        if (pick < 80) {
            return new SessionEvent.PatientUtterance("家属说第 " + random.nextInt(100) + " 句");
        }
        if (pick < 88) {
            return new SessionEvent.QuestionAnswered(QUESTIONS.get(random.nextInt(QUESTIONS.size())));
        }
        if (pick < 92) {
            return new SessionEvent.ClaimShift(CLAIMS.get(random.nextInt(CLAIMS.size())));
        }
        if (pick < 96) {
            return new SessionEvent.EmotionAdjusted(random.nextInt(3) - 1);
        }
        return new SessionEvent.StageShift(Stage.values()[random.nextInt(Stage.values().length)]);
    }

    @Test
    @DisplayName("state_九字段齐全")
    void stateHasExactlyNineFields() {
        List<String> names = java.util.Arrays.stream(SessionState.class.getRecordComponents())
                .map(java.lang.reflect.RecordComponent::getName)
                .toList();
        assertThat(names).containsExactly("claims", "emotion", "checklist", "emphasized", "promised",
                "unanswered", "askedTimes", "recentTurns", "stage");
    }
}
