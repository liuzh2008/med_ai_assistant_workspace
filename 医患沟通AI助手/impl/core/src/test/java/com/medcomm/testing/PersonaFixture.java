package com.medcomm.testing;

import com.fasterxml.jackson.databind.ObjectMapper;
import com.medcomm.persona.Persona;
import java.util.Map;

/** 画像的测试夹具：以真实画像为底，只改需要的那几个字段。 */
public final class PersonaFixture {

    private static final ObjectMapper MAPPER = new ObjectMapper();

    private PersonaFixture() {
    }

    public static Persona mutate(Persona base, Map<String, Object> overrides) {
        @SuppressWarnings("unchecked")
        Map<String, Object> map = MAPPER.convertValue(base, Map.class);
        map.putAll(overrides);
        return MAPPER.convertValue(map, Persona.class);
    }

    public static Persona with(Persona base, String field, Object value) {
        // singletonMap 允许 null 值：测试里要能构造"字段缺失"的画像，验证权重按 0 处理
        return mutate(base, java.util.Collections.singletonMap(field, value));
    }
}
