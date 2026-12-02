# MockMate：AI 模拟面试与答辩训练平台

《Web 应用技术》课程项目。技术栈：Angular 22 + Fastify 5 + TypeScript + SQLite（`node:sqlite`）。

当前是第一个可运行版本（MVP），包含：

- 注册、登录、退出（JWT 放在 HttpOnly Cookie）
- 新建面试：技术面试、HR 面试、项目答辩三种场景，可选难度、题数和背景材料
- 面试间：面试官的话通过 SSE 逐字流式输出；由服务端决定追问、换题或收尾；刷新页面后可以接着答
- 评估报告：五维雷达图、逐题点评，并用荧光笔标出回答中说得好的句子
- 练习台：统计、成长曲线、分页的练习记录，以及"继续未完成面试"的入口

## 目录

```
mockmate/
├── server/            Fastify API
│   ├── src/
│   │   ├── ai/        AI Provider 抽象：mock.ts（默认）与 openai.ts（OpenAI 兼容接口）
│   │   ├── interview/ 面试状态机（纯函数，便于测试）
│   │   ├── routes/    auth / sessions / stats
│   │   ├── schemas.ts 请求与 AI 输出的 JSON Schema
│   │   └── db.ts      SQLite 表结构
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

需要 Node.js 24 或更高版本（使用了内置的 `node:sqlite` 和 TypeScript 类型擦除）。

```bash
# 终端 1：后端，http://127.0.0.1:3000
cd server
npm install
npm run dev

# 终端 2：前端，http://localhost:4200（/api 会代理到后端）
cd web
npm install
npm start
```

默认使用 **Mock AI**，不联网也能完整跑通流程。要接入真实大模型，把 `server/.env.example` 复制为 `server/.env`，填写 `AI_API_KEY` 等配置后重启后端。

## 测试与检查

```bash
cd server && npm run typecheck && npm test   # 接口测试：认证、401/403/404/409、完整面试流程、AI 输出校验失败返回 502
cd web && npx ng build && npx ng test --watch=false
```

## 接口一览

| Method | URI | 说明 |
|---|---|---|
| POST | `/api/auth/register` | 注册，201；邮箱重复返回 409 |
| POST | `/api/auth/login` | 登录；密码错误返回 401 |
| POST | `/api/auth/logout` | 退出，204 |
| GET | `/api/me` | 当前用户 |
| GET | `/api/me/stats` | 统计与成长曲线 |
| POST | `/api/sessions` | 新建面试，201；已有进行中的面试返回 409 |
| GET | `/api/sessions?status=&page=&pageSize=` | 我的面试列表 |
| GET | `/api/sessions/:id` | 详情与对话记录；他人的返回 403 |
| PATCH | `/api/sessions/:id` | `{ action: "finish" \| "cancel" }` |
| POST | `/api/sessions/:id/advance` | 提交回答并以 SSE 返回面试官下一句：`answer` → `meta` → `delta`… → `done` / `error` |
| POST | `/api/sessions/:id/report` | 生成报告，201；AI 输出不符合 Schema 时返回 502 |
| GET | `/api/sessions/:id/report` | 获取报告 |

所有错误统一为：

```json
{ "error": { "code": "SESSION_ALREADY_IN_PROGRESS", "message": "…", "details": [], "requestId": "req-…" } }
```

## 后续计划

题库与训练营（教练角色）、简历 PDF 上传、AI 调用额度与限流（429）、PostgreSQL、Docker Compose 部署和 HTTPS、E2E 测试。
