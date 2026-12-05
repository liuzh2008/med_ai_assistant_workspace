package com.medcomm.content;

import com.fasterxml.jackson.annotation.JsonIgnoreProperties;
import com.medcomm.support.Mode;

/**
 * 家属台词锚点（关键句）。关键句不由模型即兴，模型只补中间句。
 *
 * <p>concedes=true 表示这句是让步句——只要该角色有不可让步项，它就不能被选中。
 */
@JsonIgnoreProperties(ignoreUnknown = true)
public record ReactorLine(String id, String group, String unit, Mode mode, String text, boolean concedes) {
}
