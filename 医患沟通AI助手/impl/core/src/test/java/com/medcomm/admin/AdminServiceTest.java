package com.medcomm.admin;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

import com.medcomm.assessor.AssessorReport;
import com.medcomm.gate.GateResult;
import com.medcomm.persona.Attr;
import com.medcomm.persona.Persona;
import com.medcomm.support.Level;
import com.medcomm.testing.MutableClock;
import com.medcomm.testing.TestContent;
import java.time.Instant;
import java.util.List;
import java.util.Map;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;

/** 管理端：审核必须有人签字，画像只暴露三个旋钮。 */
class AdminServiceTest {

    private final MutableClock clock = new MutableClock(Instant.parse("2026-12-05T10:00:00Z"));
    private final GapLog gapLog = new GapLog(clock);
    private final AdminService admin = new AdminService(TestContent.real().personas(), gapLog, clock);

    @Test
    @DisplayName("admin_提交待审与终审签字")
    void reviewWorkflow() {
        AdminService.ReviewRecord submitted = admin.submitForReview("P-01", "A");
        assertThat(submitted.status()).isEqualTo(AdminService.ReviewStatus.PENDING_LEGAL);
        assertThat(submitted.reviewer()).isNull();

        AdminService.ReviewRecord reviewed = admin.review("P-01", "法务-张", AdminService.ReviewStatus.REVIEWED);
        assertThat(reviewed.status()).isEqualTo(AdminService.ReviewStatus.REVIEWED);
        assertThat(reviewed.reviewer()).isEqualTo("法务-张");
        assertThat(admin.reviews()).hasSize(1);
    }

    @Test
    @DisplayName("admin_已终审没有签字人_拒绝")
    void reviewedRequiresReviewer() {
        assertThatThrownBy(() -> admin.review("P-01", "  ", AdminService.ReviewStatus.REVIEWED))
                .isInstanceOf(IllegalArgumentException.class)
                .hasMessageContaining("reviewer");
        assertThatThrownBy(() -> admin.review("P-01", null, AdminService.ReviewStatus.REJECTED))
                .isInstanceOf(IllegalArgumentException.class);
    }

    @Test
    @DisplayName("admin_待法务阶段可以没有签字人")
    void pendingLegalNeedsNoReviewer() {
        AdminService.ReviewRecord record = admin.review("P-02", null, AdminService.ReviewStatus.PENDING_LEGAL);
        assertThat(record.status()).isEqualTo(AdminService.ReviewStatus.PENDING_LEGAL);
    }

    @Test
    @DisplayName("admin_画像只改三个可调项")
    void adjustOnlyThreeKnobs() {
        Persona before = TestContent.real().persona("P-06").orElseThrow();
        Persona adjusted = admin.adjustPersona("P-06",
                new AdminService.Adjustment(Attr.Comprehension.MEDIUM, 4, List.of(Attr.Chip.LAWYER)));

        assertThat(adjusted.comprehension()).isEqualTo(Attr.Comprehension.MEDIUM);
        assertThat(adjusted.emotionStart()).isEqualTo(4);
        assertThat(adjusted.chips()).containsExactly(Attr.Chip.LAWYER);
        // 其余参数原样保留：年龄、性格、教育程度都不在可调范围
        assertThat(adjusted.age()).isEqualTo(before.age());
        assertThat(adjusted.personality()).isEqualTo(before.personality());
        assertThat(adjusted.education()).isEqualTo(before.education());
        assertThat(adjusted.id()).isEqualTo(before.id());
    }

    @Test
    @DisplayName("admin_画像参数非法被拒绝")
    void adjustValidation() {
        assertThatThrownBy(() -> admin.adjustPersona("P-99", null))
                .isInstanceOf(IllegalArgumentException.class);
        assertThatThrownBy(() -> admin.adjustPersona("P-01",
                new AdminService.Adjustment(null, 9, null)))
                .isInstanceOf(IllegalArgumentException.class);
        assertThatThrownBy(() -> admin.adjustPersona("P-01",
                new AdminService.Adjustment(null, null, List.of(Attr.Chip.NONE, Attr.Chip.LAWYER))))
                .isInstanceOf(IllegalArgumentException.class);
    }

    @Test
    @DisplayName("admin_排课与缺口查看")
    void scheduleAndGaps() {
        AdminService.ScheduleEntry entry = admin.schedule("stu-1", "U3", Level.ADVANCED);
        assertThat(entry.level()).isEqualTo(Level.ADVANCED);
        assertThat(admin.scheduleEntries()).hasSize(1);

        gapLog.record(3, "reactor_miss", "无锚点", "这是规定");
        assertThat(admin.gaps()).hasSize(1);
        assertThat(gapLog.byKind("reactor_miss")).hasSize(1);
    }

    @Test
    @DisplayName("admin_排课缺参数被拒绝")
    void scheduleValidation() {
        assertThatThrownBy(() -> admin.schedule("", "U3", Level.BASIC))
                .isInstanceOf(IllegalArgumentException.class);
        assertThatThrownBy(() -> admin.schedule("stu-1", " ", Level.BASIC))
                .isInstanceOf(IllegalArgumentException.class);
    }

    @Test
    @DisplayName("admin_报告导出_不含总分且三栏可空")
    void exportReport() {
        AssessorReport report = new AssessorReport(
                List.of(),
                new AssessorReport.Coverage(List.of("C3"), List.of("C3"), List.of("C4")),
                List.of(),
                List.of(),
                new AssessorReport.HardnessScore(0.55, List.of("句长 42 字（口语基准 15–20 字）")),
                AssessorReport.Comparison.empty(),
                List.of("禁令线：零命中"));
        GateResult gate = new GateResult(false, List.of("零禁语"), List.of("清单覆盖达标：6/8，门槛 7"),
                List.of("本结论不含总分；踩了什么、漏了什么、哪句之后对方变了，见评分报告。"));

        String markdown = admin.exportReport(report, gate);

        assertThat(markdown).contains("不含总分", "## 一、禁令线", "漏项", "更好：无", "未通过", "0.55");
    }
}
