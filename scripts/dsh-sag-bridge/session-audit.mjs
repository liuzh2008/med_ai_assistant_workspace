import { execFileSync } from 'node:child_process';
import path from 'node:path';

/**
 * 读取 DSH 会话日志并核对 SAG 工具使用约束。
 *
 * 与测试期审计同口径：技能已加载；只允许 skill + 指定 SAG 库；
 * patient search 必须 mode=fast 且 paths 限定到患者根目录。
 *
 * @param {{sessionFile: string, patientRoot: string, allowed: string[], required: Record<string, number>}} input
 * @returns {{checks: Record<string, boolean>, sag: object, toolCallCounts: object, disallowedTools: object, skillNames: string[], argParseErrors: number, eventCount: number}}
 */
export function auditSession({ sessionFile, patientRoot, allowed, required }) {
  const expectedRoot = path.posix.normalize(String(patientRoot)).replace(/\/+$/, '');
  const allowedLibraries = new Set((allowed || []).map((s) => String(s).trim()).filter(Boolean));
  const requiredMap = required || {};

  const text = execFileSync('zstd', ['-dc', sessionFile], {
    encoding: 'utf8',
    maxBuffer: 256 * 1024 * 1024,
  });
  const events = [];
  for (const line of text.split(/\r?\n/)) {
    if (!line.trim()) continue;
    try { events.push(JSON.parse(line)); } catch { /* ignore malformed line */ }
  }

  const withinCase = (p) => {
    const n = path.posix.normalize(String(p)).replace(/\/+$/, '');
    return n === expectedRoot || n.startsWith(expectedRoot + '/');
  };
  const asArray = (v) => {
    if (Array.isArray(v)) return v;
    if (typeof v === 'string' && v) return [v];
    return [];
  };
  const allowedTool = (name) => {
    if (name === 'skill') return true;
    if (name === 'mcp__sag-patient__search' || name === 'mcp__sag-patient__folders') return true;
    if (name === 'mcp__sag-habits__search' || name === 'mcp__sag-habits__folders') return allowedLibraries.has('habits');
    if (name === 'mcp__sag-guidelines__search' || name === 'mcp__sag-guidelines__folders') return allowedLibraries.has('guidelines');
    return false;
  };

  const toolCallCounts = {};
  const disallowed = {};
  const skillNames = [];
  const sag = {
    patientSearch: { calls: 0, modeFast: 0, pathScoped: 0, pathViolations: 0, missingPaths: 0 },
    habitsSearch: { calls: 0, modeFast: 0 },
    guidelinesSearch: { calls: 0, modeFast: 0 },
    patientFolders: { calls: 0, pathScoped: 0, missingPath: 0, pathViolations: 0 },
    habitFolders: { calls: 0, pathScoped: 0, missingPath: 0, pathViolations: 0 },
    guidelineFolders: { calls: 0, pathScoped: 0, missingPath: 0, pathViolations: 0 },
  };
  let argParseErrors = 0;
  let invalidArgType = 0;

  for (const e of events) {
    if (e.type !== 'tool/call') continue;
    const d = e.data ?? {};
    const name = d.name ?? '?';
    toolCallCounts[name] = (toolCallCounts[name] ?? 0) + 1;
    if (!allowedTool(name)) disallowed[name] = (disallowed[name] ?? 0) + 1;

    let a = d.arguments;
    if (typeof a === 'string') {
      try { a = JSON.parse(a); } catch { argParseErrors++; a = null; }
    }
    if (!a || typeof a !== 'object') {
      if (name !== 'skill') invalidArgType++;
      continue;
    }

    if (name === 'skill') {
      if (a.name) skillNames.push(a.name);
      continue;
    }
    if (name === 'mcp__sag-patient__search') {
      sag.patientSearch.calls++;
      if (a.mode === 'fast') sag.patientSearch.modeFast++;
      const paths = asArray(a.paths);
      if (!paths.length) sag.patientSearch.missingPaths++;
      else if (paths.every(withinCase)) sag.patientSearch.pathScoped++;
      else sag.patientSearch.pathViolations++;
    } else if (name === 'mcp__sag-habits__search') {
      sag.habitsSearch.calls++;
      if (a.mode === 'fast') sag.habitsSearch.modeFast++;
    } else if (name === 'mcp__sag-guidelines__search') {
      sag.guidelinesSearch.calls++;
      if (a.mode === 'fast') sag.guidelinesSearch.modeFast++;
    } else if (name === 'mcp__sag-patient__folders') {
      sag.patientFolders.calls++;
      if (!a.path) sag.patientFolders.missingPath++;
      else if (withinCase(a.path)) sag.patientFolders.pathScoped++;
      else sag.patientFolders.pathViolations++;
    } else if (name === 'mcp__sag-habits__folders') {
      sag.habitFolders.calls++;
      if (!a.path) sag.habitFolders.missingPath++;
      else if (withinCase(a.path)) sag.habitFolders.pathScoped++;
      else sag.habitFolders.pathViolations++;
    } else if (name === 'mcp__sag-guidelines__folders') {
      sag.guidelineFolders.calls++;
      if (!a.path) sag.guidelineFolders.missingPath++;
      else if (withinCase(a.path)) sag.guidelineFolders.pathScoped++;
      else sag.guidelineFolders.pathViolations++;
    }
  }

  const checks = {
    skillLoaded: skillNames.includes('sag-wiki-retrieval'),
    patientSearchMin: sag.patientSearch.calls >= (requiredMap.patient ?? 0),
    patientSearchMax: sag.patientSearch.calls <= (requiredMap.patientMax ?? Infinity),
    habitsSearchMin: sag.habitsSearch.calls >= (requiredMap.habits ?? 0),
    habitsSearchMax: sag.habitsSearch.calls <= (requiredMap.habitsMax ?? Infinity),
    guidelinesSearchMin: sag.guidelinesSearch.calls >= (requiredMap.guidelines ?? 0),
    guidelinesSearchMax: sag.guidelinesSearch.calls <= (requiredMap.guidelinesMax ?? Infinity),
    patientAllModeFast: sag.patientSearch.calls === sag.patientSearch.modeFast,
    // 0 次患者检索在 required.patient=0（B 模式）下允许。
    patientAllScoped: sag.patientSearch.calls === 0 || (sag.patientSearch.pathScoped === sag.patientSearch.calls
      && sag.patientSearch.pathViolations === 0 && sag.patientSearch.missingPaths === 0),
    patientFoldersMax: sag.patientFolders.calls <= (requiredMap.patientFoldersMax ?? Infinity),
    patientFoldersScoped: sag.patientFolders.calls === 0
      || (sag.patientFolders.missingPath === 0 && sag.patientFolders.pathViolations === 0),
    habitsAllModeFast: sag.habitsSearch.calls === sag.habitsSearch.modeFast,
    guidelinesAllModeFast: sag.guidelinesSearch.calls === sag.guidelinesSearch.modeFast,
    noDisallowedTools: Object.keys(disallowed).length === 0,
  };

  return {
    checks,
    sag,
    toolCallCounts,
    disallowedTools: disallowed,
    skillNames,
    argParseErrors,
    eventCount: events.length,
  };
}
