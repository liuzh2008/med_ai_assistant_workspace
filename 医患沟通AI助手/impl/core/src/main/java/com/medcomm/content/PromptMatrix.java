package com.medcomm.content;

import com.fasterxml.jackson.annotation.JsonIgnoreProperties;
import com.medcomm.support.HintLevel;
import com.medcomm.support.Mode;
import com.medcomm.support.Timing;

import java.util.List;
import java.util.Optional;

/**
 * 提示矩阵（设计方案 §8.1）：3 模式 × 3 强度 = 9 格，每格规定"给什么"与"什么时候给"。
 *
 * <p>矩阵必须是数据：教师按科室改，改完不用发版。代码只负责按矩阵取格子。
 */
@JsonIgnoreProperties(ignoreUnknown = true)
public record PromptMatrix(List<Cell> cells) {

    public PromptMatrix {
        cells = cells == null ? List.of() : List.copyOf(cells);
    }

    public Optional<Cell> cell(Mode mode, HintLevel level) {
        if (mode == null || level == null) {
            return Optional.empty();
        }
        return cells.stream()
                .filter(cell -> cell.mode() == mode && cell.level() == level)
                .findFirst();
    }

    public boolean complete() {
        for (Mode mode : Mode.values()) {
            for (HintLevel level : HintLevel.values()) {
                if (cell(mode, level).isEmpty()) {
                    return false;
                }
            }
        }
        return true;
    }

    @JsonIgnoreProperties(ignoreUnknown = true)
    public record Cell(Mode mode, HintLevel level, List<String> gives, Timing timing) {

        public Cell {
            gives = gives == null ? List.of() : List.copyOf(gives);
        }
    }
}
