package com.medcomm.persona;

import com.fasterxml.jackson.annotation.JsonIgnoreProperties;
import java.util.List;

/**
 * 家属组：真实纠纷现场从来不是一个人。
 *
 * <p>两个关系参数是本模型的重点：谁是决策人、谁在暗中主导——常常不是同一个人。
 * 明面上儿子在谈，实际是女儿决定要不要闹。
 */
@JsonIgnoreProperties(ignoreUnknown = true)
public record PersonaGroup(
        String id,
        String name,
        List<String> members,
        String decisionMaker,
        String hiddenLeader,
        String note) {

    public PersonaGroup {
        members = members == null ? List.of() : List.copyOf(members);
    }

    public boolean hasHiddenLeader() {
        return hiddenLeader != null && !hiddenLeader.isBlank() && !hiddenLeader.equals(decisionMaker);
    }
}
