package com.medcomm.content;

import com.medcomm.support.TextUtil;
import java.util.ArrayList;
import java.util.Comparator;
import java.util.List;
import java.util.Optional;

/**
 * 禁语库 + 道歉四级 + 让步词表。三者放一起，因为它们是同一次判定要一起看的东西：
 * 一句话可能既是禁语、又是第③级道歉；只查其中一张表必然误杀。
 */
public final class BannedLibrary {

    private final List<BannedGroup> groups;
    private final List<ApologyLevelSpec> apologyLevels;
    private final List<String> concessionPatterns;

    public BannedLibrary(List<BannedGroup> groups, List<ApologyLevelSpec> apologyLevels, List<String> concessionPatterns) {
        this.groups = groups == null ? List.of() : List.copyOf(groups);
        List<ApologyLevelSpec> sorted = new ArrayList<>(apologyLevels == null ? List.of() : apologyLevels);
        // 编号大的先判：一句话里既有"很遗憾"又有"是我们没做好"时，按第④级处理
        sorted.sort(Comparator.comparingInt(ApologyLevelSpec::level).reversed());
        this.apologyLevels = List.copyOf(sorted);
        this.concessionPatterns = concessionPatterns == null ? List.of() : List.copyOf(concessionPatterns);
    }

    public List<BannedGroup> groups() {
        return groups;
    }

    public List<ApologyLevelSpec> apologyLevels() {
        return apologyLevels;
    }

    public List<String> concessionPatterns() {
        return concessionPatterns;
    }

    /** 全部禁语规则，按内容文件顺序展开。 */
    public List<BannedRule> allRules() {
        List<BannedRule> all = new ArrayList<>();
        for (BannedGroup group : groups) {
            all.addAll(group.rules());
        }
        return List.copyOf(all);
    }

    public int ruleCount() {
        return allRules().size();
    }

    /** 命中全部禁语（用于报告与"一字多命中"的场景）。 */
    public List<BannedHit> matchAll(String text) {
        List<BannedHit> hits = new ArrayList<>();
        if (TextUtil.isBlank(text)) {
            return hits;
        }
        for (BannedGroup group : groups) {
            for (BannedRule rule : group.rules()) {
                rule.matchedForm(text).ifPresent(form -> hits.add(new BannedHit(
                        rule.id(), group.code(), group.name(), group.severity(), form, form)));
            }
        }
        return List.copyOf(hits);
    }

    /** 第一条命中。判定引擎只取一条，但取哪一条必须稳定（内容顺序）。 */
    public Optional<BannedHit> firstMatch(String text) {
        List<BannedHit> hits = matchAll(text);
        return hits.isEmpty() ? Optional.empty() : Optional.of(hits.get(0));
    }

    /** 最高严重级别的道歉级数；没有命中任何一级则 empty。 */
    public Optional<ApologyLevelSpec> apologyLevel(String text) {
        if (TextUtil.isBlank(text)) {
            return Optional.empty();
        }
        for (ApologyLevelSpec spec : apologyLevels) {
            if (spec.matchedForm(text).isPresent()) {
                return Optional.of(spec);
            }
        }
        return Optional.empty();
    }

    /** 台词里的让步词。命中即视为"松口"，不可让步项锁定时必须重取。 */
    public Optional<String> concessionIn(String text) {
        return TextUtil.firstMatch(text, concessionPatterns);
    }
}
