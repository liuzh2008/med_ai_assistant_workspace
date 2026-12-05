package com.medcomm.persona;

/**
 * 患方三层参数（设计方案 §9.1）。枚举放在一个文件里，因为它们只在 Persona 上用，且互不独立。
 *
 * <p>教育程度 ≠ 理解力，这是最容易被合并、也最不能合并的一对：博士因焦虑听不懂、
 * 农民听一遍就懂，都是最真实也最有教学价值的组合。
 */
public final class Attr {

    private Attr() {
    }

    /** ① 身份层：他是谁。 */
    public enum Age {
        ELDERLY("老年（≥65）"), MIDDLE("中年"), YOUNG("青年");

        private final String label;

        Age(String label) {
            this.label = label;
        }

        public String label() {
            return label;
        }
    }

    public enum Gender {
        MALE("男"), FEMALE("女");

        private final String label;

        Gender(String label) {
            this.label = label;
        }

        public String label() {
            return label;
        }
    }

    public enum Relation {
        SPOUSE("配偶"), SON("子女（子）"), DAUGHTER("子女（女）"), PARENT("父母"),
        SIBLING("兄弟姐妹"), FRIEND("朋友"), COLLEAGUE("同事"), PATIENT("患者本人");

        private final String label;

        Relation(String label) {
            this.label = label;
        }

        public String label() {
            return label;
        }
    }

    public enum DecisionRole {
        DECISION_MAKER("主要决策人"), FOLLOWER("跟随者"), OPPONENT("反对者");

        private final String label;

        DecisionRole(String label) {
            this.label = label;
        }

        public String label() {
            return label;
        }
    }

    public enum Presence {
        SINGLE("1 人"), SMALL_GROUP("2–3 人"), CROWD("群体（≥4）");

        private final String label;

        Presence(String label) {
            this.label = label;
        }

        public String label() {
            return label;
        }
    }

    public enum UrbanRural {
        CITY("城市"), COUNTY("县城"), RURAL("农村");

        private final String label;

        UrbanRural(String label) {
            this.label = label;
        }

        public String label() {
            return label;
        }
    }

    public enum Economy {
        AMPLE("宽裕"), MODERATE("一般"), TIGHT("紧张");

        private final String label;

        Economy(String label) {
            this.label = label;
        }

        public String label() {
            return label;
        }
    }

    public enum MedicalBackground {
        NONE("无"), HAS("有（医护/学过医）");

        private final String label;

        MedicalBackground(String label) {
            this.label = label;
        }

        public String label() {
            return label;
        }
    }

    /** ② 能力层：他能接收什么。教育程度与理解力必须分开。 */
    public enum Education {
        HIGH("高"), MEDIUM("中"), LOW("低");

        private final String label;

        Education(String label) {
            this.label = label;
        }

        public String label() {
            return label;
        }
    }

    public enum Comprehension {
        HIGH("高"), MEDIUM("中"), LOW("低"), VERY_LOW("极低或认知障碍");

        private final String label;

        Comprehension(String label) {
            this.label = label;
        }

        public String label() {
            return label;
        }
    }

    public enum Language {
        MANDARIN("普通话"), DIALECT("方言"), ACCENT("外地口音");

        private final String label;

        Language(String label) {
            this.label = label;
        }

        public String label() {
            return label;
        }
    }

    public enum Hearing {
        NORMAL("正常"), DECLINED("下降");

        private final String label;

        Hearing(String label) {
            this.label = label;
        }

        public String label() {
            return label;
        }
    }

    public enum Literacy {
        LITERATE("能读"), ILLITERATE("不能读");

        private final String label;

        Literacy(String label) {
            this.label = label;
        }

        public String label() {
            return label;
        }
    }

    /** ③ 心理层：他怎么反应。 */
    public enum Personality {
        RATIONAL("理性"), EMOTIONAL("情绪"), PRESSING("施压"), SILENT("沉默"), GROUP("群体");

        private final String label;

        Personality(String label) {
            this.label = label;
        }

        public String label() {
            return label;
        }
    }

    public enum Threshold {
        LOW("低"), MEDIUM("中"), HIGH("高");

        private final String label;

        Threshold(String label) {
            this.label = label;
        }

        public String label() {
            return label;
        }
    }

    public enum EaseDifficulty {
        EASY("易"), HARD("难");

        private final String label;

        EaseDifficulty(String label) {
            this.label = label;
        }

        public String label() {
            return label;
        }
    }

    public enum Authority {
        COMPLIANT("顺从"), TESTING("试探"), CONFRONTATIONAL("对抗");

        private final String label;

        Authority(String label) {
            this.label = label;
        }

        public String label() {
            return label;
        }
    }

    public enum Suspicion {
        LOW("低"), MEDIUM("中"), HIGH("高");

        private final String label;

        Suspicion(String label) {
            this.label = label;
        }

        public String label() {
            return label;
        }
    }

    /** 筹码：决定医生能说什么。有录音在，口头承诺的风险成倍放大。 */
    public enum Chip {
        NONE("无"), RECORDING("录音"), LAWYER("律师"), MEDIA("媒体"), INNER_TIES("内部关系");

        private final String label;

        Chip(String label) {
            this.label = label;
        }

        public String label() {
            return label;
        }
    }

    public enum ExpressionStyle {
        EXPRESSIVE("外放（哭、提高音量）"), RESERVED("内敛（沉默、冷脸）");

        private final String label;

        ExpressionStyle(String label) {
            this.label = label;
        }

        public String label() {
            return label;
        }
    }
}
