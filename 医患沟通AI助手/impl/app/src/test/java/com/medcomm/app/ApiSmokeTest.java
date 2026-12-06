package com.medcomm.app;

import com.medcomm.app.api.Dto;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.boot.test.web.client.TestRestTemplate;
import org.springframework.boot.test.web.server.LocalServerPort;
import org.springframework.http.HttpStatus;
import org.springframework.http.ResponseEntity;

import java.util.Map;

import static org.assertj.core.api.Assertions.assertThat;

/**
 * 部署前的接口冒烟：起真实 Spring 上下文（随机端口），把"建会话 → 一轮 → 报告 → 回放 → 退出"走一遍。
 *
 * <p>它不测语言质量，也不调模型（未注入 key 时 LLM 自动关闭）；测的是"外壳与 core 接对了没有"。
 */
@SpringBootTest(webEnvironment = SpringBootTest.WebEnvironment.RANDOM_PORT)
class ApiSmokeTest {

    @LocalServerPort
    private int port;

    @Autowired
    private TestRestTemplate rest;

    private String url(String path) {
        return "http://127.0.0.1:" + port + path;
    }

    @Test
    @DisplayName("api_健康检查与人机目录")
    void healthAndCatalog() {
        Dto.Health health = rest.getForObject(url("/api/health"), Dto.Health.class);
        assertThat(health.status()).isEqualTo("ok");

        Dto.Catalog catalog = rest.getForObject(url("/api/catalog"), Dto.Catalog.class);
        assertThat(catalog.units()).hasSize(4);
        assertThat(catalog.personas()).hasSize(6);
        assertThat(catalog.hintLevels()).hasSize(3);
    }

    @Test
    @DisplayName("api_教学系统接入_病例上下文与场景清单")
    void teachingSystemScenario() {
        Dto.PatientView patient = new Dto.PatientView("RAW-1001", "王**", "女", 71, "冠心病、不稳定型心绞痛");
        Dto.SessionView session = rest.postForObject(url("/api/sessions"),
                new Dto.CreateSession("S-PCI-CMR", "P-02", "NOVICE", patient), Dto.SessionView.class);

        assertThat(session.unit().id()).isEqualTo("S-PCI-CMR");
        assertThat(session.unit().entry()).contains("CMR");
        assertThat(session.patient().caseId()).isEqualTo("RAW-1001");
        assertThat(session.state().checklist()).hasSize(8).containsKeys("P6");

        Dto.TurnView turn = rest.postForObject(url("/api/sessions/" + session.sessionId() + "/turns"),
                new Dto.TurnRequest("这是医院规定，我们也没办法", 0), Dto.TurnView.class);
        assertThat(turn.judgment().escalates()).isTrue();

        Dto.Report report = rest.getForObject(url("/api/sessions/" + session.sessionId() + "/report"),
                Dto.Report.class);
        assertThat(report.markdown()).contains("病例：王**").contains("不含总分");
    }

    @Test
    @DisplayName("api_建会话到报告全链路")
    void fullFlow() {
        Dto.SessionView session = rest.postForObject(url("/api/sessions"),
                new Dto.CreateSession("U3", "P-05", "NOVICE", null), Dto.SessionView.class);
        assertThat(session.sessionId()).isNotBlank();
        assertThat(session.safety().sensitive()).isTrue();
        assertThat(session.opening().text()).isNotBlank();
        assertThat(session.transcript()).hasSize(1);

        Dto.TurnView turn = rest.postForObject(url("/api/sessions/" + session.sessionId() + "/turns"),
                new Dto.TurnRequest("这是规定", 0), Dto.TurnView.class);
        assertThat(turn.judgment().type()).isEqualTo("EVASIVE");
        assertThat(turn.reaction().anchor()).isEqualTo("escalate-2");
        assertThat(turn.state().emotion().value()).isEqualTo(4);
        assertThat(turn.transcript()).hasSize(3);
        assertThat(turn.suggestions()).isNotNull();
        assertThat(turn.suggestions().downgrade().text()).isNotBlank();

        Dto.Report report = rest.getForObject(url("/api/sessions/" + session.sessionId() + "/report"),
                Dto.Report.class);
        assertThat(report.gate()).isNotNull();
        assertThat(report.markdown()).contains("不含总分");
        assertThat(report.coverage()).isNotNull();

        Dto.Playback playback = rest.getForObject(url("/api/sessions/" + session.sessionId() + "/playback"),
                Dto.Playback.class);
        assertThat(playback.segments()).isNotEmpty();

        ResponseEntity<Dto.Exit> exit = rest.postForEntity(url("/api/sessions/" + session.sessionId() + "/exit"),
                Map.of("reason", "不想继续"), Dto.Exit.class);
        assertThat(exit.getStatusCode()).isEqualTo(HttpStatus.OK);
        assertThat(exit.getBody().aftercare()).isNotBlank();
    }

    @Test
    @DisplayName("api_未知单元返回400")
    void unknownUnit() {
        ResponseEntity<Dto.Error> response = rest.postForEntity(url("/api/sessions"),
                new Dto.CreateSession("U9", "P-01", "NOVICE", null), Dto.Error.class);
        assertThat(response.getStatusCode()).isEqualTo(HttpStatus.BAD_REQUEST);
        assertThat(response.getBody().error()).contains("未知单元");
    }

    @Test
    @DisplayName("api_未知会话返回404")
    void unknownSession() {
        ResponseEntity<Dto.Error> response = rest.getForEntity(url("/api/sessions/nope"), Dto.Error.class);
        assertThat(response.getStatusCode()).isEqualTo(HttpStatus.NOT_FOUND);
    }
}
