package com.medcomm.content;

import com.fasterxml.jackson.annotation.JsonIgnoreProperties;
import com.medcomm.support.Mode;
import com.medcomm.support.Stage;

/** 话头：只给结构，不给整句。进阶档与降级兜底都用它。 */
@JsonIgnoreProperties(ignoreUnknown = true)
public record HintPhrase(String id, Mode mode, Stage stage, String text, String basis) {
}
