package com.medcomm.assessor;

import com.medcomm.support.JudgeType;
import java.util.List;

/**
 * 评分报告：三条线（禁令/覆盖/轨迹）+ 三栏对比 + 生硬指标。
 *
 * <p>没有总分，没有"你得了 78 分"。系统只报三件事：你踩了什么、你漏了什么、你哪句之后对方变了。
 */
public record AssessorReport(
        List<BannedFinding> banned,
        Coverage coverage,
        List<TrajectoryPoint> trajectory,
        List<String> markers,
        HardnessScore hardness,
        Comparison comparison,
        List<String> notes) {

    public AssessorReport {
        banned = banned == null ? List.of() : List.copyOf(banned);
        trajectory = trajectory == null ? List.of() : List.copyOf(trajectory);
        markers = markers == null ? List.of() : List.copyOf(markers);
        notes = notes == null ? List.of() : List.copyOf(notes);
    }

    public boolean zeroBanned() {
        return banned.isEmpty();
    }

    public AssessorReport withComparison(Comparison newComparison) {
        return new AssessorReport(banned, coverage, trajectory, markers, hardness, newComparison, notes);
    }

    /** 禁令命中：第几句、哪条规则、原句。 */
    public record BannedFinding(int seq, String ruleId, String quote, JudgeType judgment) {
    }

    /** 覆盖线：提过 / 强调过 / 漏了。 */
    public record Coverage(List<String> mentioned, List<String> emphasized, List<String> missing) {

        public Coverage {
            mentioned = mentioned == null ? List.of() : List.copyOf(mentioned);
            emphasized = emphasized == null ? List.of() : List.copyOf(emphasized);
            missing = missing == null ? List.of() : List.copyOf(missing);
        }

        public int total() {
            return mentioned.size() + missing.size();
        }

        public double rate() {
            int total = total();
            return total == 0 ? 0.0 : (double) mentioned.size() / total;
        }
    }

    /** 轨迹点：每一轮结束时的情绪与该轮判定。 */
    public record TrajectoryPoint(int seq, int emotionAfter, String label) {
    }

    /** 生硬度：五项可计算指标加权，0（口语）～1（生硬）。 */
    public record HardnessScore(double score, List<String> reasons) {

        public HardnessScore {
            reasons = reasons == null ? List.of() : List.copyOf(reasons);
        }

        public boolean hard() {
            return score >= 0.5;
        }
    }

    /**
     * 三栏对比：漏了 / 多了 / 更好。
     *
     * <p>"更好"必须真的可能为空——为安抚学员硬凑一条"你更好"，等于把评分体系变成夸奖机。
     */
    public record Comparison(List<String> missing, List<String> extra, List<String> better) {

        public Comparison {
            missing = missing == null ? List.of() : List.copyOf(missing);
            extra = extra == null ? List.of() : List.copyOf(extra);
            better = better == null ? List.of() : List.copyOf(better);
        }

        public static Comparison empty() {
            return new Comparison(List.of(), List.of(), List.of());
        }

        public boolean betterIsEmpty() {
            return better.isEmpty();
        }
    }
}
