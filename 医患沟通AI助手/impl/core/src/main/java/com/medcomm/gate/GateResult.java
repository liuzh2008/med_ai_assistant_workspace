package com.medcomm.gate;

import java.util.List;

/**
 * 考核结论。三条硬门槛同时满足才通过——不给分数，也不给排名。
 *
 * <p>为什么是门槛不是总分：总分会被追分，追分就会背台词；背台词在真实对话里一定生硬。
 */
public record GateResult(boolean pass, List<String> doors, List<String> failedDoors, List<String> notes) {

    public GateResult {
        doors = doors == null ? List.of() : List.copyOf(doors);
        failedDoors = failedDoors == null ? List.of() : List.copyOf(failedDoors);
        notes = notes == null ? List.of() : List.copyOf(notes);
    }

    public boolean failed(String door) {
        return failedDoors.stream().anyMatch(failed -> failed.startsWith(door));
    }
}
