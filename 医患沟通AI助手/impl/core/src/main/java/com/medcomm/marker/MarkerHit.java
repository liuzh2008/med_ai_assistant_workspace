package com.medcomm.marker;

/** 一处理解标记 + 触发它的原文片段。 */
public record MarkerHit(Marker marker, String quote) {

    public String label() {
        return marker.label();
    }
}
