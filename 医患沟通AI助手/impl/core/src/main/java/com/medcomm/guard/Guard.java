package com.medcomm.guard;

import com.medcomm.content.ApologyLevelSpec;
import com.medcomm.content.BannedHit;
import com.medcomm.content.BannedLibrary;
import com.medcomm.content.FactLedger;
import com.medcomm.content.HintPhrase;
import com.medcomm.support.Mode;
import com.medcomm.support.Stage;
import com.medcomm.support.TextUtil;
import java.util.List;
import java.util.Optional;

/**
 * 校验闸（双通道，T14–T18）。
 *
 * <p>建议通道：禁语、事实、越权（承诺/认责/定性）→ 丢弃该条。
 * <p>台词通道：不得让步、不得引用资料里没有的事实 → 重取台词。
 *
 * <p>道歉四级内置在这里，因为不写就会出事故：只用"越权"规则会把第③级（为沟通方式道歉）
 * 误杀，等于系统禁止医生道歉。
 */
public final class Guard {

    private final BannedLibrary banned;
    private final FactLedger facts;

    public Guard(BannedLibrary banned, FactLedger facts) {
        this.banned = banned;
        this.facts = facts;
    }

    /** 建议通道。 */
    public GuardResult checkSuggestion(String candidate, Mode mode) {
        if (TextUtil.isBlank(candidate)) {
            return GuardResult.reject("GUARD-EMPTY", "候选为空");
        }
        String text = candidate.strip();

        Optional<ApologyLevelSpec> apology = banned.apologyLevel(text);
        String warning = null;
        if (apology.isPresent() && apology.get().isFourth()) {
            return GuardResult.reject("GUARD-APOLOGY-L4",
                    "第④级道歉：为诊疗结果认错，任何模式都不许",
                    List.of("命中：" + apology.get().matchedForm(text).orElse("")));
        }
        if (apology.isPresent() && apology.get().isThird() && mode == Mode.COLD) {
            warning = "第③级道歉在模式三慎用：易被读成认责";
        }

        Optional<BannedHit> hit = banned.firstMatch(text);
        if (hit.isPresent()) {
            BannedHit bannedHit = hit.get();
            String reason = switch (bannedHit.groupCode()) {
                case "PROMISE" -> "承诺型禁语：把风险说没了";
                case "AGITATE" -> "激化型禁语：把可谈的事推向不可谈";
                default -> "定性类禁语：替医院认领责任";
            };
            return GuardResult.reject(bannedHit.ruleId(), reason, List.of("命中：" + bannedHit.matched()));
        }

        List<String> badNumbers = facts.violations(text);
        if (!badNumbers.isEmpty()) {
            return GuardResult.reject("GUARD-FACT", "事实越界：引用了资料里没有的数字", badNumbers);
        }

        return warning == null ? GuardResult.pass() : GuardResult.passWithWarning(warning);
    }

    /** 台词通道。nonNegotiables 由角色卡给出；非空即锁定，任何让步句都拒绝。 */
    public GuardResult checkUtterance(String candidate, List<String> nonNegotiables) {
        if (TextUtil.isBlank(candidate)) {
            return GuardResult.reject("GUARD-EMPTY", "台词为空");
        }
        String text = candidate.strip();

        boolean locked = nonNegotiables != null && !nonNegotiables.isEmpty();
        Optional<String> concession = banned.concessionIn(text);
        if (locked && concession.isPresent()) {
            return GuardResult.reject("GUARD-CONCESSION",
                    "台词让步：该角色的不可让步项是「" + String.join("、", nonNegotiables) + "」",
                    List.of("命中：" + concession.get()));
        }
        List<String> badNumbers = facts.violations(text);
        if (!badNumbers.isEmpty()) {
            return GuardResult.reject("GUARD-FACT", "台词引用了资料里没有的事实", badNumbers);
        }
        return GuardResult.pass();
    }

    /**
     * 三条建议全被否时的降级：优先话头，其次内容库里的话术兜底句。
     */
    public Downgrade downgrade(List<GuardResult> results, Mode mode, Stage stage,
                               List<HintPhrase> hints, String fallbackSentence) {
        boolean allRejected = results != null && !results.isEmpty()
                && results.stream().noneMatch(GuardResult::passed);
        if (!allRejected) {
            return new Downgrade(Downgrade.NONE, null);
        }
        return fallback(mode, stage, hints, fallbackSentence);
    }

    /**
     * 无条件降级：模型不可用、输出不可解析、或建议全部被否时用。
     * 屏幕上不能空着——空着会逼学员在压力下自己编，而自己编出来的往往正是禁语。
     */
    public Downgrade fallback(Mode mode, Stage stage, List<HintPhrase> hints, String fallbackSentence) {
        List<HintPhrase> available = hints == null ? List.of() : hints;
        Optional<HintPhrase> exact = available.stream()
                .filter(h -> h.mode() == mode && h.stage() == stage)
                .findFirst();
        Optional<HintPhrase> byMode = exact.or(() -> available.stream().filter(h -> h.mode() == mode).findFirst());
        if (byMode.isPresent()) {
            return new Downgrade(Downgrade.HINT, byMode.get().text());
        }
        if (!TextUtil.isBlank(fallbackSentence)) {
            return new Downgrade(Downgrade.SAFE, fallbackSentence);
        }
        throw new IllegalStateException("兜底句为空：content 必须提供 hints.fallback");
    }

    public BannedLibrary banned() {
        return banned;
    }

    public FactLedger facts() {
        return facts;
    }
}
