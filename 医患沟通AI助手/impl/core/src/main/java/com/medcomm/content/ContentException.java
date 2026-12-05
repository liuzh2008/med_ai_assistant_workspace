package com.medcomm.content;

import java.util.List;

/**
 * 内容加载失败。message 给人看，violations 给测试与缺口日志用。
 *
 * <p>约定：schema 错误一律抛这个异常，**绝不**用默认值糊过去。内容错一条就整个拒绝，
 * 因为"少一条清单"在训练里等于教错因果，比启动失败危险得多。
 */
public class ContentException extends RuntimeException {

    private final List<String> violations;

    public ContentException(String message) {
        this(message, List.of());
    }

    public ContentException(String message, List<String> violations) {
        super(violations.isEmpty() ? message : message + "：" + String.join("；", violations));
        this.violations = List.copyOf(violations);
    }

    public List<String> violations() {
        return violations;
    }
}
