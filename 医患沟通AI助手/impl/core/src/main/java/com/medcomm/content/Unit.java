package com.medcomm.content;

import com.fasterxml.jackson.annotation.JsonIgnoreProperties;
import com.medcomm.support.Mode;
import java.util.List;

/**
 * 训练单元。场景即模式：模式是单元的属性，不是学员的开关。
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
        List<BranchScript> branchScripts) {

    public Unit {
        exit = exit == null ? List.of() : List.copyOf(exit);
        roles = roles == null ? List.of() : List.copyOf(roles);
        branchScripts = branchScripts == null ? List.of() : List.copyOf(branchScripts);
    }
}
