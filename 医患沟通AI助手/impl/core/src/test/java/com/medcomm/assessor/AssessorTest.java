package com.medcomm.assessor;

import static org.assertj.core.api.Assertions.assertThat;

import com.medcomm.content.Checklist;
import com.medcomm.session.ChecklistStatus;
import com.medcomm.session.Emotion;
import com.medcomm.session.SessionState;
import com.medcomm.session.Transcript;
import com.medcomm.support.JudgeType;
import com.medcomm.support.Stage;
import com.medcomm.testing.TestContent;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.Set;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;

/** 评分报告：三条线 + 三栏 + 生硬五项。断言的是"报了什么"，不是"打了多少分"。 */
class AssessorTest {

    private final Assessor assessor = new Assessor();
    private final Checklist checklist = TestContent.real().checklist();

    private static Transcript script() {
        return Transcript.empty()
                .append(Transcript.Entry.doctor(1, "这是规定", JudgeType.EVASIVE, List.of(), 4)
                        .withBanned(List.of("B-12")))
                .append(Transcript.Entry.patient(1, "你凭什么这么说", List.of(), 4))
                .append(Transcript.Entry.doctor(2, "死亡风险 3–8%，替代方案有搭桥和保守治疗",
                        JudgeType.GIVING_FACTS, List.of("C3", "C4"), 4))
                .append(Transcript.Entry.patient(2, "你的意思是先做造影？", List.of("复述"), 4));
    }

    private static SessionState state() {
        Map<String, ChecklistStatus> checklistStatus = new LinkedHashMap<>();
        checklistStatus.put("C3", ChecklistStatus.EMPHASIZED);
        checklistStatus.put("C4", ChecklistStatus.MENTIONED);
        return new SessionState(List.of(), Emotion.of(4), checklistStatus, Set.of("C3"), List.of(), List.of(),
                Map.of(), List.of(), Stage.GIVE_FACTS);
    }

    @Test
    @DisplayName("assessor_三条线_禁令覆盖轨迹")
    void threeLines() {
        AssessorReport report = assessor.report(script(), state(), checklist);

        assertThat(report.banned()).hasSize(1);
        assertThat(report.banned().get(0).ruleId()).isEqualTo("B-12");
        assertThat(report.banned().get(0).seq()).isEqualTo(1);
        assertThat(report.zeroBanned()).isFalse();

        assertThat(report.coverage().mentioned()).containsExactly("C3", "C4");
        assertThat(report.coverage().emphasized()).containsExactly("C3");
        assertThat(report.coverage().missing()).containsExactly("C1", "C2", "C5", "C6", "C7", "C8");
        assertThat(report.coverage().rate()).isEqualTo(0.25);

        assertThat(report.trajectory()).hasSize(4);
        assertThat(report.trajectory().get(0).label()).isEqualTo("敷衍");
        assertThat(report.trajectory().get(1).label()).isEqualTo("家属");

        assertThat(report.markers()).containsExactly("复述");
        assertThat(report.notes()).anySatisfy(note -> assertThat(note).contains("命中 1 处"));
        assertThat(report.notes()).anySatisfy(note -> assertThat(note).contains("覆盖线"));
    }

    @Test
    @DisplayName("assessor_空事件流不抛错")
    void emptyTranscript() {
        AssessorReport report = assessor.report(null, null, null);

        assertThat(report.banned()).isEmpty();
        assertThat(report.trajectory()).isEmpty();
        assertThat(report.coverage().total()).isZero();
        assertThat(report.hardness().reasons()).containsExactly("无医生发言");
    }

    @Test
    @DisplayName("hardness_长句书面语判生硬")
    void writtenSentenceIsHard() {
        AssessorReport.HardnessScore score = assessor.hardness(
                "此外，关于手术风险的问题，我们需要综合考虑多方面因素并作出审慎判断。");

        assertThat(score.hard()).isTrue();
        assertThat(score.score()).isGreaterThanOrEqualTo(0.5);
        assertThat(score.reasons()).anySatisfy(reason -> assertThat(reason).contains("句长"));
        assertThat(score.reasons()).anySatisfy(reason -> assertThat(reason).contains("书面连接词"));
    }

    @Test
    @DisplayName("hardness_短句口语判不硬")
    void oralSentenceIsSoft() {
        AssessorReport.HardnessScore score = assessor.hardness("那个，就是说，风险不大，您看行吧");

        assertThat(score.hard()).isFalse();
        assertThat(score.score()).isLessThanOrEqualTo(0.3);
    }

    @Test
    @DisplayName("hardness_空文本")
    void blankText() {
        assertThat(assessor.hardness("  ").reasons()).containsExactly("空文本");
    }

    @Test
    @DisplayName("compare_漏了与多了")
    void compareMissingAndExtra() {
        AssessorReport.Comparison comparison = assessor.compare(
                "这个风险是 3–8%，我明天下午给您书面答复",
                List.of("替代方案有保守和搭桥两种"),
                checklist, "那费用怎么算");

        assertThat(comparison.missing()).anySatisfy(item -> assertThat(item).contains("C4"));
        assertThat(comparison.extra()).anySatisfy(item -> assertThat(item).contains("C3"));
    }

    @Test
    @DisplayName("compare_更好可以为空")
    void betterCanBeEmpty() {
        AssessorReport.Comparison comparison = assessor.compare(
                "我认为我们应该严格按照医院的相关规定和既定流程来处理这件事情。",
                List.of("我认为我们应该按照医院的相关规定和既定流程来处理这件事情。"),
                checklist, "嗯");

        assertThat(comparison.betterIsEmpty()).isTrue();
    }

    @Test
    @DisplayName("compare_五条更好判据可触发")
    void betterDimensions() {
        AssessorReport.Comparison shortAndConcrete = assessor.compare(
                "明天下午三点我调记录给您看",
                List.of("我认为需要就这个风险问题作进一步说明与沟通处理"),
                checklist, "你们什么时候给答复");
        assertThat(shortAndConcrete.better()).anySatisfy(item -> assertThat(item).contains("更短"));
        assertThat(shortAndConcrete.better()).anySatisfy(item -> assertThat(item).contains("更具体"));

        AssessorReport.Comparison quoted = assessor.compare(
                "您刚才说费用怎么算，我现在就去查明细",
                List.of("我们可以再沟通"),
                checklist, "那费用怎么算");
        assertThat(quoted.better()).anySatisfy(item -> assertThat(item).contains("更贴合"));
    }

    @Test
    @DisplayName("compare_无清单时不比对")
    void compareWithoutChecklist() {
        assertThat(assessor.compare("随便说", List.of("随便说"), null, null).betterIsEmpty()).isTrue();
    }

    @Test
    @DisplayName("assessor_报告可叠加三栏")
    void reportWithComparison() {
        AssessorReport report = assessor.report(script(), state(), checklist);
        AssessorReport withComparison = report.withComparison(
                new AssessorReport.Comparison(List.of("C4"), List.of(), List.of()));

        assertThat(withComparison.comparison().missing()).containsExactly("C4");
        assertThat(report.comparison().betterIsEmpty()).isTrue();
    }
}
