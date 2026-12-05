package com.medcomm.marker;

import static org.assertj.core.api.Assertions.assertThat;

import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;

/**
 * 周期 9–10（T9 标记识别 / 周期 10 两条反例）。
 *
 * <p>红：复述与追问具体要命中；点头说"明白了"不命中；沉默不命中。
 * 绿：句式规则。重构：规则表化（关键词表即规则表）。
 *
 * <p>两条反例是整个评分体系的地基：把"点头"当理解，等于奖励假懂。
 */
class MarkerDetectorTest {

    private final MarkerDetector detector = new MarkerDetector();

    @Test
    @DisplayName("marker_复述_命中")
    void restateIsDetected() {
        var hits = detector.detect("你的意思是当时先做造影？");

        assertThat(hits).extracting(MarkerHit::marker).contains(Marker.RESTATE);
        assertThat(hits.get(0).quote()).contains("你的意思是");
    }

    @Test
    @DisplayName("marker_追问_命中")
    void followUpQuestionIsDetected() {
        assertThat(detector.detect("那接下来找谁").stream().map(MarkerHit::marker).toList())
                .contains(Marker.ASK_SPECIFIC);
        assertThat(detector.detect("那下一步走什么流程？").stream().map(MarkerHit::marker).toList())
                .contains(Marker.ASK_SPECIFIC);
    }

    @Test
    @DisplayName("marker_点头_不命中")
    void noddingIsNotUnderstanding() {
        assertThat(detector.detect("嗯，明白了")).isEmpty();
        assertThat(detector.detect("哦哦，知道了，谢谢医生")).isEmpty();
        assertThat(detector.detect("好的好的")).isEmpty();
    }

    @Test
    @DisplayName("marker_沉默_不命中")
    void silenceIsNotUnderstanding() {
        assertThat(detector.detect("")).isEmpty();
        assertThat(detector.detect((String) null)).isEmpty();
        assertThat(detector.detect("   ")).isEmpty();
        assertThat(detector.detect(null, null)).isEmpty();
    }

    @Test
    @DisplayName("marker_条件化接受_命中")
    void conditionalAcceptanceIsDetected() {
        assertThat(detector.detect("如果鉴定结果是这样，我认").stream().map(MarkerHit::marker).toList())
                .contains(Marker.CONDITIONAL_ACCEPT);
        assertThat(detector.detect("只要你们写清楚，我可以接受").stream().map(MarkerHit::marker).toList())
                .contains(Marker.CONDITIONAL_ACCEPT);
    }

    @Test
    @DisplayName("marker_攻击对象转移_命中")
    void targetShiftNeedsPreviousAttack() {
        var hits = detector.detect("你们这些人就是不负责任", "这个手术当时是怎么做的");

        assertThat(hits).extracting(MarkerHit::marker).contains(Marker.TARGET_SHIFT);
    }

    @Test
    @DisplayName("marker_仍在骂人_不判对象转移")
    void stillAttackingIsNotShift() {
        var hits = detector.detect("你们这些人就是不负责任", "你们医院就是这么干的");

        assertThat(hits).extracting(MarkerHit::marker).doesNotContain(Marker.TARGET_SHIFT);
    }

    @Test
    @DisplayName("marker_诉求具体化_命中")
    void claimConcretizationNeedsPreviousAbstract() {
        var hits = detector.detect("你们必须负责", "那费用怎么算");

        assertThat(hits).extracting(MarkerHit::marker).contains(Marker.CLAIM_CONCRETIZE);
    }

    @Test
    @DisplayName("marker_无上文_不判需要上下文的两条")
    void contextMarkersRequirePrevious() {
        var hits = detector.detect("这个手术当时是怎么做的");

        assertThat(hits).extracting(MarkerHit::marker)
                .doesNotContain(Marker.TARGET_SHIFT)
                .doesNotContain(Marker.CLAIM_CONCRETIZE);
    }

    @Test
    @DisplayName("marker_按权重排序_复述在前")
    void hitsSortedByWeight() {
        var hits = detector.detect("你的意思是走程序就行？那接下来找谁？");

        assertThat(hits.size()).isGreaterThanOrEqualTo(2);
        assertThat(hits.get(0).marker()).isEqualTo(Marker.RESTATE);
        assertThat(hits.get(1).marker()).isEqualTo(Marker.ASK_SPECIFIC);
    }

    @Test
    @DisplayName("marker_isUnderstood_只认命中")
    void isUnderstoodOnlyWhenHit() {
        assertThat(detector.isUnderstood("嗯，明白了")).isFalse();
        assertThat(detector.isUnderstood("你的意思是先做造影？")).isTrue();
    }
}
