package com.medcomm.session;

import com.fasterxml.jackson.core.JsonProcessingException;
import com.fasterxml.jackson.databind.DeserializationFeature;
import com.fasterxml.jackson.databind.ObjectMapper;
import com.fasterxml.jackson.databind.json.JsonMapper;

/**
 * 快照与恢复（T11）。快照必须逐字段可逆：恢复后状态与原来相等，否则回放与报告重算都会偏。
 */
public final class SessionSnapshots {

    private static final ObjectMapper MAPPER = JsonMapper.builder()
            .configure(DeserializationFeature.FAIL_ON_UNKNOWN_PROPERTIES, false)
            .build();

    private SessionSnapshots() {
    }

    public static String toJson(SessionState state) {
        try {
            return MAPPER.writeValueAsString(state);
        } catch (JsonProcessingException e) {
            throw new IllegalStateException("状态序列化失败", e);
        }
    }

    public static SessionState fromJson(String json) {
        try {
            return MAPPER.readValue(json, SessionState.class);
        } catch (JsonProcessingException e) {
            throw new IllegalStateException("状态反序列化失败", e);
        }
    }

    public static SessionState roundTrip(SessionState state) {
        return fromJson(toJson(state));
    }
}
