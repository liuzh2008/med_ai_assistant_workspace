package com.medcomm.arch;

import static org.assertj.core.api.Assertions.assertThat;

import java.io.IOException;
import java.io.UncheckedIOException;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.nio.file.Path;
import java.util.ArrayList;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.regex.Matcher;
import java.util.regex.Pattern;
import java.util.stream.Stream;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;

/**
 * 周期 20（T19 架构边界）。
 *
 * <p>第一道保护是模块结构：core 的 pom 里根本没有 spring / adapter / 厂商 SDK，依赖在编译期就不成立。
 * 第二道是这里——源码 import 扫描，挡住"同一模块内跨包引用"绕过模块边界的情况。
 *
 * <p>为什么不用 ArchUnit：它解决的跨模块问题结构已经解决，剩下同模块跨包用 30 行正则就够。
 * 为一个不会发生的问题引入依赖，不划算。
 */
class CoreBoundaryTest {

    /** 禁止出现在 core 源码 import 里的包前缀（对应四条规则）。 */
    static final List<String> FORBIDDEN_IMPORT_PREFIXES = List.of(
            "org.springframework",      // 容器
            "com.medcomm.adapter",       // 外壳适配层
            "okhttp3",                   // HTTP 客户端
            "java.net.http",             // HTTP 客户端
            "feign",                     // 声明式 HTTP
            "dev.langchain4j",           // LLM 编排
            "com.azure",                 // 厂商 SDK
            "com.alibaba",               // 厂商 SDK（含 DashScope）
            "com.iflytek",               // ASR 厂商 SDK
            "com.openai",                // LLM 厂商 SDK
            "org.apache.http");          // HTTP 客户端

    /** core 的 pom 里不得出现的依赖关键字。 */
    static final List<String> FORBIDDEN_POM_KEYWORDS = List.of(
            "spring-boot-starter", "com.medcomm.adapter", "okhttp", "langchain4j",
            "iflytek", "dashscope", "openai", "feign", "spring-web", "spring-context");

    private static final Pattern IMPORT = Pattern.compile("^\\s*import\\s+(static\\s+)?([\\w.]+);");

    @Test
    @DisplayName("arch_core源码不出现spring与adapter的import")
    void coreSourcesHaveNoForbiddenImports() {
        Path root = Path.of("src/main/java");
        List<Path> sources = javaFiles(root);

        // 防止假绿：路径写错时一个文件都扫不到，违规断言会"通过"
        assertThat(sources).as("core 源码数量").hasSizeGreaterThan(20);

        List<String> violations = new ArrayList<>();
        for (Path source : sources) {
            List<String> lines = readLines(source);
            for (int i = 0; i < lines.size(); i++) {
                Matcher matcher = IMPORT.matcher(lines.get(i));
                if (!matcher.find()) {
                    continue;
                }
                String imported = matcher.group(2);
                for (String prefix : FORBIDDEN_IMPORT_PREFIXES) {
                    if (imported.startsWith(prefix)) {
                        violations.add(root.relativize(source) + ":" + (i + 1) + " → " + imported);
                    }
                }
            }
        }

        assertThat(violations).as("core 不得 import spring/adapter/HTTP/LLM 厂商 SDK").isEmpty();
    }

    @Test
    @DisplayName("arch_core的pom不含外部业务依赖")
    void corePomHasNoForbiddenDependencies() {
        Path pom = Path.of("pom.xml");
        assertThat(pom).exists();
        String content = read(pom);

        List<String> artifactIds = new ArrayList<>();
        Matcher matcher = Pattern.compile("<artifactId>([^<]+)</artifactId>").matcher(content);
        while (matcher.find()) {
            artifactIds.add(matcher.group(1).trim());
        }
        assertThat(artifactIds).contains("core", "jackson-databind");
        // 注释里提到这些词是允许的（说明为什么不用），但 artifactId 里不允许出现
        assertThat(artifactIds)
                .as("core 只允许 Jackson 这一个第三方依赖")
                .noneMatch(id -> FORBIDDEN_POM_KEYWORDS.stream().anyMatch(id::contains));
    }

    @Test
    @DisplayName("arch_规则测试不加载Spring上下文")
    void ruleTestsDoNotLoadSpringContext() {
        List<Path> tests = javaFiles(Path.of("src/test/java"));
        assertThat(tests).hasSizeGreaterThan(10);

        // 拼接构造，避免本测试文件自己命中关键字
        String forbidden = "@Spring" + "BootTest";
        List<String> violations = new ArrayList<>();
        for (Path test : tests) {
            String content = read(test);
            if (content.contains(forbidden)) {
                violations.add(test.toString());
            }
        }

        assertThat(violations).as("规则模块测试一旦加载 Spring 上下文，模块边界已经被破坏").isEmpty();
    }

    @Test
    @DisplayName("arch_扫描规则可扩展_违规样例能被抓出")
    void scannerCatchesViolation() throws IOException {
        Path temp = Files.createTempFile("boundary-probe", ".java");
        try {
            Files.writeString(temp, "import org.springframework.context.ApplicationContext;\n", StandardCharsets.UTF_8);
            String line = Files.readAllLines(temp, StandardCharsets.UTF_8).get(0);

            Matcher matcher = IMPORT.matcher(line);
            assertThat(matcher.find()).isTrue();
            assertThat(matcher.group(2)).startsWith("org.springframework");
        } finally {
            Files.deleteIfExists(temp);
        }
    }

    @Test
    @DisplayName("arch_禁止包清单与四条规则一一对应")
    void forbiddenPrefixesCoverFourRules() {
        Map<String, String> rules = new LinkedHashMap<>();
        rules.put("core 不得 import Spring", "org.springframework");
        rules.put("core 不得 import adapter 包", "com.medcomm.adapter");
        rules.put("core 不得 import HTTP 客户端", "okhttp3");
        rules.put("core 不得 import LLM/ASR 厂商 SDK", "dev.langchain4j");

        rules.forEach((rule, prefix) ->
                assertThat(FORBIDDEN_IMPORT_PREFIXES).as(rule).contains(prefix));
        assertThat(FORBIDDEN_IMPORT_PREFIXES).contains("java.net.http");
    }

    private static List<Path> javaFiles(Path root) {
        assertThat(root).as("源码根目录 %s", root.toAbsolutePath()).exists();
        try (Stream<Path> walk = Files.walk(root)) {
            return walk.filter(path -> path.toString().endsWith(".java")).toList();
        } catch (IOException e) {
            throw new UncheckedIOException(e);
        }
    }

    private static List<String> readLines(Path file) {
        try {
            return Files.readAllLines(file, StandardCharsets.UTF_8);
        } catch (IOException e) {
            throw new UncheckedIOException(e);
        }
    }

    private static String read(Path file) {
        try {
            return Files.readString(file, StandardCharsets.UTF_8);
        } catch (IOException e) {
            throw new UncheckedIOException(e);
        }
    }
}
