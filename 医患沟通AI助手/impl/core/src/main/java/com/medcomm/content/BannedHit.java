package com.medcomm.content;

/** 一次禁语命中：哪条规则、哪个组、命中的是规范写法还是变体、原句里的那一小段。 */
public record BannedHit(
        String ruleId,
        String groupCode,
        String groupName,
        String severity,
        String matched,
        String quote) {

    public boolean isPromise() {
        return BannedGroup.PROMISE.equals(groupCode);
    }

    public boolean isCharacterize() {
        return BannedGroup.CHARACTERIZE.equals(groupCode);
    }

    public boolean isAgitate() {
        return BannedGroup.AGITATE.equals(groupCode);
    }
}
