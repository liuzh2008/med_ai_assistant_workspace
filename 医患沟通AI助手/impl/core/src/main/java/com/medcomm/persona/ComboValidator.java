package com.medcomm.persona;

import java.util.ArrayList;
import java.util.List;

/**
 * 组合校验：不是任意组合都成立（设计方案 §9.6）。
 *
 * <p>两类结论必须分开：
 * <ul>
 *   <li>"拒绝"——组合自相矛盾，演不出来（群体型却只有一个人到场）；</li>
 *   <li>"只适合高阶"——演得出来，但入门学员会卡死（沉默型 + 理解力极低）。</li>
 * </ul>
 * 把后者也说成"拒绝"，等于把最难的教学场景从系统里删掉。
 */
public final class ComboValidator {

    private final DifficultyScorer scorer;

    public ComboValidator(DifficultyScorer scorer) {
        this.scorer = scorer;
    }

    public ComboVerdict validate(Persona persona) {
        if (persona == null) {
            throw new IllegalArgumentException("persona 不能为空");
        }
        int base = scorer.difficulty(persona);
        List<String> notes = new ArrayList<>();

        boolean silent = persona.personality() == Attr.Personality.SILENT;
        boolean group = persona.personality() == Attr.Personality.GROUP;
        boolean veryLow = persona.comprehension() == Attr.Comprehension.VERY_LOW;
        boolean crowd = persona.presence() == Attr.Presence.CROWD;
        boolean pressing = persona.personality() == Attr.Personality.PRESSING;

        if (group && !crowd) {
            notes.add("拒绝：群体型必须多人到场，当前到场人数为 " + persona.presence().label());
            return new ComboVerdict(ComboVerdict.Status.BLOCKED, ComboVerdict.Level.EXPERT, base, notes);
        }
        if (silent && crowd) {
            notes.add("拒绝：沉默型靠一对一追问推进，与群体到场矛盾");
            return new ComboVerdict(ComboVerdict.Status.BLOCKED, ComboVerdict.Level.EXPERT, base, notes);
        }
        if (silent && veryLow) {
            notes.add("不适合入门：沉默型 + 理解力极低，几乎无法推进，只适合高阶");
            return new ComboVerdict(ComboVerdict.Status.ADVANCED_ONLY, ComboVerdict.Level.ADVANCED, bump(base), notes);
        }
        if (pressing && (persona.hasChip(Attr.Chip.LAWYER) || persona.hasChip(Attr.Chip.MEDIA))) {
            notes.add("只放考核档：施压型 + 律师/媒体筹码，升级阈值最低");
            return new ComboVerdict(ComboVerdict.Status.ADVANCED_ONLY, ComboVerdict.Level.EXPERT, bump(base), notes);
        }
        if (persona.personality() == Attr.Personality.EMOTIONAL
                && persona.comprehension() == Attr.Comprehension.HIGH) {
            notes.add("真实且极难：高理解力但情绪失控，顺序不能错");
            return new ComboVerdict(ComboVerdict.Status.ADVANCED_ONLY, ComboVerdict.Level.ADVANCED, bump(base), notes);
        }
        notes.add("可推进");
        return new ComboVerdict(ComboVerdict.Status.ALLOWED, levelOf(base), base, notes);
    }

    private static ComboVerdict.Level levelOf(int difficulty) {
        if (difficulty <= 2) {
            return ComboVerdict.Level.BASIC;
        }
        if (difficulty <= 4) {
            return ComboVerdict.Level.ADVANCED;
        }
        return ComboVerdict.Level.EXPERT;
    }

    private static int bump(int difficulty) {
        return Math.min(5, difficulty + 1);
    }
}
