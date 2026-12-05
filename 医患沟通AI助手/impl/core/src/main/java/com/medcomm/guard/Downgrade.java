package com.medcomm.guard;

/**
 * 降级兜底。建议三条全被否时，不能"什么都没给"——那会让学员在压力下自己编，
 * 而自己编出来的往往正是禁语。
 *
 * <p>优先给话头（结构），没有话头才给安全句；两者都空是内容缺陷，直接抛错。
 */
public record Downgrade(String kind, String text) {

    public static final String HINT = "话头";
    public static final String SAFE = "安全句";
    public static final String NONE = "无";

    public boolean isDowngraded() {
        return !NONE.equals(kind);
    }
}
