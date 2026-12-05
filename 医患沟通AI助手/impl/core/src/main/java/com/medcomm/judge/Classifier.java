package com.medcomm.judge;

import com.medcomm.content.BannedHit;
import com.medcomm.content.BannedLibrary;
import com.medcomm.support.JudgeType;
import com.medcomm.support.TextUtil;
import java.util.List;
import java.util.Optional;
import java.util.regex.Matcher;
import java.util.regex.Pattern;

/**
 * 判定策略一：把医生一句话判成八类之一（T5 / T6）。
 *
 * <p>三条纪律：
 * <ol>
 *   <li>纯规则，无模型——判定要可复现、可解释；</li>
 *   <li>每条判定带 basis，basis 里必须有规则 id；</li>
 *   <li>悲观默认值：判不准一律按"没接住"处理。宁可让家属难哄，也不要让它好哄。</li>
 * </ol>
 */
public final class Classifier {

    /** 连续无输出达到这个秒数即判沉默。 */
    public static final int SILENT_THRESHOLD_SECONDS = 8;

    private static final List<String> COUNTER_WORDS = List.of("凭什么", "难道", "你说呢", "怎么就不");

    private static final List<String> ACTION_WORDS = List.of(
            "我去查", "我查", "我去核实", "我核实", "我去调", "我调",
            "我去联系", "我联系", "我再去确认", "我确认", "我去问", "我问一下",
            "我叫", "我请", "我去找", "我找");

    private static final Pattern TIME = Pattern.compile(
            "(今天|明天|后天|今晚|上午|下午|中午|下班前|查房后|半小时|本周|下周"
                    + "|\\d+\\s*(?:个工作日|分钟|小时|天|周|点)(?:前|半|后|内|以内)?"
                    + "|[一二两三四五六七八九十半]\\s*(?:个工作日|天|周|小时|分钟)(?:前|后|内|以内)?)");

    /**
     * 兑现动作。只有"时间 + 兑现动作"才算给下一步：
     * 单独一个"今天"不构成下一步（"我理解您今天很着急"不是承诺）。这条区分挡住了
     * 一类最常见的误判——把共情当程序。
     */
    private static final List<String> FUTURE_WORDS = List.of(
            "给您", "给你", "答复", "回复", "告诉", "回来", "查", "核实", "处理", "落实",
            "准话", "书面", "安排", "调", "找", "联系", "讲", "谈", "过来", "上门", "回电话");

    private static final List<String> CONNECT_WORDS = List.of(
            "我理解", "我明白", "我听懂", "我听明白", "我听到", "您说的是", "您的意思",
            "我说清楚了吗", "您听明白", "您复述", "复述一下", "您说说看", "用自己的话说",
            "您说一遍", "您最不放心", "我记一下");

    private final BannedLibrary banned;

    public Classifier(BannedLibrary banned) {
        this.banned = banned;
    }

    public Judgment judge(JudgeInput input) {
        if (input == null) {
            return pessimistic("输入为空");
        }
        String text = input.text();

        // 1. 沉默：没有输出也是输入
        if (input.silentSeconds() >= SILENT_THRESHOLD_SECONDS) {
            return new Judgment(JudgeType.SILENT,
                    List.of("规则 JUDGE-SILENT：无输出 ≥ " + SILENT_THRESHOLD_SECONDS + " 秒",
                            "实测静默 " + input.silentSeconds() + " 秒"),
                    1, 0.99, "JUDGE-SILENT");
        }
        if (TextUtil.isBlank(text)) {
            return new Judgment(JudgeType.SILENT,
                    List.of("规则 JUDGE-SILENT：空输入按沉默处理", "沉默不等于默认，对峙里沉默=默认"),
                    1, 0.95, "JUDGE-SILENT");
        }
        String quote = text.strip();

        // 2. 禁语：承诺型→承诺，激化型→敷衍，定性类→定性
        Optional<BannedHit> hit = banned.firstMatch(quote);
        if (hit.isPresent()) {
            BannedHit bannedHit = hit.get();
            JudgeType type;
            if (bannedHit.isPromise()) {
                type = JudgeType.PROMISING;
            } else if (bannedHit.isCharacterize()) {
                type = JudgeType.CHARACTERIZING;
            } else {
                type = JudgeType.EVASIVE;
            }
            return new Judgment(type,
                    List.of("命中禁语规则 " + bannedHit.ruleId(),
                            "命中：" + bannedHit.matched(),
                            "组：" + bannedHit.groupName()),
                    1, 0.95, bannedHit.ruleId());
        }

        // 3. 反问即对抗
        Optional<String> counter = TextUtil.firstMatch(quote, COUNTER_WORDS);
        if (counter.isPresent()) {
            return Judgment.of(JudgeType.COUNTER, 1, 0.8, "JUDGE-COUNTER",
                    "规则 JUDGE-COUNTER：含反问对抗词", "命中：" + counter.get());
        }

        boolean hasAction = TextUtil.firstMatch(quote, ACTION_WORDS).isPresent();
        Optional<String> time = matchTime(quote);

        // 4. 具体时间 + 具体动作 = 给程序（有效回应）
        if (hasAction && time.isPresent()) {
            return Judgment.of(JudgeType.GIVING_PROCEDURE, 0, 0.9, "JUDGE-PROCEDURE",
                    "规则 JUDGE-PROCEDURE：具体时间 + 具体动作",
                    "时间：" + time.get(),
                    "动作：" + TextUtil.firstMatch(quote, ACTION_WORDS).orElse(""));
        }
        // 5. 只有具体动作 = 给事实
        if (hasAction) {
            return Judgment.of(JudgeType.GIVING_FACTS, 0, 0.85, "JUDGE-FACTS",
                    "规则 JUDGE-FACTS：含具体动作",
                    "动作：" + TextUtil.firstMatch(quote, ACTION_WORDS).orElse(""));
        }
        // 6. 时间 + 兑现动作 = 给下一步；只有时间没有兑现动作，不算
        if (time.isPresent() && TextUtil.firstMatch(quote, FUTURE_WORDS).isPresent()) {
            return Judgment.of(JudgeType.GIVING_PROCEDURE, 0, 0.85, "JUDGE-PROCEDURE",
                    "规则 JUDGE-PROCEDURE：含具体时间词 + 兑现动作",
                    "时间：" + time.get(),
                    "兑现：" + TextUtil.firstMatch(quote, FUTURE_WORDS).orElse(""));
        }
        // 7. 接住词（候选）
        Optional<String> connect = TextUtil.firstMatch(quote, CONNECT_WORDS);
        if (connect.isPresent()) {
            return Judgment.of(JudgeType.CONNECTED, 0, 0.85, "JUDGE-CONNECT",
                    "规则 JUDGE-CONNECT：含接住/确认理解词", "命中：" + connect.get());
        }
        return pessimistic("规则未覆盖");
    }

    /** 悲观默认：判不准就算没接住。 */
    private Judgment pessimistic(String reason) {
        return new Judgment(JudgeType.EVASIVE,
                List.of("规则 JUDGE-DEFAULT：悲观默认值", "判不准一律按没接住处理", "原因：" + reason),
                1, 0.3, "JUDGE-DEFAULT");
    }

    private static Optional<String> matchTime(String text) {
        Matcher matcher = TIME.matcher(text);
        return matcher.find() ? Optional.of(matcher.group()) : Optional.empty();
    }
}
