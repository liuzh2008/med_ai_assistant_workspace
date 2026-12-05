package com.medcomm.safety;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

import com.medcomm.testing.TestContent;
import java.time.Clock;
import java.time.Instant;
import java.time.ZoneOffset;
import java.util.LinkedHashMap;
import java.util.Map;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;

/** 情绪安全与零患者数据：退出不需要理由，事后支持不能是空话。 */
class SafetyTest {

    private final Safety safety = new Safety(TestContent.real().units(),
            Clock.fixed(Instant.parse("2026-12-05T10:00:00Z"), ZoneOffset.UTC));

    @Test
    @DisplayName("safety_敏感场景_事前提示与事后支持齐全")
    void sensitiveUnitHasBriefing() {
        Safety.Plan plan = safety.guardEnter("U2");

        assertThat(plan.sensitive()).isTrue();
        assertThat(plan.beforePrompts()).isNotEmpty();
        assertThat(plan.exitInstruction()).contains("退出");
        assertThat(plan.hasAftercare()).isTrue();
    }

    @Test
    @DisplayName("safety_非敏感场景_不吓人但保留退出")
    void plainUnitHasExitOnly() {
        Safety.Plan plan = safety.guardEnter("U1");

        assertThat(plan.sensitive()).isFalse();
        assertThat(plan.beforePrompts()).isEmpty();
        assertThat(plan.exitInstruction()).isNotBlank();
    }

    @Test
    @DisplayName("safety_退出_带事后支持")
    void exitCarriesAftercare() {
        Safety.Exit exit = safety.exit("U3", "s-1", "不想继续");

        assertThat(exit.reason()).isEqualTo("不想继续");
        assertThat(exit.hasAftercare()).isTrue();
        assertThat(exit.at()).isNotNull();
    }

    @Test
    @DisplayName("safety_退出不给理由也不追问")
    void exitWithoutReason() {
        assertThat(safety.exit("U2", "s-1", null).reason()).isEqualTo("未填写");
    }

    @Test
    @DisplayName("safety_未知单元明确报错")
    void unknownUnit() {
        assertThatThrownBy(() -> safety.guardEnter("U9")).isInstanceOf(IllegalArgumentException.class);
    }

    @Test
    @DisplayName("safety_零患者数据_字段名与号码都能查出来")
    void piiDetection() {
        Map<String, String> payload = new LinkedHashMap<>();
        payload.put("患者姓名", "王某某");
        payload.put("备注", "身份证 510101195001011234");
        payload.put("联系电话", "13800138000");

        assertThat(Safety.piiViolations(payload))
                .anySatisfy(v -> assertThat(v).contains("患者姓名"))
                .anySatisfy(v -> assertThat(v).contains("身份证"))
                .anySatisfy(v -> assertThat(v).contains("手机"));
    }

    @Test
    @DisplayName("safety_干净负载零违规")
    void cleanPayload() {
        assertThat(Safety.piiViolations(Map.of("情绪", "4", "判定", "敷衍"))).isEmpty();
        assertThat(Safety.piiViolations(null)).isEmpty();
    }
}
