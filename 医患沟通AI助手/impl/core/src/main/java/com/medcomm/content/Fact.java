package com.medcomm.content;

import com.fasterxml.jackson.annotation.JsonIgnoreProperties;

/** 一条资料事实（虚构病例）。Guard 的事实校验只认这里出现过的数字。 */
@JsonIgnoreProperties(ignoreUnknown = true)
public record Fact(String id, String unit, String text, String source) {
}
