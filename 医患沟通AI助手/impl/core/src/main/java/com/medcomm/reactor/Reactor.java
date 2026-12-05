package com.medcomm.reactor;

import com.medcomm.content.BannedLibrary;
import com.medcomm.content.ReactorLine;
import com.medcomm.content.ReactorLineLibrary;
import com.medcomm.judge.Judgment;
import com.medcomm.persona.Persona;
import com.medcomm.session.Emotion;
import com.medcomm.session.SessionState;
import java.util.ArrayList;
import java.util.List;
import java.util.Optional;

/**
 * 家属反应（规则版，T12 / T13）。
 *
 * <p>核心判断：难点不在"让 AI 像人"，在"不让 AI 太好人"。LLM 的默认人格是配合的，
 * 而真实家属恰恰相反——你道歉它可能加码，你解释它可能更怒。所以 P2 先把反应权从模型手里收走：
 * 台词全从锚点库取，选哪一句由判定与不可让步项决定。
 *
 * <p>不可让步项由状态机锁定：句子里只要带让步词，或锚点标了 concedes，一律不许用。
 *
 * <p>情绪只有一个主人：状态机。反应模块只读 state 里的情绪值，不自己再加一次增量——
 * 两处都能改情绪，就等于两套真相，回放时一定对不上。
 */
public final class Reactor {

    private final ReactorLineLibrary lines;
    private final BannedLibrary banned;

    public Reactor(ReactorLineLibrary lines, BannedLibrary banned) {
        this.lines = lines;
        this.banned = banned;
    }

    public Reaction react(Judgment judgment, SessionState state, Persona persona) {
        return react(judgment, state, persona, null);
    }

    /**
     * @param preferredAnchorId 指定锚点（例如开场句）；为空则按"判定→锚点"映射取。
     */
    public Reaction react(Judgment judgment, SessionState state, Persona persona, String preferredAnchorId) {
        if (state == null) {
            throw new IllegalArgumentException("state 不能为空");
        }
        List<String> notes = new ArrayList<>();
        String anchorId = preferredAnchorId;
        if (anchorId == null || anchorId.isBlank()) {
            anchorId = judgment == null
                    ? lines.openingAnchor()
                    : lines.judgmentMap().get(judgment.type().name());
        }
        Optional<ReactorLine> selected = lines.anchor(anchorId);

        boolean locked = persona != null && persona.hasNonNegotiables();
        if (selected.isPresent() && locked && concedes(selected.get())) {
            notes.add("锚点 " + selected.get().id() + " 让步，违反不可让步项，重取同组台词");
            selected = firstHolding(selected.get().group());
        }
        if (selected.isEmpty()) {
            selected = lines.opening();
            notes.add("锚点缺失，退回开场句（缺口需回填台词库）");
        }
        ReactorLine line = selected.orElseThrow(() -> new IllegalStateException("台词库为空：至少要有开场句"));

        int emotionAfter = state.emotion().value();

        return new Reaction(persona == null ? null : persona.id(), line.text(), line.id(), emotionAfter, false, notes);
    }

    private Optional<ReactorLine> firstHolding(String group) {
        for (ReactorLine line : lines.inGroup(group)) {
            if (!concedes(line)) {
                return Optional.of(line);
            }
        }
        // 同组都让步时，宁可用开场句也不许松口
        return lines.opening().filter(line -> !concedes(line));
    }

    private boolean concedes(ReactorLine line) {
        return line.concedes() || banned.concessionIn(line.text()).isPresent();
    }

    public ReactorLineLibrary library() {
        return lines;
    }
}
