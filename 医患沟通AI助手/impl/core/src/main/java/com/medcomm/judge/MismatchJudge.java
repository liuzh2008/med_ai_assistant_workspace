package com.medcomm.judge;

import com.medcomm.content.ModePhrase;
import com.medcomm.content.ModePhraseSet;
import com.medcomm.support.Mode;
import com.medcomm.support.TextUtil;
import java.util.Optional;

/**
 * 判定策略三：模式适配（T8）。学员没在选模式，所以评的是"适配"。
 *
 * <p>实现方式：每套模式有一组话术指纹，跨模式命中即判错配。这比训练分类模型可靠——
 * 判据是内容里的句子，不是模型权重。
 */
public final class MismatchJudge {

    private final ModePhraseSet phrases;

    public MismatchJudge(ModePhraseSet phrases) {
        this.phrases = phrases;
    }

    public Optional<Mismatch> judge(String text, Mode currentMode) {
        if (TextUtil.isBlank(text) || currentMode == null) {
            return Optional.empty();
        }
        for (ModePhrase candidate : phrases.modes()) {
            if (candidate.mode() == currentMode) {
                continue;
            }
            Optional<String> hit = TextUtil.firstMatch(text, candidate.phrases());
            if (hit.isPresent()) {
                return Optional.of(new Mismatch(candidate.mode(), currentMode, hit.get()));
            }
        }
        return Optional.empty();
    }
}
