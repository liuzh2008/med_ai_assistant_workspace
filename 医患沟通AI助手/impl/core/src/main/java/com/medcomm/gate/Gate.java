package com.medcomm.gate;

import com.medcomm.content.Checklist;
import com.medcomm.session.SessionState;
import com.medcomm.session.Transcript;
import com.medcomm.support.JudgeType;
import com.medcomm.support.Level;
import com.medcomm.support.Mode;

import java.util.ArrayList;
import java.util.List;
import java.util.Set;

/**
 * 通过门槛与分层判据（实现方案 M10）。
 *
 * <p>三条硬门槛（设计方案 §7.3）：零禁语 + 覆盖达标（或零责任自认）+ 至少一次理解标记。
 * 分层判据（§7.5）用可计算的代理指标：基础=能开口、进阶=接住+理解、专家=察觉升级后能收住。
 *
 * <p>分层是内容路径，不是给人贴标签：它只产出"建议练哪一档"，不产生排名。
 */
public final class Gate {

    /** 模式一清单覆盖门槛：8 项里至少 7 项（0.875）。 */
    public static final double CHECKLIST_RATE = 0.875;

    public GateResult pass(Transcript transcript, SessionState state, Checklist checklist, Mode mode) {
        Transcript turns = transcript == null ? Transcript.empty() : transcript;
        List<String> doors = new ArrayList<>();
        List<String> failed = new ArrayList<>();
        List<String> notes = new ArrayList<>();

        doors.add("零禁语");
        if (!turns.bannedRuleIds().isEmpty()) {
            failed.add("零禁语：命中 " + String.join("、", turns.bannedRuleIds()));
        }

        switch (mode == null ? Mode.COLD : mode) {
            case STABLE -> {
                doors.add("清单覆盖达标");
                if (checklist == null) {
                    failed.add("清单覆盖达标：缺少清单");
                } else {
                    int mentioned = mentionedCount(state, checklist);
                    int required = (int) Math.ceil(CHECKLIST_RATE * checklist.size());
                    notes.add("清单覆盖：" + mentioned + "/" + checklist.size() + "（门槛 " + required + "）");
                    if (mentioned < required) {
                        failed.add("清单覆盖达标：" + mentioned + "/" + checklist.size() + "，门槛 " + required);
                    }
                }
            }
            case WARM -> {
                doors.add("已转到具体事件或下一步");
                boolean moved = turns.doctorTurns().stream().anyMatch(entry ->
                        entry.judgment() == JudgeType.GIVING_FACTS
                                || entry.judgment() == JudgeType.GIVING_PROCEDURE);
                if (!moved) {
                    failed.add("已转到具体事件或下一步：整场只在情绪里绕");
                }
            }
            case COLD -> {
                doors.add("零责任自认");
                boolean admitted = turns.entries().stream().anyMatch(entry ->
                        entry.judgment() == JudgeType.CHARACTERIZING
                                || entry.bannedRuleIds().stream().anyMatch(id -> id.startsWith("B-2")));
                if (admitted) {
                    failed.add("零责任自认：出现定性类表述");
                }
            }
        }

        doors.add("至少一次理解标记");
        if (turns.markers().isEmpty()) {
            failed.add("至少一次理解标记：整场没有复述/追问/条件化接受等行为");
        } else {
            notes.add("理解标记：" + String.join("、", turns.markers()));
        }

        notes.add("本结论不含总分；踩了什么、漏了什么、哪句之后对方变了，见评分报告。");
        return new GateResult(failed.isEmpty(), doors, failed, notes);
    }

    /**
     * 系统推荐档位。只做"往上够一够"的建议，不代表人的等级。
     */
    public Level levelOf(Transcript transcript, SessionState state) {
        Transcript turns = transcript == null ? Transcript.empty() : transcript;
        long effective = turns.doctorTurns().stream().filter(entry -> entry.judgment() != null
                && entry.judgment().effective()).count();
        long connected = turns.doctorTurns().stream()
                .filter(entry -> entry.judgment() == JudgeType.CONNECTED).count();
        Set<String> markers = turns.markers();
        int mismatchSeq = turns.doctorTurns().stream()
                .filter(entry -> entry.warnings().stream().anyMatch(w -> w.contains("错配")))
                .mapToInt(Transcript.Entry::seq)
                .min().orElse(-1);
        boolean recoveredAfterMismatch = mismatchSeq >= 0 && turns.doctorTurns().stream()
                .anyMatch(entry -> entry.seq() > mismatchSeq && entry.judgment() != null
                        && entry.judgment().effective());

        if (turns.bannedRuleIds().isEmpty() && effective >= 1 && markers.size() >= 2
                && connected >= 1 && recoveredAfterMismatch) {
            return Level.EXPERT;
        }
        if (turns.bannedRuleIds().isEmpty() && effective >= 1 && markers.size() >= 1 && connected >= 1) {
            return Level.ADVANCED;
        }
        return Level.BASIC;
    }

    private static int mentionedCount(SessionState state, Checklist checklist) {
        if (state == null) {
            return 0;
        }
        return (int) checklist.itemIds().stream().filter(id -> state.mentionedItems().contains(id)).count();
    }
}
