package com.medcomm.composer;

import com.fasterxml.jackson.core.JsonProcessingException;
import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import com.medcomm.content.ContentRepository;
import com.medcomm.content.HintPhrase;
import com.medcomm.content.ProcedureLine;
import com.medcomm.content.ReferenceCard;
import com.medcomm.content.Skill;
import com.medcomm.guard.Downgrade;
import com.medcomm.guard.Guard;
import com.medcomm.guard.GuardResult;
import com.medcomm.session.SessionState;
import com.medcomm.support.Mode;
import com.medcomm.support.TextUtil;

import java.util.ArrayList;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;

/**
 * 建议组装（实现方案 M6）：只装配，不发明。
 *
 * <p>四道工序，任何一道不过就降级：素材注入 → 模型补全 → 指回素材 id → Guard 校验。
 * 第三道是最容易被忽略的：模型说的话如果指不回任何素材，就是它自己编的，
 * 而训练里"编一句好听的"比"没给建议"危害大得多。
 */
public final class Composer {

    private final ContentRepository content;
    private final LlmClient llm;
    private final Guard guard;
    private final ObjectMapper mapper;

    public Composer(ContentRepository content, LlmClient llm, Guard guard) {
        this(content, llm, guard, new ObjectMapper());
    }

    public Composer(ContentRepository content, LlmClient llm, Guard guard, ObjectMapper mapper) {
        this.content = content;
        this.llm = llm;
        this.guard = guard;
        this.mapper = mapper;
    }

    public ComposeResult compose(ComposeRequest request) {
        PromptSlots slots = buildSlots(request);
        List<String> rejected = new ArrayList<>();
        String raw;
        try {
            raw = llm.complete(new LlmClient.Request(content.promptTemplate().system(), slots.render())).text();
        } catch (RuntimeException e) {
            rejected.add("模型调用失败：" + e.getMessage());
            return new ComposeResult(List.of(), fallback(request), slots, rejected);
        }

        List<Candidate> candidates = parse(raw, rejected);
        List<Suggestion> accepted = new ArrayList<>();
        for (Candidate candidate : candidates) {
            if (accepted.size() >= request.maxSuggestions()) {
                break;
            }
            if (TextUtil.isBlank(candidate.text)) {
                rejected.add("空建议");
                continue;
            }
            if (!slots.hasMaterial(candidate.sourceId)) {
                rejected.add("素材外引用：" + candidate.sourceId + "「" + candidate.text + "」");
                continue;
            }
            GuardResult result = guard.checkSuggestion(candidate.text, request.mode());
            if (!result.passed()) {
                rejected.add("校验未过（" + result.ruleId() + "）：" + candidate.text);
                continue;
            }
            Suggestion.Source source = new Suggestion.Source(slots.typeOf(candidate.sourceId), candidate.sourceId,
                    levelOf(candidate.sourceId));
            accepted.add(new Suggestion(candidate.text.strip(), source, candidate.risk, result));
        }

        if (accepted.isEmpty() && rejected.isEmpty()) {
            rejected.add("模型没有给出可用的建议");
        }
        Downgrade downgrade = accepted.isEmpty() ? fallback(request) : new Downgrade(Downgrade.NONE, null);
        return new ComposeResult(accepted, downgrade, slots, rejected);
    }

    /** 五槽位装配。单独暴露，是为了能直接断言"素材注入了哪些 id""患方参数有没有被裁剪"。 */
    public PromptSlots buildSlots(ComposeRequest request) {
        Mode mode = request.mode() == null ? Mode.COLD : request.mode();
        Map<String, String> types = new LinkedHashMap<>();
        List<String> materialLines = new ArrayList<>();

        List<ReferenceCard> cards = content.findCards(mode, request.claim(), request.stage());
        if (cards.isEmpty()) {
            cards = content.findCards(mode, request.claim(), null);
        }
        cards.stream().limit(6).forEach(card -> {
            materialLines.add("- [" + card.id() + "]（参考句，来源 " + card.sourceLevel() + "，诉求 " + card.claim()
                    + "）" + card.text());
            types.put(card.id(), "card");
        });

        if (mode == Mode.COLD) {
            content.procedures().stream().limit(2).forEach(procedure -> {
                materialLines.add("- [" + procedure.id() + "]（程序话术，来源 " + procedure.sourceLevel() + "）"
                        + procedure.text());
                types.put(procedure.id(), "procedure");
            });
        }

        List<HintPhrase> hints = content.hintsFor(mode, request.stage());
        if (hints.isEmpty()) {
            hints = content.hintsFor(mode, null);
        }
        hints.stream().limit(3).forEach(hint -> {
            materialLines.add("- [" + hint.id() + "]（话头）" + hint.text());
            types.put(hint.id(), "hint");
        });

        List<Skill> skills = content.skills().stream().filter(skill -> skill.appliesTo(mode)).limit(3).toList();
        StringBuilder skillBlock = new StringBuilder();
        for (Skill skill : skills) {
            skillBlock.append("- ").append(skill.name()).append("：").append(skill.example())
                    .append("（反例：").append(skill.counterExample()).append("）\n");
        }

        return new PromptSlots(content.promptTemplate().id(), content.promptTemplate().userTemplate(),
                personaBlock(request), String.join("\n", materialLines), skillBlock.toString(),
                stateBlock(request), List.copyOf(types.keySet()), types);
    }

    private String personaBlock(ComposeRequest request) {
        if (request.persona() == null) {
            return "（未提供患方参数）";
        }
        List<String> lines = new ArrayList<>();
        request.persona().asMap().forEach((key, value) -> lines.add("- " + key + "：" + value));
        return String.join("\n", lines);
    }

    private String stateBlock(ComposeRequest request) {
        SessionState state = request.state();
        if (state == null) {
            return "（未提供状态）";
        }
        StringBuilder sb = new StringBuilder();
        sb.append("- 情绪：").append(state.emotion().value()).append("（").append(state.emotion().trend().label())
                .append("）\n");
        sb.append("- 舞台：").append(state.stage().label()).append("\n");
        sb.append("- 清单：").append(state.checklist().isEmpty() ? "（空）" : state.checklist().toString()).append("\n");
        sb.append("- 已强调：").append(state.emphasized().isEmpty() ? "（无）" : state.emphasized()).append("\n");
        sb.append("- 已承诺：").append(state.promised().isEmpty() ? "（无）" : String.join("；", state.promised()))
                .append("\n");
        sb.append("- 未回应质疑：").append(state.unanswered().isEmpty() ? "（无）"
                : String.join("；", state.unanswered())).append("\n");
        sb.append("- 提问次数：").append(state.askedTimes().isEmpty() ? "（无）" : state.askedTimes().toString())
                .append("\n");
        sb.append("- 当前诉求：").append(state.claims().isEmpty() ? "（未明说）" : String.join("；", state.claims()))
                .append("\n");
        sb.append("- 最近轮次：\n");
        state.recentTurns().forEach(turn -> sb.append("  ").append(turn.speaker().label()).append("：")
                .append(turn.text()).append("\n"));
        return sb.toString();
    }

    private List<Candidate> parse(String raw, List<String> rejected) {
        if (TextUtil.isBlank(raw)) {
            rejected.add("模型输出为空");
            return List.of();
        }
        JsonNode root;
        try {
            root = mapper.readTree(raw);
        } catch (JsonProcessingException e) {
            rejected.add("模型输出不是合法 JSON：" + e.getOriginalMessage());
            return List.of();
        }
        JsonNode suggestions = root.path("suggestions");
        if (!suggestions.isArray() || suggestions.isEmpty()) {
            rejected.add("模型输出缺少 suggestions 数组");
            return List.of();
        }
        List<Candidate> candidates = new ArrayList<>();
        for (JsonNode node : suggestions) {
            candidates.add(new Candidate(node.path("text").asText(""), node.path("sourceId").asText(""),
                    node.path("risk").asText("low")));
        }
        return candidates;
    }

    private Downgrade fallback(ComposeRequest request) {
        return guard.fallback(request.mode(), request.stage(), content.hintsFor(request.mode(), request.stage()),
                content.hintFallback());
    }

    private String levelOf(String id) {
        return content.cards().stream().filter(card -> card.id().equals(id))
                .map(ReferenceCard::sourceLevel)
                .findFirst()
                .or(() -> content.procedures().stream().filter(line -> line.id().equals(id))
                        .map(ProcedureLine::sourceLevel)
                        .findFirst())
                .orElse("C");
    }

    private record Candidate(String text, String sourceId, String risk) {
    }
}
