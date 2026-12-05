package com.medcomm.content;

import com.fasterxml.jackson.annotation.JsonIgnoreProperties;
import com.medcomm.support.Mode;

/**
 * 程序话术。来源等级固定 A（法规条款），reviewStatus 记录临床/法务终审状态：
 * pending_legal 表示条款号与表述尚未终审，不得对外当作最终依据。
 */
@JsonIgnoreProperties(ignoreUnknown = true)
public record ProcedureLine(
        String id,
        String unit,
        Mode mode,
        String title,
        String text,
        String sourceLevel,
        String source,
        String reviewStatus) {
}
