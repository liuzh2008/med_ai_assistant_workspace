package com.medcomm.persona;

import java.util.List;

/**
 * 组合校验结论。三个维度分开：能不能用（status）、该放在哪一档（level）、有多难（difficulty）。
 *
 * <p>"不能推进"和"难"不是一回事：前者要拒绝，后者只需标注档位。
 */
public record ComboVerdict(Status status, Level level, int difficulty, List<String> notes) {

    public ComboVerdict {
        notes = notes == null ? List.of() : List.copyOf(notes);
    }

    public enum Status {
        /** 可推进。 */
        ALLOWED,
        /** 可推进但只适合高阶/考核档。 */
        ADVANCED_ONLY,
        /** 拒绝：组合自相矛盾，演不下去。 */
        BLOCKED
    }

    public enum Level {
        BASIC("基础"), ADVANCED("进阶"), EXPERT("专家");

        private final String label;

        Level(String label) {
            this.label = label;
        }

        public String label() {
            return label;
        }
    }

    public boolean admissible() {
        return status != Status.BLOCKED;
    }
}
