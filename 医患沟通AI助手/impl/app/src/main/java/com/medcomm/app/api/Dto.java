package com.medcomm.app.api;

import java.util.List;
import java.util.Map;

/**
 * API 的线格式（DTO）。集中在一个文件里，是为了让"前后端契约"只有一处可读、
 * 也避免十几个只有字段名的 record 散落在各处。
 *
 * <p>规则：枚举一律传英文名（前端做中文映射），时间由服务端给字符串，数值保留原始精度。
 */
public final class Dto {

    private Dto() {
    }

    public record Health(String status, String version, boolean llmEnabled) {
    }

    public record Error(String error) {
    }

    public record Catalog(List<UnitBrief> units, List<PersonaBrief> personas, List<HintLevelDto> hintLevels) {
    }

    public record UnitBrief(String id, String title, int mode, String modeLabel, int minutes, boolean sensitive,
                            String entry) {
    }

    /** 从教学系统带过来的脱敏病例信息；只展示，不参与规则判定（不引入未经核对的事实）。 */
    public record PatientView(String caseId, String name, String gender, Integer age, String diagnosis) {
    }

    public record PersonaBrief(String id, String name, String oneLine, int difficulty, String level,
                               String comprehension, int emotionStart, String chips) {
    }

    public record HintLevelDto(String id, String label) {
    }

    public record CreateSession(String unitId, String personaId, String hintLevel, PatientView patient) {
    }

    public record SafetyView(boolean sensitive, List<String> prompts, String exitInstruction, String aftercare) {
    }

    public record Opening(String speaker, String text, String anchor, int emotion) {
    }

    public record SessionView(String sessionId, UnitBrief unit, PersonaBrief persona, SafetyView safety,
                              Opening opening, PatientView patient, State state, List<Turn> transcript) {
    }

    public record SessionDetail(UnitBrief unit, PersonaBrief persona, PatientView patient, State state,
                                List<Turn> transcript) {
    }

    public record TurnRequest(String text, int silentSeconds) {
    }

    public record TurnView(Judgment judgment, Reaction reaction, List<String> markers, List<String> warnings,
                           Suggestions suggestions, State state, List<Turn> transcript, List<String> notes) {
    }

    public record Judgment(String type, String label, List<String> basis, boolean escalates, String ruleId) {
    }

    public record Reaction(String speaker, String text, String anchor, int emotion) {
    }

    public record Suggestions(List<String> materialIds, List<Suggestion> items, Downgrade downgrade,
                              List<String> rejected) {
    }

    public record Suggestion(String text, Source source, String risk) {
    }

    public record Source(String type, String id, String level) {
    }

    public record Downgrade(String kind, String text) {
    }

    public record State(List<String> claims, Emotion emotion, Map<String, String> checklist,
                        List<String> emphasized, List<String> promised, List<String> unanswered,
                        Map<String, Integer> askedTimes, List<RecentTurn> recentTurns, String stage) {
    }

    public record Emotion(int value, String trend) {
    }

    public record RecentTurn(String speaker, String text, String judgment, boolean effective) {
    }

    public record Turn(int seq, String speaker, String text, String judgment, int emotionAfter,
                       List<String> markers, List<String> warnings) {
    }

    public record Report(List<Banned> banned, Coverage coverage, List<Trajectory> trajectory, List<String> markers,
                         Hardness hardness, Comparison comparison, Gate gate, String level, String markdown) {
    }

    public record Banned(int seq, String ruleId, String quote, String judgment) {
    }

    public record Coverage(List<String> mentioned, List<String> emphasized, List<String> missing, double rate) {
    }

    public record Trajectory(int seq, int emotionAfter, String label) {
    }

    public record Hardness(double score, List<String> reasons) {
    }

    public record Comparison(List<String> missing, List<String> extra, List<String> better) {
    }

    public record Gate(boolean pass, List<String> doors, List<String> failedDoors, List<String> notes) {
    }

    public record Playback(List<Segment> segments) {
    }

    public record Segment(int seq, String speaker, int sentenceIndex, String text) {
    }

    public record Exit(String sessionId, String reason, String at, String aftercare) {
    }
}
