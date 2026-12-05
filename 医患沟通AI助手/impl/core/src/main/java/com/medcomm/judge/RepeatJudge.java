package com.medcomm.judge;

import com.medcomm.support.TextUtil;

/**
 * 判定策略二：区分"换说法强调"与"复读"（T7）。
 *
 * <p>判据只有两条，都可计算：
 * <ul>
 *   <li>相邻两轮措辞高度相似（≥ 阈值）→ 复读，记"原地打转"，**不**升级；</li>
 *   <li>同一清单项被讲第二次且措辞不同 → 强调，升级为"强调过"。</li>
 * </ul>
 * 阈值是可调参数：调它等于改"多像才算复读"，所以它显式暴露，不藏在实现里。
 */
public final class RepeatJudge {

    /** 相似度高于等于此值即视为同一句话（复读）。 */
    public static final double PARROT_THRESHOLD = 0.85;

    private final double parrotThreshold;

    public RepeatJudge() {
        this(PARROT_THRESHOLD);
    }

    public RepeatJudge(double parrotThreshold) {
        this.parrotThreshold = parrotThreshold;
    }

    public Repeat judge(String previousText, String currentText, String itemId) {
        return judge(previousText, currentText, itemId, itemId);
    }

    public Repeat judge(String previousText, String currentText, String currentItemId, String previousItemId) {
        if (TextUtil.isBlank(previousText) || TextUtil.isBlank(currentText)) {
            return Repeat.none(0.0);
        }
        double similarity = TextUtil.similarity(previousText, currentText);
        if (similarity >= parrotThreshold) {
            return new Repeat(RepeatKind.PARROTING, currentItemId, similarity);
        }
        boolean sameItem = currentItemId != null && !currentItemId.isBlank()
                && currentItemId.equals(previousItemId);
        if (sameItem) {
            return new Repeat(RepeatKind.EMPHASIS, currentItemId, similarity);
        }
        return Repeat.none(similarity);
    }

    public double threshold() {
        return parrotThreshold;
    }
}
