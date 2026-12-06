package com.medcomm.app.config;

import com.fasterxml.jackson.databind.ObjectMapper;
import com.medcomm.adapter.llm.OpenAiCompatibleClient;
import com.medcomm.admin.AdminService;
import com.medcomm.admin.GapLog;
import com.medcomm.assessor.Assessor;
import com.medcomm.composer.Composer;
import com.medcomm.composer.LlmClient;
import com.medcomm.content.ContentLoader;
import com.medcomm.content.ContentRepository;
import com.medcomm.gate.Gate;
import com.medcomm.guard.Guard;
import com.medcomm.playback.Playback;
import com.medcomm.safety.Safety;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.boot.autoconfigure.condition.ConditionalOnExpression;
import org.springframework.context.annotation.Bean;
import org.springframework.context.annotation.Configuration;

import java.nio.file.Files;
import java.nio.file.Path;
import java.time.Clock;
import java.time.Duration;
import java.util.List;

/**
 * 装配：内容、规则模块、可选 LLM。
 *
 * <p>LLM 是**可选**的：没有 DEEPSEEK_API_KEY 时 Composer 不存在，接口照常工作（建议降级为话头）。
 * 这样演示环境不会因为缺 key 而起不来，也不会在日志里出现"假装成功"的建议。
 */
@Configuration
public class AppConfig {

    private static final Logger log = LoggerFactory.getLogger(AppConfig.class);

    @Bean
    public Clock clock() {
        return Clock.systemUTC();
    }

    @Bean
    public ContentRepository contentRepository() {
        for (Path candidate : contentCandidates()) {
            if (Files.isDirectory(candidate)) {
                log.info("加载内容：{}", candidate.toAbsolutePath());
                return new ContentLoader().load(candidate);
            }
        }
        throw new IllegalStateException("找不到内容目录，请设置 MEDCOMM_CONTENT_DIR（候选："
                + contentCandidates() + "）");
    }

    private List<Path> contentCandidates() {
        String fromEnv = System.getenv("MEDCOMM_CONTENT_DIR");
        return fromEnv == null || fromEnv.isBlank()
                ? List.of(Path.of("content"), Path.of("..", "content"), Path.of("impl", "content"))
                : List.of(Path.of(fromEnv));
    }

    @Bean
    public Guard guard(ContentRepository content) {
        return new Guard(content.banned(), content.facts());
    }

    @Bean
    public Assessor assessor() {
        return new Assessor();
    }

    @Bean
    public Gate gate() {
        return new Gate();
    }

    @Bean
    public Playback playback() {
        return new Playback();
    }

    @Bean
    public Safety safety(ContentRepository content, Clock clock) {
        return new Safety(content.units(), clock);
    }

    @Bean
    public GapLog gapLog(Clock clock) {
        return new GapLog(clock);
    }

    @Bean
    public AdminService adminService(ContentRepository content, GapLog gapLog, Clock clock) {
        return new AdminService(content.personas(), gapLog, clock);
    }

    @Bean
    public ObjectMapper objectMapper() {
        return new ObjectMapper();
    }

    /** 只有真的注入了 key 才创建 Composer（条件用环境变量判断，不把 key 写进配置）。 */
    @Bean
    @ConditionalOnExpression("#{systemEnvironment['DEEPSEEK_API_KEY'] != null "
            + "&& !systemEnvironment['DEEPSEEK_API_KEY'].isEmpty()}")
    public LlmClient llmClient(@Value("${medcomm.llm.base-url:https://api.deepseek.com/v1}") String baseUrl,
                               @Value("${medcomm.llm.model:deepseek-flash}") String model) {
        String key = System.getenv("DEEPSEEK_API_KEY");
        log.info("LLM 已启用：baseUrl={} model={}", baseUrl, model);
        return new OpenAiCompatibleClient(new OpenAiCompatibleClient.Config(
                baseUrl, key, model, Duration.ofSeconds(30), 0.2));
    }

    @Bean
    @ConditionalOnExpression("#{systemEnvironment['DEEPSEEK_API_KEY'] != null "
            + "&& !systemEnvironment['DEEPSEEK_API_KEY'].isEmpty()}")
    public Composer composer(ContentRepository content, LlmClient llmClient, Guard guard, ObjectMapper mapper) {
        return new Composer(content, llmClient, guard, mapper);
    }
}
