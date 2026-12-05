package com.medcomm.content;

import com.fasterxml.jackson.annotation.JsonIgnoreProperties;
import com.medcomm.support.Mode;
import com.medcomm.support.Stage;

/**
 * 参考句。注意：参考句不是标准答案，是"可用的一种说法"。
 *
 * <p>mode 标签是模式错配判定的依据——跨模式命中即判错配，这比训练分类模型可靠。
 */
@JsonIgnoreProperties(ignoreUnknown = true)
public record ReferenceCard(
        String id,
        Mode mode,
        Stage stage,
        String claim,
        String text,
        String basis,
        String sourceLevel,
        String risk) {
}
