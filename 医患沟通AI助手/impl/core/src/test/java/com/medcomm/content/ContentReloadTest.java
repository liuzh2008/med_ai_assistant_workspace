package com.medcomm.content;

import static org.assertj.core.api.Assertions.assertThat;

import com.medcomm.testing.TestContent;
import java.nio.file.Path;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.io.TempDir;

/**
 * 周期 2（T2 内容原子热更）。
 *
 * <p>红：热更带错文件时不允许切换。
 * 绿：先全量校验，再原子替换引用。重构：双缓冲交换（AtomicReference）。
 */
class ContentReloadTest {

    @Test
    @DisplayName("content_热更带错文件_不切换")
    void brokenFileDoesNotSwitch(@TempDir Path tempDir) {
        TestContent.copyTo(tempDir);
        ContentReloader reloader = new ContentReloader(tempDir);
        ContentRepository before = reloader.current();

        String banned = TestContent.readString(tempDir.resolve("banned/banned.json"));
        // 只坏一条规则的 pattern：JSON 仍然合法，但内容不合规——这正是热更最危险的形态
        TestContent.writeString(tempDir.resolve("banned/banned.json"),
                banned.replace("\"pattern\": \"我们也没办法\"", "\"pattern\": \"\""));

        ReloadResult result = reloader.reload();

        assertThat(result.success()).isFalse();
        assertThat(result.violations()).isNotEmpty();
        assertThat(reloader.current()).isSameAs(before);
        assertThat(result.repository()).isSameAs(before);
        assertThat(result.message()).contains("热更失败");
    }

    @Test
    @DisplayName("content_热更成功_版本切换且旧仓库不变")
    void goodReloadSwitchesVersion(@TempDir Path tempDir) {
        TestContent.copyTo(tempDir);
        ContentReloader reloader = new ContentReloader(tempDir);
        ContentRepository before = reloader.current();

        String manifest = TestContent.readString(tempDir.resolve("manifest.json"));
        TestContent.writeString(tempDir.resolve("manifest.json"), manifest.replace("\"1.0.0\"", "\"1.1.0\""));
        ReloadResult result = reloader.reload();

        assertThat(result.success()).isTrue();
        assertThat(reloader.current().version()).isEqualTo("1.1.0");
        assertThat(before.version()).isEqualTo("1.0.0");
        assertThat(reloader.current()).isNotSameAs(before);
    }

    @Test
    @DisplayName("content_热更缺文件_不切换")
    void missingAssetDoesNotSwitch(@TempDir Path tempDir) {
        TestContent.copyTo(tempDir);
        ContentReloader reloader = new ContentReloader(tempDir);
        ContentRepository before = reloader.current();

        TestContent.deleteTree(tempDir.resolve("skills"));

        ReloadResult result = reloader.reload();
        assertThat(result.success()).isFalse();
        assertThat(result.violations()).anySatisfy(v -> assertThat(v).contains("skills"));
        assertThat(reloader.current()).isSameAs(before);
    }

    @Test
    @DisplayName("content_初始内容为坏_构造即失败")
    void constructorLoadsImmediately(@TempDir Path tempDir) {
        TestContent.copyTo(tempDir);
        TestContent.writeString(tempDir.resolve("manifest.json"), "{ \"version\": \"1.0.0\" }");

        org.assertj.core.api.Assertions.assertThatThrownBy(() -> new ContentReloader(tempDir))
                .isInstanceOf(ContentException.class);
    }
}
