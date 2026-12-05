package com.medcomm.content;

/** 道歉四级的处置方式（设计方案 §3.8）。 */
public enum ApologyTreatment {
    /** 任何模式都放行。 */
    ALLOW,
    /** 放行，但模式三下标"慎用"（易被读成认责）。 */
    ALLOW_CARE_IN_MODE3,
    /** 任何模式都拒绝：为诊疗结果认错。 */
    REJECT
}
