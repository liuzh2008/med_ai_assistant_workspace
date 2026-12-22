# TDD实施记录-DSH平台分册06-P0-1-systemd实例生命周期适配器-20261222

**状态：** 已实现、已测试；首轮代码审查不通过，整改后结论为**有条件通过**（同 UID/root-only 安全边界未关闭）；**尚未部署到测试服**。
**日期：** 2026-12-22
**范围：** [DSH平台测试服部署验收方案](../../DSH平台测试服部署验收方案-20261222.md) §4.1 的 P0-1 代码前置项。
**提交：** 根仓库 `f938f88`（初版实现）、`fd05770`（审查整改）、`11cdf17`（Node 22 心跳定时器修复）。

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

- 真实 systemd 单元的安装、daemon-reload、start/stop/is-active，以及以受控 sudo 调用 helper 的上线级验证尚未做（需要阶段 1 备份和部署）。
- 通过 worker 的真实 systemd 计划切换/故障切换、worker 重启恢复、C 实例启动后的 SAG/模型链路尚未做。
- NInfer 上游从测试服不可达；04 网关和全量验收处于 No-Go。
- 真实审计/患者会话保留策略与清理命令未做自动执行。

## 4. 安全边界（部署前必须确认）

当前实现中 worker 与 DSH 实例均以 `liuzh2008` 运行；runtime token 与 `lifecycle-state.json` 为 0600，`DSH_RUNTIME_STATE_DIR` 已从 DSH 子进程环境剥离，日志默认不转发，sudo 仍只允许固定 helper。但同一 UID 的 DSH 进程理论上仍可读这些文件或调用 helper；方案 §4.1 要求的 root-only 隔离**尚未实现**，需要独立 DSH UID / root helper 方案。测试服部署前需确认接受该风险并记录为测试环境例外，或先完成分离 UID/root-only 扩展。

## 5. 关联

- 首轮/整改代码审查报告：[2026-12-22-DSH平台分册06-P0-1-systemd生命周期适配器代码审查.md](../../../../med_ai_assistant_1.0_bs_backend/doc/代码审查/2026-12-22-DSH平台分册06-P0-1-systemd生命周期适配器代码审查.md)
- 测试服预检：[DSH平台测试服0.3.0与Oracle预检-20261222.md](../../DSH平台测试服0.3.0与Oracle预检-20261222.md)
- 部署方案：[DSH平台测试服部署验收方案-20261222.md](../../DSH平台测试服部署验收方案-20261222.md)
- 部署登记：[部署清单.md](../../../部署清单.md)
