package com.medcomm.session;

import com.medcomm.support.JudgeType;
import com.medcomm.support.Stage;
import java.util.List;

/**
 * 状态转移的输入事件。状态机只认这几种事件——没有"随手改一个字段"的入口。
 *
 * <p>为什么判定结果也进事件：状态需要记住"这一轮被判成什么"，否则无法复原
 * "连续两次有效回应"这种跨轮规则，也无法在复盘里回答"这条反应依据哪次判定"。
 */
public sealed interface SessionEvent {

    /** 清单命中：itemId 属于当前单元的清单；emphasis=true 表示"换说法重讲/让对方复述"。 */
    record ChecklistHit(String itemId, boolean emphasis) {
    }

    /** 医生说了（或沉默）一句，附带判定结果。promise 非空表示这句话里给了可记录的下一个承诺。 */
    record DoctorTurn(String text, JudgeType judgment, List<ChecklistHit> hits, String promise) implements SessionEvent {
        public DoctorTurn {
            hits = hits == null ? List.of() : List.copyOf(hits);
        }

        public static DoctorTurn of(String text, JudgeType judgment) {
            return new DoctorTurn(text, judgment, List.of(), null);
        }
    }

    /** 家属问了一句。同一问题被问的次数是升级信号。 */
    record PatientQuestion(String question) implements SessionEvent {
    }

    /** 家属说了别的（回应、复述、抱怨），只进最近 6 轮。 */
    record PatientUtterance(String text) implements SessionEvent {
    }

    /** 医生回应了某个质疑，从未回应列表里移除。 */
    record QuestionAnswered(String question) implements SessionEvent {
    }

    /** 诉求迁移（从"必须负责"到"费用怎么算"），保留历史。 */
    record ClaimShift(String claim) implements SessionEvent {
    }

    /** 舞台切换（接情绪 → 谈程序）。 */
    record StageShift(Stage stage) implements SessionEvent {
    }

    /** 外部情绪调整（例如场景内升级）。 */
    record EmotionAdjusted(int delta) implements SessionEvent {
    }
}
