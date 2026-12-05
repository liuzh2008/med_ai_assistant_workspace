package com.medcomm.judge;

import com.medcomm.content.BannedLibrary;
import com.medcomm.content.ModePhraseSet;
import java.util.Optional;

/**
 * 判定引擎门面：一次调用拿到三件事——八类判定、重复类型、模式错配。
 *
 * <p>门面只负责"按顺序问三个策略"，不含任何判定逻辑；拆开仍然可以单独测。
 */
public final class JudgeEngine {

    private final Classifier classifier;
    private final RepeatJudge repeatJudge;
    private final MismatchJudge mismatchJudge;

    public JudgeEngine(BannedLibrary banned, ModePhraseSet phrases) {
        this(new Classifier(banned), new RepeatJudge(), new MismatchJudge(phrases));
    }

    public JudgeEngine(Classifier classifier, RepeatJudge repeatJudge, MismatchJudge mismatchJudge) {
        this.classifier = classifier;
        this.repeatJudge = repeatJudge;
        this.mismatchJudge = mismatchJudge;
    }

    public JudgmentResult judge(JudgeInput input) {
        return judge(input, null, null, null);
    }

    public JudgmentResult judge(JudgeInput input, String previousText, String currentItemId, String previousItemId) {
        Judgment judgment = classifier.judge(input);
        Repeat repeat = repeatJudge.judge(previousText, input == null ? null : input.text(), currentItemId, previousItemId);
        Optional<Mismatch> mismatch = mismatchJudge.judge(input == null ? null : input.text(),
                input == null ? null : input.mode());
        return new JudgmentResult(judgment, repeat, mismatch);
    }

    public Classifier classifier() {
        return classifier;
    }

    public RepeatJudge repeatJudge() {
        return repeatJudge;
    }

    public MismatchJudge mismatchJudge() {
        return mismatchJudge;
    }
}
