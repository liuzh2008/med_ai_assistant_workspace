package com.medcomm.safety;

import com.medcomm.content.Unit;
import com.medcomm.content.UnitSet;

import java.time.Clock;
import java.time.Instant;
import java.util.ArrayList;
import java.util.List;
import java.util.Map;
import java.util.regex.Pattern;

/**
 * 情绪安全（实现方案 M12）：危险场景事前提示、随时退出、事后支持、训练版零患者数据。
 *
 * <p>这不是合规装饰。死亡场景会触发学员自身经历，产品能不能持续，取决于有没有这层。
 * 另外，训练版必须能证明自己"零患者数据"——所以这里带一个运行期 PII 校验。
 */
public final class Safety {

    private static final Pattern ID_CARD = Pattern.compile("\\d{17}[\\dXx]");
    private static final Pattern MOBILE = Pattern.compile("1[3-9]\\d{9}");
    private static final List<String> PII_KEY_WORDS = List.of("姓名", "身份证", "手机", "电话", "医保", "住院号", "床号");

    private final UnitSet units;
    private final Clock clock;

    public Safety(UnitSet units, Clock clock) {
        this.units = units;
        this.clock = clock == null ? Clock.systemUTC() : clock;
    }

    /** 进入场景前的提示。没有 safety 声明的单元按非敏感处理，但退出提示仍然给。 */
    public Plan guardEnter(String unitId) {
        Unit unit = units.unit(unitId)
                .orElseThrow(() -> new IllegalArgumentException("未知单元：" + unitId));
        Unit.UnitSafety safety = unit.safety() == null ? Unit.UnitSafety.none() : unit.safety();
        return new Plan(unit.id(), safety.sensitive(), safety.prompts(), safety.exitInstruction(),
                safety.aftercare());
    }

    /** 随时退出。退出不需要理由，也不追问。 */
    public Exit exit(String unitId, String sessionId, String reason) {
        Plan plan = guardEnter(unitId);
        return new Exit(sessionId, reason == null ? "未填写" : reason, clock.instant(), plan.aftercare());
    }

    public String aftercare(String unitId) {
        return guardEnter(unitId).aftercare();
    }

    /**
     * 零患者数据的运行期校验：把要写进会话/日志的负载过一遍。
     *
     * <p>只发现不修复——发现即拒绝写入，因为"自动脱敏后再存"本身就是把风险留在链路里。
     */
    public static List<String> piiViolations(Map<String, String> payload) {
        List<String> violations = new ArrayList<>();
        if (payload == null) {
            return violations;
        }
        payload.forEach((key, value) -> {
            for (String word : PII_KEY_WORDS) {
                if (key != null && key.contains(word)) {
                    violations.add("字段名含患者信息：" + key);
                    break;
                }
            }
            if (value == null) {
                return;
            }
            if (ID_CARD.matcher(value).find()) {
                violations.add("字段 " + key + " 的值疑似身份证号");
            }
            if (MOBILE.matcher(value).find()) {
                violations.add("字段 " + key + " 的值疑似手机号");
            }
        });
        return List.copyOf(violations);
    }

    public record Plan(String unitId, boolean sensitive, List<String> beforePrompts, String exitInstruction,
                       String aftercare) {

        public Plan {
            beforePrompts = beforePrompts == null ? List.of() : List.copyOf(beforePrompts);
        }

        public boolean hasAftercare() {
            return aftercare != null && !aftercare.isBlank();
        }
    }

    public record Exit(String sessionId, String reason, Instant at, String aftercare) {

        public boolean hasAftercare() {
            return aftercare != null && !aftercare.isBlank();
        }
    }
}
