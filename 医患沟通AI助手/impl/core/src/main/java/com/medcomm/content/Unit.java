package com.medcomm.content;

import com.fasterxml.jackson.annotation.JsonIgnoreProperties;
import com.medcomm.support.Mode;
import java.util.List;

/**
 * 训练单元。场景即模式：模式是单元的属性，不是学员的开关。
 *
 * <p>safety 是情绪安全的**内容侧**声明：哪些单元含死亡/夭折情节、事前提示说什么、
 * 事后找谁。它不是合规装饰——死亡场景会触发学员自身经历。
 */
@JsonIgnoreProperties(ignoreUnknown = true)
public record Unit(
        String id,
        String title,
        Mode mode,
        int minutes,
        String entry,
        List<String> exit,
        List<String> roles,
        String checklist,
        List<BranchScript> branchScripts,
        UnitSafety safety) {

    public Unit {
        exit = exit == null ? List.of() : List.copyOf(exit);
        roles = roles == null ? List.of() : List.copyOf(roles);
        branchScripts = branchScripts == null ? List.of() : List.copyOf(branchScripts);
    }

    /**
     * 情绪安全声明。sensitive=true 时 prompts 必须非空（校验器强制），
     * 否则"事前提示"就成了一句空话。
     */
    @JsonIgnoreProperties(ignoreUnknown = true)
    public record UnitSafety(
            boolean sensitive,
            List<String> prompts,
            String exitInstruction,
            String aftercare) {

        public UnitSafety {
            prompts = prompts == null ? List.of() : List.copyOf(prompts);
        }

        public static UnitSafety none() {
            return new UnitSafety(false, List.of(), "随时可以结束本场", "");
        }
    }
}
