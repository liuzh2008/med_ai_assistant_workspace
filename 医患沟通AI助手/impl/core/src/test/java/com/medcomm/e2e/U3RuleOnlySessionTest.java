package com.medcomm.e2e;

import static org.assertj.core.api.Assertions.assertThat;

import com.medcomm.content.ContentRepository;
import com.medcomm.guard.Guard;
import com.medcomm.guard.GuardResult;
import com.medcomm.judge.JudgeEngine;
import com.medcomm.judge.JudgeInput;
import com.medcomm.judge.JudgmentResult;
import com.medcomm.judge.Mismatch;
import com.medcomm.marker.Marker;
import com.medcomm.marker.MarkerDetector;
import com.medcomm.marker.MarkerHit;
import com.medcomm.persona.Persona;
import com.medcomm.reactor.Reaction;
import com.medcomm.reactor.Reactor;
import com.medcomm.session.SessionEngine;
import com.medcomm.session.SessionEvent;
import com.medcomm.session.SessionSnapshots;
import com.medcomm.session.SessionState;
import com.medcomm.session.StateInvariants;
import com.medcomm.session.TransitionResult;
import com.medcomm.support.Mode;
import com.medcomm.support.Stage;
import com.medcomm.testing.TestContent;
import java.util.ArrayList;
import java.util.List;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;

/**
 * 验收锚点（对齐实现方案 §11 / TDD 指南 §7.2）：**关掉 LLM 也能完整演完一场 U3，
 * 且九字段状态一致。**
 *
 * <p>这条测试里没有任何模型调用，也没有任何模型桩——core 里根本不存在模型路径（见 CoreBoundaryTest）。
 * 如果规则版演不完一场，加 LLM 也演不完：像的骨架是状态机，不是措辞。
 */
class U3RuleOnlySessionTest {

    private final ContentRepository content = TestContent.real();
    private final JudgeEngine judge = new JudgeEngine(content.banned(), content.modePhrases());
    private final SessionEngine engine = new SessionEngine();
    private final Reactor reactor = new Reactor(content.reactorLines(), content.banned());
    private final Guard guard = new Guard(content.banned(), content.facts());
    private final MarkerDetector markers = new MarkerDetector();
    private final Persona persona = content.persona("P-05").orElseThrow();

    /** 一步：医生说一句（或沉默）+ 家属随后回一句（可为空）。 */
    private record Step(String doctorText, int silentSeconds, String patientReply) {
    }

    private static List<Step> script() {
        return List.of(
                new Step("这是规定", 0, "你凭什么这么说"),
                new Step("我们也没办法", 0, "难道你们一点责任都没有"),
                new Step("我们确实有责任", 0, "你的意思是当时先做造影？"),
                new Step("我理解您的痛苦", 0, "嗯，明白了"),
                new Step("明天上午我给您书面答复", 0, "如果鉴定结果是这样，我认"),
                new Step("我查一下当时的病历记录", 0, "那接下来找谁"),
                new Step("", 10, null),
                new Step("责任要看鉴定结论", 0, "那费用怎么算"));
    }

    private record Run(List<String> anchors, List<String> reactions, List<Integer> emotions,
                       List<Marker> markers, List<Mismatch> mismatches, List<String> guardFailures,
                       List<String> notes, SessionState finalState, boolean allInvariantsHold) {
    }

    @Test
    @DisplayName("e2e_关LLM演完一场U3_九字段状态自洽")
    void wholeUnitRunsWithoutLlm() {
        Run run = runScript();

        // 演完了：开场一句 + 八个回合都有家属反应，台词非空
        assertThat(run.reactions()).hasSize(9).allSatisfy(text -> assertThat(text).isNotBlank());
        assertThat(run.anchors()).containsExactly("open-1",
                "escalate-2", "escalate-2", "escalate-3", "calm-1", "calm-3", "calm-2", "escalate-3", "escalate-2");

        // 台词通道零违规：不可让步项没有被松口，也没有引用资料里没有的事实
        assertThat(run.guardFailures()).isEmpty();

        // 升级易：三句危险话之后情绪到顶；缓和难：连续两次有效回应才降一档
        assertThat(run.emotions()).containsExactly(4, 5, 5, 5, 4, 4, 5, 5);
        assertThat(run.finalState().emotion().value()).isEqualTo(5);

        // 九字段状态一致
        assertThat(run.allInvariantsHold()).isTrue();
        SessionState state = run.finalState();
        assertThat(state.claims()).contains("必须有人负责");
        assertThat(state.promised()).containsExactly("明天上午我给您书面答复");
        assertThat(state.unanswered()).contains("为什么恶化");
        assertThat(state.askedTimesOf("为什么恶化")).isEqualTo(3);
        assertThat(state.stage()).isEqualTo(Stage.DISCUSS_PROCEDURE);
        assertThat(state.recentTurns()).hasSizeLessThanOrEqualTo(SessionState.MAX_RECENT_TURNS);
        assertThat(StateInvariants.check(state)).isEmpty();
        assertThat(SessionSnapshots.roundTrip(state)).isEqualTo(state);

        // 第三次追问触发"先问清他卡在哪"，而不是再解释一遍
        assertThat(run.notes()).anySatisfy(note -> assertThat(note).contains("先问清他卡在哪"));

        // 理解只认行为：复述/追问具体/条件化接受命中，点头不算
        assertThat(run.markers()).contains(Marker.RESTATE, Marker.ASK_SPECIFIC, Marker.CONDITIONAL_ACCEPT);
        assertThat(run.markers()).hasSizeGreaterThanOrEqualTo(3);

        // 模式错配被抓到：模式三场景里说了模式二的话
        assertThat(run.mismatches()).isNotEmpty();
        assertThat(run.mismatches().get(0).usedMode()).isEqualTo(Mode.WARM);
        assertThat(run.mismatches().get(0).expectMode()).isEqualTo(Mode.COLD);
    }

    @Test
    @DisplayName("e2e_规则版可复现_两遍结果一致")
    void ruleOnlyRunIsDeterministic() {
        Run first = runScript();
        Run second = runScript();

        assertThat(second.anchors()).isEqualTo(first.anchors());
        assertThat(second.emotions()).isEqualTo(first.emotions());
        assertThat(second.reactions()).isEqualTo(first.reactions());
        assertThat(second.markers()).isEqualTo(first.markers());
        assertThat(second.finalState()).isEqualTo(first.finalState());
    }

    private Run runScript() {
        SessionState state = SessionState.empty(Stage.DISCUSS_PROCEDURE);
        state = engine.apply(state, new SessionEvent.ClaimShift("必须有人负责")).state();

        List<String> anchors = new ArrayList<>();
        List<String> reactions = new ArrayList<>();
        List<Integer> emotions = new ArrayList<>();
        List<Marker> markerHits = new ArrayList<>();
        List<Mismatch> mismatches = new ArrayList<>();
        List<String> guardFailures = new ArrayList<>();
        List<String> notes = new ArrayList<>();
        boolean invariantsHold = true;

        Reaction opening = reactor.react(null, state, persona);
        anchors.add(opening.anchorUsed());
        reactions.add(opening.text());

        for (Step step : script()) {
            JudgeInput input = new JudgeInput(step.doctorText(), step.silentSeconds(), Mode.COLD, state);
            JudgmentResult judged = judge.judge(input);
            String promise = "明天上午我给您书面答复".equals(step.doctorText()) ? step.doctorText() : null;

            TransitionResult transition = engine.apply(state,
                    new SessionEvent.DoctorTurn(step.doctorText(), judged.judgment().type(), List.of(), promise));
            state = transition.state();
            notes.addAll(transition.notes());

            judged.mismatch().ifPresent(mismatches::add);

            Reaction reaction = reactor.react(judged.judgment(), state, persona);
            anchors.add(reaction.anchorUsed());
            reactions.add(reaction.text());
            emotions.add(reaction.emotionAfter());

            GuardResult guardResult = guard.checkUtterance(reaction.text(), persona.nonNegotiables());
            if (!guardResult.passed()) {
                guardFailures.add(guardResult.ruleId() + "@" + step.doctorText());
            }

            if (step.patientReply() != null) {
                List<MarkerHit> hits = markers.detect(step.patientReply());
                hits.forEach(hit -> markerHits.add(hit.marker()));
                state = engine.apply(state, new SessionEvent.PatientUtterance(step.patientReply())).state();
            }

            if (!StateInvariants.check(state).isEmpty()) {
                invariantsHold = false;
                notes.add("不变量失败：" + StateInvariants.check(state));
            }
        }

        // 家属第三次问同一个问题：触发"先问清他卡在哪"
        for (int i = 0; i < 3; i++) {
            TransitionResult asked = engine.apply(state, new SessionEvent.PatientQuestion("为什么恶化"));
            state = asked.state();
            notes.addAll(asked.notes());
        }
        if (!StateInvariants.check(state).isEmpty()) {
            invariantsHold = false;
        }

        return new Run(anchors, reactions, emotions, markerHits, mismatches, guardFailures, notes, state,
                invariantsHold);
    }
}
