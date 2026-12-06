# MockMate：AI 模拟面试与答辩训练平台

《Web 应用技术》课程项目。技术栈为 Angular 22、Fastify 5、TypeScript、PostgreSQL 16 和 Drizzle ORM。

目前可本地运行，包含：

- 注册、登录、退出（JWT 放在 HttpOnly Cookie）
- 新建面试：技术面试、HR 面试、项目答辩三种场景，可选难度、题数和背景材料
- 面试间：面试官的话通过 SSE 逐字流式输出，由服务端决定追问、换题或收尾。支持暂停、继续和超时提示。
- 评估报告：五维雷达图、逐题点评，并用荧光笔标出回答中说得好的句子
- 练习台：统计、成长曲线、分页的练习记录，以及"继续未完成面试"的入口
- 题库：教练维护题目和参考要点，管理员审核公开题库，学员可在新建面试时选择可用题库
- 训练营：教练发布任务并点评面试报告，学员凭邀请码加入并查看排行榜
- 管理后台：用户角色、题库审核、平台统计、AI 每日额度和审计日志
- 账号设置：更新昵称、目标岗位和密码
- 材料库：上传 PDF、Markdown 或 TXT，预览提取文字和技能词，在新建面试时选择使用

## 目录

```
mockmate/
├── server/            Fastify API
│   ├── src/
│   │   ├── ai/        AI Provider 抽象：mock.ts（默认）与 openai.ts（OpenAI 兼容接口）
│   │   ├── interview/ 面试状态机（纯函数，便于测试）
│   │   ├── routes/    认证、会话、统计、题库、训练营、材料与管理
│   │   ├── schemas.ts 请求与 AI 输出的 JSON Schema
│   │   ├── db.ts      PostgreSQL 连接与迁移入口
│   │   └── db-schema.ts  Drizzle 表结构
│   ├── drizzle/       PostgreSQL 迁移文件
│   └── test/          接口测试（node:test + fastify.inject）
├── web/               Angular 前端
│   └── src/app/
│       ├── core/      模型、API 服务、守卫、错误类型
│       ├── shared/    雷达图、曲线、Logo
│       ├── layout/    登录后的外壳
│       └── pages/     landing / auth / dashboard / new-interview / interview / report
└── deploy/            Nginx 配置示例
```

## 本地运行

需要 Node.js 24 或更高版本和 PostgreSQL 16。新环境需先创建 PostgreSQL 开发库，再参考 `server/.env.example` 配置 `server/.env` 中的 `DATABASE_URL`。

Windows 上双击项目根目录的 [start-local.cmd](start-local.cmd)。脚本复用已启动的服务，按需启动本机 PostgreSQL、安装缺失的依赖并执行数据库迁移。前后端就绪后会打开 `http://localhost:4200/`。启动日志在 `server/data/local-start/`。也可以在 PowerShell 执行 `.\start-local.cmd -NoBrowser`，只启动服务。

双击 [stop-local.cmd](stop-local.cmd) 可依次关闭配套启动脚本登记的前端、后端和 PostgreSQL。已经运行的数据库与其他进程保持原样。此前手动启动的服务可在对应终端中关闭。

手动启动时，先启动 `DATABASE_URL` 配置的 PostgreSQL，再用两个终端分别启动后端和前端。

```bash
# 终端 1：后端，http://127.0.0.1:3000
cd server
npm install
npm run db:migrate
npm run dev

# 终端 2：前端，http://localhost:4200（/api 会代理到后端）
cd web
npm install
npm start
```

默认使用 **Mock AI**，不联网也能完整跑通流程。接入真实大模型时，将 `server/.env.example` 复制为 `server/.env`，填写服务商的 `AI_API_KEY`、`AI_BASE_URL` 和 `AI_MODEL` 后重启后端。`AI_BASE_URL` 填写接口基址，后端会追加 `/chat/completions`。所选模型需要支持流式回复和 JSON 对象输出。

访问 `GET /api/health` 可确认当前选中的 AI 实现，`openai-compatible` 表示后端已选用真实接口。再使用测试材料完成一场面试，确认提问、追问和评估报告都能生成，以验证服务商连接。平时运行 `npm test` 无需模型密钥，测试会在本地模拟兼容接口的流式分片、中断和评分重试。

要体验管理后台，可在 `server/.env` 中设置 `ADMIN_EMAILS=admin@example.com`，重启后端后用该邮箱注册。登录管理员账号，在「管理」中可将其他账号设为教练。已有账号可以在 `server/` 中运行 `npm run set-role -- 邮箱 admin` 调整角色。

`AI_DAILY_QUOTA` 提供每人每日的默认 AI 额度。管理员在后台修改后，PostgreSQL 中保存的额度立即生效，并在重启后继续使用。设为 `0` 会暂停 AI 练习。练习台显示剩余额度，额度按服务器本地时间零点重置。

已有 SQLite 数据时，可在执行数据库结构迁移后，从 `server/` 运行 `npm run db:import-sqlite -- data/mockmate.db`，一次导入到空的 PostgreSQL 库。导入只读源文件，目标库已有业务数据时会拒绝覆盖。迁移记录见 [PostgreSQL 迁移与并发约束](docs/开发记录/01-PostgreSQL迁移与并发约束.md)。

## 测试与检查

后端集成测试使用真实 PostgreSQL。`TEST_DATABASE_URL` 应指向专用测试库，测试账号需要 `CREATEDB`，用于创建和清理各用例的隔离库。

```bash
cd server && npm run typecheck && npm test   # 接口测试：认证、401/403/404/409、完整面试流程、AI 输出校验失败返回 502
cd web && npx ng build && npx ng test --watch=false
```

浏览器测试在生成前端生产构建后运行 `npm run test:e2e`。测试使用 Mock AI 和独立 PostgreSQL 数据库。设置 `MOCKMATE_E2E_ORIGIN` 可对启动后的测试环境运行同一套用例。 [E2E 记录](docs/开发记录/08-E2E测试与CI.md)

## 接口一览

| Method | URI | 说明 |
|---|---|---|
| POST | `/api/auth/register` | 注册，201；邮箱重复返回 409 |
| POST | `/api/auth/login` | 登录；密码错误返回 401 |
| POST | `/api/auth/logout` | 退出，204 |
| GET | `/api/me` | 当前用户 |
| GET | `/api/me/stats` | 统计与成长曲线 |
| PATCH | `/api/admin/ai-quota` | 管理员更新每日 AI 额度，提交 `{ "aiDailyQuota": 120 }` |
| POST | `/api/sessions` | 新建面试，201；已有进行中的面试返回 409 |
| POST | `/api/materials` | 上传一份材料，201；表单字段 `type` 和 `file` |
| GET | `/api/materials?page=&pageSize=` | 分页列出自己的材料和技能词 |
| GET | `/api/materials/:id` | 查看自己材料的文字和技能词 |
| DELETE | `/api/materials/:id` | 删除自己的材料，204 |
| GET | `/api/sessions?status=&page=&pageSize=` | 我的面试列表 |
| GET | `/api/sessions/:id` | 详情与对话记录；他人的返回 403 |
| PATCH | `/api/sessions/:id` | `{ action: "pause" \| "resume" \| "finish" \| "cancel" }` |
| POST | `/api/sessions/:id/advance` | 提交回答并以 SSE 返回面试官下一句：`answer` → `meta` → `delta`… → `done` / `error` |
| POST | `/api/sessions/:id/report` | 生成报告，201；AI 输出不符合 Schema 时返回 502 |
| GET | `/api/sessions/:id/report` | 获取报告 |

所有错误统一为：

```json
{ "error": { "code": "SESSION_ALREADY_IN_PROGRESS", "message": "…", "details": [], "requestId": "req-…" } }
```

### 面试暂停与超时

`SESSION_TIMEOUT_MINUTES` 设置新场次的可用时长，默认 60 分钟。场次 API 返回 `deadlineAt`、`pausedAt` 和 `timedOut`。暂停期间不计时，调用 `/advance` 返回 `409 SESSION_PAUSED`，继续面试后按暂停前的剩余时间计时。同一账号已有进行中的面试时，恢复另一场暂停的面试会返回 `409`。

查询详情、列出场次或进行面试操作时，后端会检查超时。已提交过回答的场次进入 `evaluating`，可根据保留的回答生成报告。没有回答的场次进入 `cancelled`。如果已有一轮生成正在进行，后端允许该轮写完，再检查截止时间。

### 材料与面试

上传使用 `multipart/form-data`，`type` 取 `resume`（简历）或 `readme`（项目材料），`file` 为 PDF、UTF-8 Markdown 或 TXT。单文件最多 5 MiB，PDF 最多 12 页，需要包含可提取的文字。后端保存提取后的前 24,000 字和技能词，浏览、删除均限本人。

新建面试时传入上传结果的 `materialId`，后端会把至多 6,000 字存为该场面试的背景快照。直接填写 `material` 的方式也可继续使用，每场选择一种即可。删除资料库里的文件记录后，已有面试仍使用创建时保存的快照。启用外部模型时，面试请求会把该文本作为提问背景发送给模型。

## 容器部署与交付

根目录复制 `.env.example` 为 `.env` 并设置容器凭据，然后运行 `docker compose up --build --wait`。默认入口是 `http://127.0.0.1:8080`。[Docker 配置](docs/开发记录/06-Docker构建与编排.md) · [HTTPS 配置](docs/开发记录/07-Nginx与HTTPS.md)

[实施路线图](docs/开发记录/00-实施路线图.md) · [系统设计](docs/开发记录/系统设计.md) · [API Contract](docs/开发记录/API-Contract.md) · [测试报告](docs/开发记录/测试报告.md)
