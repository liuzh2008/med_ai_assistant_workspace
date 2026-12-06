# 听懂 · 医患沟通训练（前端）

医患沟通支持系统的训练前端：选单元 / 画像 / 提示强度，进入一场对话训练，结束后看门槛报告与逐句回放。
构建产物 `dist/` 由后端 Spring Boot 作为静态资源托管在**同一端口**，接口全部走同源相对路径 `/api/...`，不写死端口、不使用 CDN。

## 技术栈

- Vue 3（`^3.5`）+ Vite（`^6`）+ `@vitejs/plugin-vue`
- `vue-router@^4`，**hash 模式**（`createWebHashHistory`），后端静态托管下刷新安全
- `element-plus@^2.9` + `@element-plus/icons-vue`
- 无 axios：`src/api/client.js` 用原生 `fetch` 封装 `get` / `post`，统一错误提示
- 无 TypeScript、无外部字体/图片，图标全部来自 Element Plus 图标库或内联 SVG

## 目录

```
impl/web/
├── index.html
├── package.json
├── vite.config.js          # base '/'、dev 代理 /api → 8090
├── README.md
├── src/
│   ├── main.js             # 挂载 Element Plus（中文 locale）与全局图标
│   ├── App.vue
│   ├── router/index.js     # 四个路由（hash 模式）
│   ├── api/
│   │   ├── client.js       # fetch 封装 + 统一错误提示
│   │   └── labels.js       # 所有枚举 → 中文映射的唯一来源
│   ├── styles/base.css     # 配色变量、卡片、徽标、全局排版
│   ├── components/
│   │   ├── StatePanel.vue      # 情绪 / 清单 / 承诺 / 未回应 / 提问次数 / 舞台
│   │   ├── SuggestionList.vue  # 建议卡、来源徽标、降级话头、空态
│   │   ├── ChatBubble.vue      # 医生右 / 家属左，判定与标记徽标
│   │   └── EmotionBar.vue      # 1–5 情绪条 + 趋势箭头
│   └── views/
│       ├── HomeView.vue        # 三步选择 → 创建会话
│       ├── SessionView.vue     # 训练对话
│       ├── ReportView.vue      # 门槛 + 三条线 + 三栏 + 生硬度
│       └── PlaybackView.vue    # 按句回放
```

## 开发

要求 Node 18+（本机验证版本 Node v24.11.1、npm 11.6.2）。

```bash
cd "D:\MedAiAssistant 1.0 BS\医患沟通AI助手\impl\web"
npm install
npm run dev
```

- 开发地址：`http://localhost:5173`
- **需要后端在 `http://localhost:8090` 运行**：`vite.config.js` 已把 `/api` 代理到 `http://localhost:8090`（`changeOrigin: true`），前端代码里始终写相对路径 `/api/...`。
- 后端不在 8090 时，页面顶部会显示「健康检查不可用」，接口请求以可见错误提示报错，不会白屏。
- 如果 npm 安装超时，可指定镜像重试：`npm install --registry=https://registry.npmmirror.com`。

## 构建

```bash
npm run build
```

- 产物输出到 `dist/`（`dist/index.html` + `dist/assets/*`），`base` 固定为 `/`，因此 `index.html` 中引用的是 `/assets/...` 根路径。
- 部署：把 `dist/` 内文件放到 Spring Boot 的静态资源目录（如 `src/main/resources/static/`），由后端同端口提供 `/` 与 `/assets/**`；`/api/**` 由后端控制器处理。
- hash 路由不依赖服务端 rewrite，刷新 `/#/session/s-1` 仍能直接打开。
- 本地预览构建结果：`npm run preview`（无后端时接口会报错，仅用于看静态资源是否加载）。

## 路由表

| 路由 | 页面 | 说明 |
| --- | --- | --- |
| `/#/` | `HomeView` | 单元 / 画像 / 提示强度三步选择，三者齐全才能开始 |
| `/#/session/:id` | `SessionView` | 训练对话、发送、沉默 8 秒、建议与状态面板、退出 |
| `/#/report/:id` | `ReportView` | 通过/未通过门槛、三条线、三栏对比、生硬度、导出 Markdown |
| `/#/playback/:id` | `PlaybackView` | 按句列表 + 当前轮全文与判定，可筛选医生/家属 |

## 页面与 API 对应关系

所有请求由 `src/api/client.js` 的 `api` 对象发出，路径均为同源相对路径。

| 页面 / 动作 | API | 使用字段 |
| --- | --- | --- |
| 首页健康徽标 | `GET /api/health` | `status`、`version`、`llmEnabled`（失败不阻塞） |
| 首页三步选择 | `GET /api/catalog` | `units`、`personas`、`hintLevels` |
| 首页「开始训练」 | `POST /api/sessions` | body `{unitId, personaId, hintLevel}`；返回 `sessionId`、`unit`、`persona`、`safety`、`opening`、`state`、`transcript` |
| 会话页载入/刷新 | `GET /api/sessions/{id}` | `unit`、`persona`、`state`、`transcript` |
| 会话页「发送」/「沉默 8 秒」 | `POST /api/sessions/{id}/turns` | body `{text, silentSeconds}`；消费 `judgment`、`reaction`、`markers`、`warnings`、`suggestions`、`state`、`transcript`、`notes` |
| 会话页「退出训练」/敏感弹窗「退出」 | `POST /api/sessions/{id}/exit` | body `{reason}`；展示返回的 `aftercare` |
| 报告页 | `GET /api/sessions/{id}/report` | `banned`、`coverage`、`trajectory`、`markers`、`hardness`、`comparison`、`gate`、`level`、`markdown` |
| 回放页 | `GET /api/sessions/{id}/playback` + `GET /api/sessions/{id}` | `segments`；用会话 `transcript` 关联每轮判定 |

说明：

- `safety` 与 `hintLevel` 只在创建会话的响应里出现，`GET /api/sessions/{id}` 不含。首页创建成功后会把它们写入 `sessionStorage`（键 `med-comm-session:{id}`），会话页/报告页优先读取，刷新后仍能显示提示强度与敏感单元事前提示；`sessionStorage` 不可用时退化为仅用 GET 数据。
- `POST .../turns` 的 `suggestions` 为 `null` 时**不渲染建议区**；`downgrade.kind !== "无"` 时显示「降级话头」。
- 报告页显式标注「本报告只报命中，不给总分」；`comparison.better` 为空时显示「无（没有更好不硬凑）」。
- 所有枚举中文映射集中在 `src/api/labels.js`（判定、趋势、清单状态、舞台、提示强度、模式、等级、来源类型、风险）。

## 交互与错误处理约定

- 会话页：`Ctrl+Enter` 发送；发送中禁用输入与按钮并显示 loading；发送失败用 `ElMessage.error` 提示且**保留输入内容**。
- 敏感单元：进入会话先弹事前提示（列出 `safety.prompts`），可「我了解，开始」或「退出」。
- 退出训练：二次确认 → 调用退出接口 → 弹窗展示 `aftercare` → 确认后回首页。
- 报告页导出 Markdown：优先 `navigator.clipboard.writeText`；不可用时弹出只读 textarea 供手动复制。
- 所有页面都有加载态、错误态与重试按钮；接口失败不会白屏。
- 建议来源徽标：`card / hint / procedure`，等级 A/B/C/D，风险低/中/高配色区分。

## 视觉

浅灰底 `#f4f6fa`、白色卡片、主色 `#2f6bff`、圆角 10px、轻阴影；判定颜色：接住绿、敷衍橙、承诺红、定性紫、给事实蓝、给程序青、反问红、沉默灰。窄屏（≥360px）下右侧面板折到对话下方，页面无横向滚动。
