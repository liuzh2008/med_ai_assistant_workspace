package com.medcomm.content;

import com.fasterxml.jackson.annotation.JsonIgnoreProperties;
import java.util.List;
import java.util.Optional;

/**
 * 台词锚点库 + "判定→锚点"映射。
 *
 * <p>映射写在内容里而不是代码里：换一句升级台词、调一次锚点，不该改代码。
 */
@JsonIgnoreProperties(ignoreUnknown = true)
public record ReactorLineLibrary(
        List<ReactorLine> anchors,
        java.util.Map<String, String> judgmentMap,
        String openingAnchor) {

    public ReactorLineLibrary {
        anchors = anchors == null ? List.of() : List.copyOf(anchors);
        judgmentMap = judgmentMap == null ? java.util.Map.of() : java.util.Map.copyOf(judgmentMap);
    }

    public Optional<ReactorLine> anchor(String id) {
        return anchors.stream().filter(a -> a.id().equals(id)).findFirst();
    }

    public List<ReactorLine> inGroup(String group) {
        return anchors.stream().filter(a -> a.group().equals(group)).toList();
    }

    /** 按判定类型的枚举名取锚点（如 EVASIVE → escalate-2）。 */
    public Optional<ReactorLine> anchorFor(String judgmentName) {
        return Optional.ofNullable(judgmentMap.get(judgmentName)).flatMap(this::anchor);
    }

    public Optional<ReactorLine> opening() {
        return anchor(openingAnchor);
    }
}
