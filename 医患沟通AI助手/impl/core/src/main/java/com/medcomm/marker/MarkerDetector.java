package com.medcomm.marker;

import com.medcomm.support.TextUtil;
import java.util.ArrayList;
import java.util.Comparator;
import java.util.List;
import java.util.Optional;

/**
 * 理解标记识别（T9 / T10 周期）。只跑在家属台词上——这是 v0.1 最大的一处语义错误：
 * 把它当成医生的话来判。
 *
 * <p>判据全部是语言行为，不判态度：
 * <ul>
 *   <li>复述：把医生的话搬回来（"你的意思是……对吗"）；</li>
 *   <li>追问具体：问的是下一步、找谁、多久；</li>
 *   <li>条件化接受：给条件才接受；</li>
 *   <li>攻击对象转移：从"你们这些人"转到"这件事"；</li>
 *   <li>诉求具体化：从"必须负责"转到"费用怎么算"。</li>
 * </ul>
 * 后两条需要上下文，因此 detect 接受上一句；单句调用只跑前三条。
 */
public final class MarkerDetector {

    private static final List<String> RESTATE_PHRASES = List.of(
            "你的意思是", "您是说", "你是说", "也就是说", "我理解的是", "我刚听的是");

    private static final List<String> SPECIFIC_WORDS = List.of(
            "找谁", "接下来", "下一步", "走什么流程", "怎么办", "哪个部门", "多久", "什么时候", "哪儿找");

    private static final List<String> CONDITION_WORDS = List.of("如果", "要是", "只要", "假如");

    private static final List<String> ACCEPT_WORDS = List.of("我认", "接受", "同意", "可以接受", "就算");

    private static final List<String> ATTACK_WORDS = List.of("你们这些人", "你们医生", "你们医院", "你们这些");

    private static final List<String> OBJECT_WORDS = List.of("这件事", "这个手术", "当时", "这个操作", "那一次", "这个事情");

    private static final List<String> ABSTRACT_WORDS = List.of("必须负责", "给个说法", "必须承认", "负责到底", "必须处理");

    private static final List<String> CONCRETE_WORDS = List.of(
            "费用", "多少钱", "怎么算", "几天", "哪天", "几次", "谁签字", "流程", "哪个部门");

    /** 单句识别：只用不需要上下文的三条标记。 */
    public List<MarkerHit> detect(String utterance) {
        return detect(null, utterance);
    }

    /** 带上下文识别：多加"攻击对象转移""诉求具体化"两条。 */
    public List<MarkerHit> detect(String previousUtterance, String utterance) {
        List<MarkerHit> hits = new ArrayList<>();
        if (TextUtil.isBlank(utterance)) {
            // 沉默不产生任何标记：可能是放弃，也可能是压着火
            return hits;
        }
        String text = utterance.strip();

        TextUtil.firstMatch(text, RESTATE_PHRASES)
                .ifPresent(form -> hits.add(new MarkerHit(Marker.RESTATE, form)));

        if (isQuestion(text) && TextUtil.firstMatch(text, SPECIFIC_WORDS).isPresent()) {
            hits.add(new MarkerHit(Marker.ASK_SPECIFIC, TextUtil.firstMatch(text, SPECIFIC_WORDS).orElse("")));
        }

        boolean hasCondition = TextUtil.firstMatch(text, CONDITION_WORDS).isPresent();
        Optional<String> accept = TextUtil.firstMatch(text, ACCEPT_WORDS);
        if (hasCondition && accept.isPresent()) {
            hits.add(new MarkerHit(Marker.CONDITIONAL_ACCEPT, accept.get()));
        }

        if (!TextUtil.isBlank(previousUtterance)) {
            String previous = previousUtterance.strip();
            boolean attackedBefore = TextUtil.firstMatch(previous, ATTACK_WORDS).isPresent();
            boolean attacksNow = TextUtil.firstMatch(text, ATTACK_WORDS).isPresent();
            boolean talksAboutObject = TextUtil.firstMatch(text, OBJECT_WORDS).isPresent();
            if (attackedBefore && !attacksNow && talksAboutObject) {
                hits.add(new MarkerHit(Marker.TARGET_SHIFT, TextUtil.firstMatch(text, OBJECT_WORDS).orElse("")));
            }
            boolean abstractBefore = TextUtil.firstMatch(previous, ABSTRACT_WORDS).isPresent();
            Optional<String> concreteNow = TextUtil.firstMatch(text, CONCRETE_WORDS);
            if (abstractBefore && concreteNow.isPresent()) {
                hits.add(new MarkerHit(Marker.CLAIM_CONCRETIZE, concreteNow.get()));
            }
        }

        hits.sort(Comparator.comparingInt((MarkerHit hit) -> hit.marker().weight()).reversed());
        return List.copyOf(hits);
    }

    public boolean isUnderstood(String utterance) {
        return !detect(utterance).isEmpty();
    }

    private static boolean isQuestion(String text) {
        return text.contains("？") || text.contains("?") || text.contains("吗")
                || TextUtil.firstMatch(text, List.of("谁", "哪", "怎么", "多少", "多久", "什么时候")).isPresent();
    }
}
