package com.medcomm.content;

import com.medcomm.support.NumberToken;
import com.medcomm.support.Numbers;
import java.util.ArrayList;
import java.util.HashMap;
import java.util.HashSet;
import java.util.List;
import java.util.Map;
import java.util.Set;

/**
 * 事实白名单：资料里出现过的数字区间。
 *
 * <p>判定口径：候选句里的每个"数字+单位"，要么落在资料里同单位的最小～最大之间，
 * 要么完全没单位且原样出现在资料里。落在区间内算"资料里说过的范围"，
 * 区间外一律算越界——包括"不到 1%"这种把 3–8% 说小的写法，它比说大更危险。
 */
public final class FactLedger {

    private final List<Fact> facts;
    private final Map<String, double[]> ranges;
    private final Set<String> bareValues;

    private FactLedger(List<Fact> facts, Map<String, double[]> ranges, Set<String> bareValues) {
        this.facts = List.copyOf(facts);
        this.ranges = Map.copyOf(ranges);
        this.bareValues = Set.copyOf(bareValues);
    }

    public static FactLedger from(List<Fact> facts) {
        List<Fact> list = facts == null ? List.of() : facts;
        Map<String, double[]> ranges = new HashMap<>();
        Set<String> bare = new HashSet<>();
        for (Fact fact : list) {
            for (NumberToken token : Numbers.extract(fact.text())) {
                if (token.hasUnit()) {
                    double[] range = ranges.get(token.unit());
                    if (range == null) {
                        ranges.put(token.unit(), new double[] {token.value(), token.value()});
                    } else {
                        range[0] = Math.min(range[0], token.value());
                        range[1] = Math.max(range[1], token.value());
                    }
                } else {
                    bare.add(token.raw());
                }
            }
        }
        return new FactLedger(list, ranges, bare);
    }

    public List<Fact> facts() {
        return facts;
    }

    public int size() {
        return facts.size();
    }

    /** 返回越界的数字；空列表表示"候选句里的数字都能在资料里找到依据"。 */
    public List<String> violations(String text) {
        List<String> bad = new ArrayList<>();
        for (NumberToken token : Numbers.extract(text)) {
            if (!supports(token)) {
                bad.add(token.toString());
            }
        }
        return List.copyOf(bad);
    }

    public boolean supports(String text) {
        return violations(text).isEmpty();
    }

    private boolean supports(NumberToken token) {
        if (!token.hasUnit()) {
            return bareValues.contains(token.raw());
        }
        double[] range = ranges.get(token.unit());
        return range != null && token.value() >= range[0] && token.value() <= range[1];
    }
}
