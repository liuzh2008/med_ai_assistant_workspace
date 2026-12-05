package com.medcomm.content;

import com.fasterxml.jackson.annotation.JsonIgnoreProperties;
import com.medcomm.support.Mode;
import java.util.List;
import java.util.Optional;

/** 模式一的清单（术前八项）。核心资产是清单，不是话术。 */
@JsonIgnoreProperties(ignoreUnknown = true)
public record Checklist(
        String id,
        String unit,
        Mode mode,
        String title,
        String source,
        List<ChecklistItem> items) {

    public Checklist {
        items = items == null ? List.of() : List.copyOf(items);
    }

    public Optional<ChecklistItem> item(String itemId) {
        return items.stream().filter(i -> i.id().equals(itemId)).findFirst();
    }

    public List<String> itemIds() {
        return items.stream().map(ChecklistItem::id).toList();
    }

    public List<String> keyItemIds() {
        return items.stream().filter(ChecklistItem::key).map(ChecklistItem::id).toList();
    }

    public int size() {
        return items.size();
    }
}
