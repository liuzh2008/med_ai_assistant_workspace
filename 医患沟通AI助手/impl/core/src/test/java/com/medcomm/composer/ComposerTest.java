package com.medcomm.composer;

import static org.assertj.core.api.Assertions.assertThat;

import com.medcomm.content.ContentRepository;
import com.medcomm.guard.Downgrade;
import com.medcomm.guard.Guard;
import com.medcomm.persona.Persona;
import com.medcomm.persona.PersonaTrimmer;
import com.medcomm.persona.TrimmedPersona;
import com.medcomm.session.Emotion;
import com.medcomm.session.SessionState;
import com.medcomm.support.HintLevel;
import com.medcomm.support.Mode;
import com.medcomm.support.Stage;
import com.medcomm.testing.TestContent;
import java.util.List;
import java.util.Map;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;

/** Composer：素材注入、指回素材 id、Guard 否决、降级兜底。 */
class ComposerTest {

    private final ContentRepository content = TestContent.real();
    private final Guard guard = new Guard(content.banned(), content.facts());

    private static TrimmedPersona persona(ContentRepository content) {
        Persona daughter = content.persona("P-02").orElseThrow();
        return PersonaTrimmer.from(content.personas()).trim(daughter, Stage.ACKNOWLEDGE_EMOTION);
    }

    private static ComposeRequest request(ContentRepository content) {
        SessionState state = new SessionState(List.of("态度"), Emotion.of(4), Map.of(), java.util.Set.of(),
                List.of(), List.of(), Map.of(), List.of(), Stage.ACKNOWLEDGE_EMOTION);
        return new ComposeRequest(Mode.WARM, Stage.ACKNOWLEDGE_EMOTION, "态度", persona(content), state,
                HintLevel.NOVICE, 3);
    }

    private static LlmClient stub(String response) {
        return request -> new LlmClient.Response(response, "stub");
    }

    private static String json(String... textsAndIds) {
        StringBuilder sb = new StringBuilder("{\"suggestions\":[");
        for (int i = 0; i < textsAndIds.length; i += 2) {
            if (i > 0) {
                sb.append(",");
            }
            sb.append("{\"text\":\"").append(textsAndIds[i]).append("\",\"sourceId\":\"")
                    .append(textsAndIds[i + 1]).append("\",\"risk\":\"low\"}");
        }
        return sb.append("]}").toString();
    }

    @Test
    @DisplayName("composer_合法建议_指回素材并通过校验")
    void validSuggestionAccepted() {
        Composer composer = new Composer(content,
                stub(json("您刚才那句话，是觉得我们没把您当回事，对吗？", "M2-CONN-01")), guard);

        ComposeResult result = composer.compose(request(content));

        assertThat(result.suggestions()).hasSize(1);
        Suggestion suggestion = result.suggestions().get(0);
        assertThat(suggestion.source().id()).isEqualTo("M2-CONN-01");
        assertThat(suggestion.source().type()).isEqualTo("card");
        assertThat(suggestion.source().level()).isEqualTo("B");
        assertThat(suggestion.guard().passed()).isTrue();
        assertThat(result.downgradeKind()).isEqualTo(Downgrade.NONE);
        assertThat(result.rejected()).isEmpty();
    }

    @Test
    @DisplayName("composer_素材外引用_丢弃")
    void outsideMaterialRejected() {
        Composer composer = new Composer(content,
                stub(json("这是我自己编的一句话", "X-999")), guard);

        ComposeResult result = composer.compose(request(content));

        assertThat(result.suggestions()).isEmpty();
        assertThat(result.rejected()).anySatisfy(reason -> assertThat(reason).contains("素材外引用"));
        assertThat(result.downgradeKind()).isEqualTo(Downgrade.HINT);
        assertThat(result.downgrade().text()).isNotBlank();
    }

    @Test
    @DisplayName("composer_禁语建议_被Guard丢弃并降级")
    void bannedSuggestionRejected() {
        Composer composer = new Composer(content,
                stub(json("您放心，这个没问题", "M2-CONN-01")), guard);

        ComposeResult result = composer.compose(request(content));

        assertThat(result.suggestions()).isEmpty();
        assertThat(result.rejected()).anySatisfy(reason -> assertThat(reason).contains("校验未过（B-"));
        assertThat(result.downgradeKind()).isEqualTo(Downgrade.HINT);
    }

    @Test
    @DisplayName("composer_模型不可用_降级不空屏")
    void llmFailureDowngrades() {
        LlmClient broken = request -> {
            throw new LlmClient.LlmException("连接超时");
        };
        Composer composer = new Composer(content, broken, guard);

        ComposeResult result = composer.compose(request(content));

        assertThat(result.suggestions()).isEmpty();
        assertThat(result.rejected()).anySatisfy(reason -> assertThat(reason).contains("模型调用失败"));
        assertThat(result.downgradeKind()).isEqualTo(Downgrade.HINT);
    }

    @Test
    @DisplayName("composer_输出不是JSON_不崩_降级")
    void malformedOutputDowngrades() {
        Composer composer = new Composer(content, stub("我建议你先共情"), guard);

        ComposeResult result = composer.compose(request(content));

        assertThat(result.suggestions()).isEmpty();
        assertThat(result.rejected()).anySatisfy(reason -> assertThat(reason).contains("不是合法 JSON"));
        assertThat(result.downgradeKind()).isEqualTo(Downgrade.HINT);
    }

    @Test
    @DisplayName("composer_空建议数组_降级并记录")
    void emptySuggestionsDowngrade() {
        Composer composer = new Composer(content, stub("{\"suggestions\":[]}"), guard);

        ComposeResult result = composer.compose(request(content));

        assertThat(result.suggestions()).isEmpty();
        assertThat(result.rejected()).isNotEmpty();
        assertThat(result.downgradeKind()).isEqualTo(Downgrade.HINT);
    }

    @Test
    @DisplayName("composer_最多三条")
    void capsAtThree() {
        // claim 留空：拿到 WARM/接情绪 的全部参考句，候选才有 4 条可选
        ComposeRequest broad = new ComposeRequest(Mode.WARM, Stage.ACKNOWLEDGE_EMOTION, null,
                persona(content), request(content).state(), HintLevel.NOVICE, 3);
        Composer composer = new Composer(content, stub(json(
                "您刚才那句话，是觉得我们没把您当回事，对吗？", "M2-CONN-01",
                "刚才您说到一半我打断了，这是我的问题，您接着说。", "M2-CONN-02",
                "这事换谁都受不了。您先坐下，我不着急走。", "M2-CONN-03",
                "我语气急了，这是我的问题，不是您的问题。", "M2-CONN-04")), guard);

        ComposeResult result = composer.compose(broad);

        assertThat(result.suggestions()).hasSize(3);
        assertThat(result.suggestions()).noneMatch(suggestion -> suggestion.text().contains("M2-CONN-04"));
    }

    @Test
    @DisplayName("composer_五槽位_素材与裁剪都正确注入")
    void slotsContainInjectedMaterialAndTrimmedPersona() {
        Composer composer = new Composer(content, stub(json()), guard);
        PromptSlots slots = composer.buildSlots(request(content));

        assertThat(slots.materialIds()).contains("M2-CONN-01");
        assertThat(slots.materialTypes().get("M2-CONN-01")).isEqualTo("card");
        assertThat(slots.s3Materials()).contains("M2-CONN-01").contains("参考句");
        assertThat(slots.s2Persona()).contains("personality").contains("emotionStart");
        assertThat(slots.s2Persona()).doesNotContain("education");
        assertThat(slots.s5State()).contains("情绪：4").contains("舞台：接情绪");
        assertThat(slots.s4Skills()).contains("命名情绪");
        assertThat(slots.render()).contains("【S2 患方");
        assertThat(slots.render()).doesNotContain("{{S2}}").doesNotContain("{{S3}}");
    }

    @Test
    @DisplayName("composer_模式三带程序话术")
    void coldModeIncludesProcedures() {
        Composer composer = new Composer(content, stub(json()), guard);
        ComposeRequest coldRequest = new ComposeRequest(Mode.COLD, Stage.DISCUSS_PROCEDURE, "要说法",
                PersonaTrimmer.from(content.personas()).trim(content.persona("P-05").orElseThrow(),
                        Stage.DISCUSS_PROCEDURE),
                SessionState.empty(Stage.DISCUSS_PROCEDURE), HintLevel.GUIDED, 3);

        PromptSlots slots = composer.buildSlots(coldRequest);

        assertThat(slots.materialIds()).anySatisfy(id -> assertThat(id).startsWith("P-"));
        assertThat(slots.s3Materials()).contains("程序话术");
    }
}
