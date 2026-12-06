package com.medcomm.app.api;

import com.medcomm.app.service.TrainingService;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.http.HttpStatus;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PathVariable;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.ResponseStatus;
import org.springframework.web.bind.annotation.RestController;

import java.util.Map;

/** 全部接口都在 /api 下；其余路径由前端静态资源处理。 */
@RestController
@RequestMapping("/api")
public class SessionController {

    private final TrainingService service;
    private final String version;

    public SessionController(TrainingService service, @Value("${medcomm.version:0.1.0}") String version) {
        this.service = service;
        this.version = version;
    }

    @GetMapping("/health")
    public Dto.Health health() {
        return service.health(version);
    }

    @GetMapping("/catalog")
    public Dto.Catalog catalog() {
        return service.catalog();
    }

    @PostMapping("/sessions")
    @ResponseStatus(HttpStatus.CREATED)
    public Dto.SessionView create(@RequestBody Dto.CreateSession request) {
        return service.create(request);
    }

    @GetMapping("/sessions/{id}")
    public Dto.SessionDetail detail(@PathVariable String id) {
        return service.detail(id);
    }

    @PostMapping("/sessions/{id}/turns")
    public Dto.TurnView turn(@PathVariable String id, @RequestBody(required = false) Dto.TurnRequest request) {
        Dto.TurnRequest safe = request == null ? new Dto.TurnRequest("", 0) : request;
        return service.turn(id, safe);
    }

    @GetMapping("/sessions/{id}/report")
    public Dto.Report report(@PathVariable String id) {
        return service.report(id);
    }

    @GetMapping("/sessions/{id}/playback")
    public Dto.Playback playback(@PathVariable String id) {
        return service.playback(id);
    }

    @PostMapping("/sessions/{id}/exit")
    public Dto.Exit exit(@PathVariable String id, @RequestBody(required = false) Map<String, String> body) {
        String reason = body == null ? null : body.get("reason");
        return service.exit(id, reason);
    }
}
