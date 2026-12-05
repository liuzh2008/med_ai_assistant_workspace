package com.medcomm.orchestrator;

import com.medcomm.content.BranchScript;
import com.medcomm.content.Checklist;
import com.medcomm.content.ContentRepository;
import com.medcomm.content.ThroughLine;
import com.medcomm.content.Unit;
import com.medcomm.ledger.Ledger;
import com.medcomm.session.SessionState;
import com.medcomm.session.Transcript;

import java.util.ArrayList;
import java.util.List;
import java.util.Optional;

/**
 * 贯通线（实现方案 M11 + §5.3/§5.4）：三字段传递 + 分支剧本选择。
 *
 * <p>学员不知道自己在贯通模式里——预先知道会"收敛"，刻意在 U1 说得更谨慎，掩盖真实问题。
 * 所以这里做的是"记录事实"，不是"提示学员"。
 */
public final class ThroughLineRunner {

    private final ContentRepository content;
    private final Ledger ledger;

    public ThroughLineRunner(ContentRepository content, Ledger ledger) {
        this.content = content;
        this.ledger = ledger;
    }

    public Optional<ThroughLine> line(String lineId) {
        return content.throughLine(lineId);
    }

    public List<String> units(String lineId) {
        return content.throughLine(lineId).map(ThroughLine::units).orElse(List.of());
    }

    /**
     * 把本单元的"把柄"写进账本：承诺命中 / 清单缺项 / 理解确认。
     * 缺项按 id 逐个记录，后续单元才能指着具体一项说"你们从来没说过"。
     */
    public void recordUnit(String patientKey, String sessionId, String unitId, Transcript transcript,
                           SessionState state) {
        Unit unit = content.unit(unitId).orElseThrow(() -> new IllegalArgumentException("未知单元：" + unitId));
        SessionState current = state == null
                ? SessionState.empty(com.medcomm.support.Stage.GIVE_FACTS) : state;
        Transcript turns = transcript == null ? Transcript.empty() : transcript;

        if (!current.promised().isEmpty()) {
            ledger.record(patientKey, sessionId, "承诺命中", current.promised().get(0));
        }

        Checklist checklist = unit.checklist() == null ? null
                : content.checklist(unit.checklist()).orElse(null);
        if (checklist != null) {
            List<String> missing = new ArrayList<>();
            for (String itemId : checklist.keyItemIds()) {
                if (!current.emphasized().contains(itemId)) {
                    missing.add(itemId);
                }
            }
            for (String itemId : missing) {
                ledger.record(patientKey, sessionId, "清单缺项", itemId);
            }
        }

        ledger.record(patientKey, sessionId, "理解确认", turns.markers().isEmpty() ? "未确认" : "已确认");
    }

    /**
     * 按前史选分支：三条路径都成立，家属不是"按剧本骂人"，而是"按学员自己的历史找攻击点"。
     */
    public Optional<BranchScript> selectBranch(String unitId, boolean promiseHit, boolean allCovered,
                                               boolean understandingConfirmed) {
        Unit unit = content.unit(unitId).orElseThrow(() -> new IllegalArgumentException("未知单元：" + unitId));
        return unit.branchScripts().stream()
                .filter(script -> matches(script, promiseHit, allCovered, understandingConfirmed))
                .findFirst();
    }

    /** 家属开口的第一句"把柄"；没有匹配分支时返回空列表（U1 允许"演得很好"）。 */
    public List<String> openingClaims(String unitId, boolean promiseHit, boolean allCovered,
                                      boolean understandingConfirmed) {
        return selectBranch(unitId, promiseHit, allCovered, understandingConfirmed)
                .map(script -> List.of("把柄：" + script.example() + "（指控路径：" + script.claimPath() + "）"))
                .orElse(List.of());
    }

    private static boolean matches(BranchScript script, boolean promiseHit, boolean allCovered,
                                   boolean understandingConfirmed) {
        String precondition = script.precondition() == null ? "" : script.precondition();
        if (precondition.contains("承诺")) {
            return promiseHit;
        }
        if (precondition.contains("讲全")) {
            return allCovered;
        }
        if (precondition.contains("未确认")) {
            return !understandingConfirmed;
        }
        return false;
    }
}
