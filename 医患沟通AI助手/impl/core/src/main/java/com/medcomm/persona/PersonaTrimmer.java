package com.medcomm.persona;

import com.medcomm.support.Stage;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;

/**
 * 按舞台裁剪患方参数（T3）。
 *
 * <p>白名单来自内容，不写在代码里：哪个舞台需要"筹码"是教学决定，不是程序决定。
 * 未登记的键一律不给——裁剪的默认方向必须是"少给"。
 */
public final class PersonaTrimmer {

    private final Map<Stage, List<String>> whitelist;

    public PersonaTrimmer(Map<Stage, List<String>> whitelist) {
        this.whitelist = Map.copyOf(whitelist);
    }

    public static PersonaTrimmer from(PersonasAsset asset) {
        return new PersonaTrimmer(asset.whitelistByStage());
    }

    public TrimmedPersona trim(Persona persona, Stage stage) {
        if (persona == null) {
            throw new IllegalArgumentException("persona 不能为空");
        }
        if (stage == null) {
            throw new IllegalArgumentException("stage 不能为空");
        }
        List<String> allowed = whitelist.getOrDefault(stage, List.of());
        Map<String, String> all = persona.toParamMap();
        Map<String, String> kept = new LinkedHashMap<>();
        for (String key : allowed) {
            if (all.containsKey(key)) {
                kept.put(key, all.get(key));
            }
        }
        return new TrimmedPersona(persona.id(), stage, kept);
    }

    public List<String> keysFor(Stage stage) {
        return whitelist.getOrDefault(stage, List.of());
    }
}
