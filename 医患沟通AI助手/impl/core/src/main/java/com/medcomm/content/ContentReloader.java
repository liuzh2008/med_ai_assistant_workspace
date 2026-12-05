package com.medcomm.content;

import java.nio.file.Path;
import java.util.List;
import java.util.concurrent.atomic.AtomicReference;

/**
 * 原子热更（T2）：先全量校验，再一次性换引用。
 *
 * <p>为什么不是"校验一条换一条"：热更时最危险的不是报错，是**半套内容生效**——
 * 清单用了新版、禁语还是旧版，判定结果就没人能解释。双缓冲交换把这件事变成不可能。
 */
public final class ContentReloader {

    private final Path root;
    private final ContentLoader loader;
    private final AtomicReference<ContentRepository> current;

    public ContentReloader(Path root) {
        this(root, new ContentLoader());
    }

    public ContentReloader(Path root, ContentLoader loader) {
        this.root = root;
        this.loader = loader;
        // 启动即加载：坏内容在启动时就要炸，而不是等到第一轮对话
        this.current = new AtomicReference<>(loader.load(root));
    }

    public ContentRepository current() {
        return current.get();
    }

    public Path root() {
        return root;
    }

    public ReloadResult reload() {
        return reload(root);
    }

    public ReloadResult reload(Path candidate) {
        ContentRepository previous = current.get();
        try {
            ContentRepository next = loader.load(candidate);
            current.set(next);
            return ReloadResult.ok(next);
        } catch (ContentException e) {
            // 失败不切换：读到一半的会话仍然指向旧仓库，且旧仓库本身没有被改动
            List<String> violations = e.violations().isEmpty() ? List.of(e.getMessage()) : e.violations();
            return ReloadResult.failed(previous, violations);
        }
    }
}
