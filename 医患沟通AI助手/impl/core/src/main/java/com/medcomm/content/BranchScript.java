package com.medcomm.content;

import com.fasterxml.jackson.annotation.JsonIgnoreProperties;

/**
 * 分支剧本：家属的"把柄"从哪来。学员 U1 表现完美时，U3 也不能没戏。
 */
@JsonIgnoreProperties(ignoreUnknown = true)
public record BranchScript(String precondition, String claimPath, String example) {
}
