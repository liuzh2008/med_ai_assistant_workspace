package com.medcomm.content;

import com.fasterxml.jackson.annotation.JsonIgnoreProperties;
import com.medcomm.support.Mode;

/**
 * 程序话术。来源等级固定 A（法规条款）。
 *
 * <p>reviewStatus 三态：pending_legal（待临床+法务终审）/ reviewed（已终审）/ rejected。
 * reviewed 必须有 reviewedBy 与 reviewedAt —— 没有人签字的"已审"等于没审。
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
        String reviewStatus,
        String reviewedBy,
        String reviewedAt) {

    public boolean reviewed() {
        return "reviewed".equals(reviewStatus);
    }

    public boolean pendingLegal() {
        return "pending_legal".equals(reviewStatus);
    }
}
