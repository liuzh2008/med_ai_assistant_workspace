package com.medcomm.judge;

import com.medcomm.support.Mode;

/**
 * 模式错配：用了另一套模式的话术。
 *
 * <p>不带模式开关，但必须教"察觉升级"——真实场景里没人会告诉你"现在进入模式三了"。
 */
public record Mismatch(Mode usedMode, Mode expectMode, String phrase) {

    public String explain() {
        return "错配：用了" + usedMode.title() + "的话术（" + phrase + "），当前场景是" + expectMode.title();
    }
}
