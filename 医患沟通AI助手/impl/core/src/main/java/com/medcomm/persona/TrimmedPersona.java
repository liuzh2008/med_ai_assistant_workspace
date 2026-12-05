package com.medcomm.persona;

import com.medcomm.support.Stage;
import java.util.Collections;
import java.util.LinkedHashMap;
import java.util.Map;

/**
 * 裁剪后的患方参数：只含这一轮舞台允许的键。
 *
 * <p>它的价值不在"变短了"，而在"没给的键一定没给"——测试断言的是不含教育程度，
 * 不是字符串长度。
 */
public record TrimmedPersona(String personaId, Stage stage, Map<String, String> params) {

    public TrimmedPersona {
        params = Collections.unmodifiableMap(new LinkedHashMap<>(params));
    }

    public boolean contains(String key) {
        return params.containsKey(key);
    }

    public String value(String key) {
        return params.get(key);
    }

    public Map<String, String> asMap() {
        return params;
    }

    public int size() {
        return params.size();
    }
}
