package com.medcomm.admin;

import com.medcomm.assessor.AssessorReport;
import com.medcomm.gate.GateResult;
import com.medcomm.persona.Attr;
import com.medcomm.persona.Persona;
import com.medcomm.persona.PersonasAsset;
import com.medcomm.support.Level;

import java.time.Clock;
import java.time.Instant;
import java.util.ArrayList;
import java.util.Collections;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;

/**
 * 管理端（实现方案 M14）：内容审核、画像配置、排课、报告导出、缺口日志。
 *
 * <p>两条克制：
 * <ul>
 *   <li>画像**只暴露三个可调**（理解力 / 情绪起点 / 筹码）——参数一多，教师就不会用；</li>
 *   <li>审核"已通过"必须有签字人——没人签字的"已审"等于没审，这是合规品的底线。</li>
 * </ul>
 * 本实现把状态放在内存里：持久化属于 adapter/store，不在 core。
 */
public final class AdminService {

    private final PersonasAsset personas;
    private final GapLog gapLog;
    private final Clock clock;
    private final Map<String, ReviewRecord> reviews = new LinkedHashMap<>();
    private final List<ScheduleEntry> schedule = Collections.synchronizedList(new ArrayList<>());

    public AdminService(PersonasAsset personas, GapLog gapLog, Clock clock) {
        this.personas = personas;
        this.gapLog = gapLog;
        this.clock = clock == null ? Clock.systemUTC() : clock;
    }

    // ---------- 内容审核 ----------

    public ReviewRecord submitForReview(String assetId, String sourceLevel) {
        requireText(assetId, "assetId");
        ReviewRecord record = new ReviewRecord(assetId, sourceLevel, ReviewStatus.PENDING_LEGAL, null,
                clock.instant());
        reviews.put(assetId, record);
        return record;
    }

    /**
     * 终审。REVIEWED / REJECTED 必须给签字人；PENDING_LEGAL 可以撤回到待审。
     */
    public ReviewRecord review(String assetId, String reviewer, ReviewStatus decision) {
        requireText(assetId, "assetId");
        if (decision == null) {
            throw new IllegalArgumentException("decision 不能为空");
        }
        if (decision == ReviewStatus.REVIEWED || decision == ReviewStatus.REJECTED) {
            requireText(reviewer, "reviewer（终审必须有人签字）");
        }
        ReviewRecord previous = reviews.get(assetId);
        String sourceLevel = previous == null ? null : previous.sourceLevel();
        ReviewRecord record = new ReviewRecord(assetId, sourceLevel, decision, reviewer, clock.instant());
        reviews.put(assetId, record);
        return record;
    }

    public List<ReviewRecord> reviews() {
        synchronized (reviews) {
            return List.copyOf(reviews.values());
        }
    }

    // ---------- 画像配置（只三个可调） ----------

    public Persona adjustPersona(String personaId, Adjustment adjustment) {
        Persona base = personas.persona(personaId)
                .orElseThrow(() -> new IllegalArgumentException("未知画像：" + personaId));
        if (adjustment == null) {
            return base;
        }
        int emotionStart = adjustment.emotionStart() == null ? base.emotionStart() : adjustment.emotionStart();
        if (emotionStart < 1 || emotionStart > 5) {
            throw new IllegalArgumentException("情绪起点必须在 1–5：" + emotionStart);
        }
        Attr.Comprehension comprehension = adjustment.comprehension() == null
                ? base.comprehension() : adjustment.comprehension();
        List<Attr.Chip> chips = adjustment.chips() == null ? base.chips() : List.copyOf(adjustment.chips());
        if (chips.contains(Attr.Chip.NONE) && chips.size() > 1) {
            throw new IllegalArgumentException("筹码不能同时含 NONE 与其他项");
        }
        return new Persona(base.id(), base.name(), base.oneLine(), base.age(), base.gender(), base.relation(),
                base.decisionRole(), base.presence(), base.occupation(), base.urbanRural(), base.economy(),
                base.medicalBackground(), base.education(), comprehension, base.language(), base.hearing(),
                base.literacy(), base.personality(), emotionStart, base.escalateThreshold(), base.easeDifficulty(),
                base.authority(), base.suspicion(), chips, base.disputeHistory(), base.expressionStyle(),
                base.nonNegotiables(), base.difficultyPreview());
    }

    // ---------- 排课 ----------

    public ScheduleEntry schedule(String studentId, String unitId, Level level) {
        requireText(studentId, "studentId");
        requireText(unitId, "unitId");
        ScheduleEntry entry = new ScheduleEntry(studentId, unitId, level == null ? Level.BASIC : level,
                clock.instant());
        schedule.add(entry);
        return entry;
    }

    public List<ScheduleEntry> scheduleEntries() {
        synchronized (schedule) {
            return List.copyOf(schedule);
        }
    }

    // ---------- 缺口日志 ----------

    public List<GapLog.Entry> gaps() {
        return gapLog == null ? List.of() : gapLog.entries();
    }

    // ---------- 报告导出 ----------

    public String exportReport(AssessorReport report, GateResult gate) {
        StringBuilder md = new StringBuilder("# 沟通训练报告（不含总分）\n\n");
        if (report != null) {
            md.append("## 一、禁令线\n");
            if (report.zeroBanned()) {
                md.append("- 零命中\n");
            } else {
                for (AssessorReport.BannedFinding finding : report.banned()) {
                    md.append("- 第 ").append(finding.seq()).append(" 句 ").append(finding.ruleId())
                            .append("：「").append(finding.quote()).append("」\n");
                }
            }
            md.append("\n## 二、覆盖线\n");
            if (report.coverage() != null) {
                md.append("- 强调 ").append(report.coverage().emphasized().size())
                        .append(" 项 / 提过 ").append(report.coverage().mentioned().size())
                        .append(" 项 / 漏 ").append(report.coverage().missing().size()).append(" 项\n");
                if (!report.coverage().missing().isEmpty()) {
                    md.append("- 漏项：").append(String.join("、", report.coverage().missing())).append("\n");
                }
            }
            md.append("\n## 三、轨迹线\n");
            if (!report.trajectory().isEmpty()) {
                md.append("- 情绪 ").append(report.trajectory().get(0).emotionAfter()).append(" → ")
                        .append(report.trajectory().get(report.trajectory().size() - 1).emotionAfter())
                        .append("\n");
            }
            md.append("\n## 四、三栏对比\n");
            AssessorReport.Comparison comparison = report.comparison();
            md.append("- 漏了：").append(emptyAsNone(comparison.missing())).append("\n");
            md.append("- 多了：").append(emptyAsNone(comparison.extra())).append("\n");
            md.append("- 更好：").append(comparison.betterIsEmpty() ? "无（没有更好不硬凑）"
                    : String.join("；", comparison.better())).append("\n");
            md.append("\n## 五、生硬度\n- ").append(report.hardness().score());
            if (!report.hardness().reasons().isEmpty()) {
                md.append("（").append(String.join("；", report.hardness().reasons())).append("）");
            }
            md.append("\n");
        }
        if (gate != null) {
            md.append("\n## 六、考核门槛\n");
            md.append(gate.pass() ? "- 通过：三条硬门槛同时满足\n" : "- 未通过\n");
            for (String failed : gate.failedDoors()) {
                md.append("  - ").append(failed).append("\n");
            }
            for (String note : gate.notes()) {
                md.append("  - ").append(note).append("\n");
            }
        }
        md.append("\n> 本报告只报命中，不给总分；判断留给教师。\n");
        return md.toString();
    }

    private static String emptyAsNone(List<String> values) {
        return values == null || values.isEmpty() ? "无" : String.join("、", values);
    }

    private static void requireText(String value, String field) {
        if (value == null || value.isBlank()) {
            throw new IllegalArgumentException(field + " 不能为空");
        }
    }

    public enum ReviewStatus {
        DRAFT("草稿"), PENDING_LEGAL("待法务终审"), REVIEWED("已终审"), REJECTED("已驳回");

        private final String label;

        ReviewStatus(String label) {
            this.label = label;
        }

        public String label() {
            return label;
        }
    }

    public record ReviewRecord(String assetId, String sourceLevel, ReviewStatus status, String reviewer, Instant at) {
    }

    /** 只允许三个可调；其余参数折叠为高级设置，改不了。 */
    public record Adjustment(Attr.Comprehension comprehension, Integer emotionStart, List<Attr.Chip> chips) {
    }

    public record ScheduleEntry(String studentId, String unitId, Level level, Instant at) {
    }
}
