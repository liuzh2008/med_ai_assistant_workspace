package com.medcomm.content;

import java.util.List;

/**
 * 一次热更的结果。失败时 repository 指向**旧的**仓库——调用方不需要判断"要不要回滚"，
 * 因为它从来没有被替换过。
 */
public record ReloadResult(boolean success, ContentRepository repository, List<String> violations) {

    public ReloadResult {
        violations = violations == null ? List.of() : List.copyOf(violations);
    }

    public static ReloadResult ok(ContentRepository repository) {
        return new ReloadResult(true, repository, List.of());
    }

    public static ReloadResult failed(ContentRepository previous, List<String> violations) {
        return new ReloadResult(false, previous, violations);
    }

    public String message() {
        return success ? "热更成功，版本 " + repository.version()
                : "热更失败，保持旧版本 " + repository.version() + "：" + String.join("；", violations);
    }
}
