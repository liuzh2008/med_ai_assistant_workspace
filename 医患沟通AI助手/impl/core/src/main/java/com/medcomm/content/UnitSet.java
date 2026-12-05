package com.medcomm.content;

import com.fasterxml.jackson.annotation.JsonIgnoreProperties;
import java.util.List;
import java.util.Optional;

/** units.json 的整体：单元、贯通线、贯通三字段与 TTL（TTL 供 P5 账本使用，本期只做数据）。 */
@JsonIgnoreProperties(ignoreUnknown = true)
public record UnitSet(
        List<Unit> units,
        List<ThroughLine> lines,
        List<String> ledgerFields,
        int ledgerTtlDays) {

    public UnitSet {
        units = units == null ? List.of() : List.copyOf(units);
        lines = lines == null ? List.of() : List.copyOf(lines);
        ledgerFields = ledgerFields == null ? List.of() : List.copyOf(ledgerFields);
    }

    public Optional<Unit> unit(String id) {
        return units.stream().filter(u -> u.id().equals(id)).findFirst();
    }

    public Optional<ThroughLine> line(String id) {
        return lines.stream().filter(l -> l.id().equals(id)).findFirst();
    }

    /** 单元对应的清单 id；U2/U3 没有清单，返回 empty。 */
    public Optional<String> checklistId(String unitId) {
        return unit(unitId).map(Unit::checklist).filter(id -> id != null && !id.isBlank());
    }
}
