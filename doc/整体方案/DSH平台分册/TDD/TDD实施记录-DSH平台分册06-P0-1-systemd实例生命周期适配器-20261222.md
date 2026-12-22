# TDD实施记录-DSH平台分册06-P0-1-systemd实例生命周期适配器-20261222

**状态：** 已实现、已测试；首轮代码审查不通过，整改后结论为**有条件通过**（同 UID/root-only 安全边界未关闭）；**已部署到测试服并完成真实 systemd A/B、计划/故障切换与 worker 重启恢复（2026-12-22）**；生产不放行。
**日期：** 2026-12-22
**范围：** [DSH平台测试服部署验收方案](../../DSH平台测试服部署验收方案-20261222.md) §4.1 的 P0-1 代码前置项。
**提交：** 根仓库 `f938f88`（初版实现）、`fd05770`（审查整改）、`11cdf17`（Node 22 心跳定时器修复）、`cdc7261`（测试服实例模板与 04 网关部署配置）、`cfdbe0d`（交接会话目录 700）、`1be702c`（retired 不重复 orphan）。

## 1. 需求与边界

P0-1 需要让 06 的 worker 能在测试服通过 systemd 模板单元完成：

- 加载 A/B 初始实例并等待 bootstrap URL；
- 计划/故障切换后停止旧 active、补新空热备 C；
- worker 重启后从持久状态恢复当前角色，而不是退回静态初始配置；
- 仅通过受限 sudo 启停专用 `medai-dsh-web@*` 单元；
- bootstrap token 不进入仓库、普通日志或 lifecycle 状态文件。

默认路径未启用；仅 `BRIDGE_LIFECYCLE=systemd` 时，worker 主入口才创建并 prepare 该适配器。未启用时仍使用 `BRIDGE_INSTANCES`/`DshProcessManager` 旧路径。

## 2. 实现内容

| 文件 | 作用 |
|---|---|
| `scripts/dsh-sag-bridge/systemd-lifecycle.mjs` | systemd 模板单元生命周期、状态文件、端口/ID 分配、启动等待、孤儿对账、旧 active 退休记录、并发锁 |
| `scripts/dsh-sag-bridge/systemd-dsh-instance.mjs` | systemd 包装：启动 DSH Web、捕获 bootstrap URL、写 0600 runtime 状态、默认不转发子进程日志 |
| `scripts/dsh-sag-bridge/medai-dsh-control` | root-owned 固定 helper，自己校验动作/单元/参数后调用 systemctl；sudoers 只放行该 helper |
| `scripts/dsh-sag-bridge/medai-dsh-web@.service` | DSH 实例模板单元；`Restart=no`，不 enable |
| `scripts/dsh-sag-bridge/medai-dsh-worker-systemd.service` | systemd 生命周期模式 worker 单元（不设置 `NoNewPrivileges=true`） |
| `scripts/dsh-sag-bridge/medai-dsh-instance.sudoers` | 只允许 liuzh2008 以 root 调用固定 helper |
| `scripts/dsh-sag-bridge/medai-dsh-runtime.conf` | `/run/medai-dsh` tmpfiles 目录 |
| `scripts/dsh-sag-bridge/worker.mjs` | 注入生命周期、配置预校验、补位重试调用、替换实例缓存回收 |
| `scripts/dsh-sag-bridge/hot-standby-switch.mjs` | `onPoolChanged` 持久化、切换期间 pair 不对外领取、补位 pending/周期重试 |
| `scripts/dsh-sag-bridge/README.md` | 部署文件、固定路径、环境变量、保留/孤儿、调试开关与安全边界说明 |
| `scripts/dsh-sag-bridge/test/*` | 生命周期/包装/切换/worker 失败注入、并发、helper 拒绝越权测试 |

关键行为：

- `lifecycle-state.json` 保存实例元数据、角色、`nextPort/nextSeq`、`orphans`、`retired`；**不含 token/URL/患者正文**。
- runtime token 状态文件为 0600；包装脚本默认不转发 DSH stdout/stderr，调试开关 `DSH_INSTANCE_FORWARD_LOGS=1` 才转发且仍脱敏 token。
- 切换期间 `isAccepting` 对所在 pair 返回 false，避免角色持久化失败回退窗口内 B 仍被 worker 领取。
- `createStandby` 对复制/启动失败清理半成品；若无法确认旧单元停止，保留现场并推进分配游标；`prepare()` 对账状态外 env/runtime/单元并记录 `orphans`。
- 补新 C 失败会进入 `refillPending`，由 worker loop 调用 `retryPendingRefills()` 周期重建，成功后替换旧 standby。
- 旧 active home 记录到 `retired`，默认保留审计，不自动删除；按运维保留策略人工清理。

## 3. 验证证据

### 3.1 单元测试

- 开发机 Windows（Node v24.11.1）：`node --test scripts/dsh-sag-bridge/test/*.test.mjs` → 150 通过、2 跳过（helper 的 shell 测试在 Windows 跳过；真实 DSH 集成 opt-in 跳过）、0 失败。
- 测试服 Linux（Node v22.23.2）：同一套测试 → 151 通过、1 跳过（opt-in 真实 DSH 集成）、0 失败；helper 拒绝额外参数/非法单元/非法动作测试通过。
- 已覆盖：prepare/角色恢复、切换期间不暴露 B、状态持久化失败回退、补位失败重试、补位失败清理与游标推进、状态外 env/runtime 对账、N+N 并发补位、helper 越权拒绝、worker 主循环补位重试。

### 3.2 测试服隔离验证

- `visudo -cf` 校验 sudoers 样例通过。
- `systemd-analyze verify` 校验两个 unit 文件通过（无输出/无错误）。
- DSH 0.3.0-rc.4 隔离 Web API 冒烟全部通过（create/list/selectModel/follow/prompt/page/cancel；临时端口 3141）。
- 包装脚本隔离冒烟通过（临时端口 3142）：bootstrap、认证、list、runtime 0600、日志无 token、SIGTERM 后退出并删除 runtime。
- 详细预检见 [DSH平台测试服0.3.0与Oracle预检-20261222.md](../../DSH平台测试服0.3.0与Oracle预检-20261222.md)。

### 3.3 未验证/阻塞

- 真实 systemd 单元的安装、daemon-reload、start/stop/is-active，以及受限 helper 调用：**2026-12-22 已在测试服验证通过**（A/B 实例由 worker 通过 helper 启动）。但测试服部署账户同时具备 `ALL=(ALL) NOPASSWD:ALL`，helper 只约束 worker 代码路径，不是主机级 sudo 隔离。
- 通过 worker 的真实 systemd 计划切换/故障切换、worker 重启恢复、C 实例启动后的 SAG/模型链路：2026-12-22 已通过；计划切换 task 288/290、故障切换 task 289、worker 重启恢复、A/B/C/D 生命周期均有记录。
- NInfer 上游：已按用户决定改为开发机本地模型 `100.66.1.3:5080`，从测试服可达；04 网关已部署并通过最小任务验证。
- 真实审计/患者会话保留策略与清理命令未做自动执行。

## 4. 安全边界（部署前必须确认）

当前实现中 worker 与 DSH 实例均以 `liuzh2008` 运行；runtime token 与 `lifecycle-state.json` 为 0600，`DSH_RUNTIME_STATE_DIR` 已从 DSH 子进程环境剥离，日志默认不转发，代码路径通过固定 helper 调用。但同一 UID 的 DSH 进程理论上仍可读这些文件或调用 helper；测试服还同时存在 `/etc/sudoers.d/liuzh2008-nopasswd` 的 `ALL=(ALL) NOPASSWD:ALL`，**受限 helper 不构成主机级权限隔离**。方案 §4.1 要求的 root-only 隔离**尚未实现**；用户已确认接受测试环境例外。生产或正式切换前仍需独立 DSH UID、root-only token/state，并移除全局 sudo。

## 5. 测试服系统级验证（2026-12-22）

- 已安装 `medai-dsh-web@.service`、`medai-dsh-worker-systemd.service`、root-owned `/usr/local/libexec/medai-dsh-control`、`/etc/sudoers.d/medai-dsh-instance`（`visudo -c` 通过）与 `/etc/tmpfiles.d/medai-dsh.conf`。
- worker 以 `BRIDGE_LIFECYCLE=systemd`、`BRIDGE_EXECUTION_MODE=web` 启动；通过 helper 启动 `medai-dsh-web@a1`、`@b1`，分别监听 `127.0.0.1:3131/3132`；runtime 文件 0600；`lifecycle-state.json` 为 active `a1`、standby `b1`。
- A/B 的 DSH Web `session/list` 正常；B 未创建业务 session。task 266/267/268 均经 active `a1` 完成，task 266 的 `AuditJson` 记录 `skillLoaded=true`、`patientAllScoped=true`、`noDisallowedTools=true`。
- 旧桥接已切为 web（`/generate` 409）；worker 通过 root helper 的启动日志已实际出现，无 bootstrap token。
- 06 切换实际验证：task 288 计划切换 `a1→b1`（mode handoff、stop/refill、新 `p1-s1`）；暂停 `b1` 触发 failover（`SOURCE_NOT_QUIET`、mode new-session、新 active `p1-s1`/standby `p1-s2`，旧 `b1` session 保留且未被复制）；task 289 新会话完成；权限修复后 task 290 再次计划切换到 `p1-s2`/`p1-s3`，副本 session 目录 700；final active `p1-s2`/standby `p1-s3`、orphan 0、retired 3。DSH 0.3.0 follow 无显式 `model/selection` 事件，B 的 `request/header` 显示 provider `local-ninfer`/model `qwen4-35b-a3b`。
- 额外修复：`cfdbe0d` 会话交接复制目录权限 700；`1be702c` retired home 不重复记录 orphan。两处均已在测试服 Linux 跑对应单元测试通过（5/5、11/11）。

## 6. 关联

## 5. 关联

- 首轮/整改代码审查报告：[2026-12-22-DSH平台分册06-P0-1-systemd生命周期适配器代码审查.md](../../../../med_ai_assistant_1.0_bs_backend/doc/代码审查/2026-12-22-DSH平台分册06-P0-1-systemd生命周期适配器代码审查.md)
- 测试服预检：[DSH平台测试服0.3.0与Oracle预检-20261222.md](../../DSH平台测试服0.3.0与Oracle预检-20261222.md)
- 部署方案：[DSH平台测试服部署验收方案-20261222.md](../../DSH平台测试服部署验收方案-20261222.md)
- 部署登记：[部署清单.md](../../../部署清单.md)
