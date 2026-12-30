# MockMate：AI 模拟面试与答辩训练平台

《Web 应用技术》课程项目。技术栈为 Angular 22、Fastify 5、TypeScript、PostgreSQL 16 和 Drizzle ORM。

- 访客可打开[面试准备指南](http://localhost:4200/guide)写作答草稿，也可以进入[限时口述练习](http://localhost:4200/practice)，从 18 道场景题中挑题练习、录音回听并逐项自评。录音留在当前页面，换题或离开前可自行下载。
- [岗位专项练习](http://localhost:4200/jobs)另有 24 道情境题，覆盖前端开发、后端开发、测试开发、数据分析、产品经理和运营。每题附追问、示例回答和三条自评标准。可在本机标记已练，或带着岗位和场景新建 AI 面试。
- 学员可上传材料，练习技术面试、HR 面试或项目答辩。面试支持 SSE 提问与追问、暂停和恢复。完成后可查看五维报告、逐题点评及历史成绩。
- 登录后打开[题库](http://localhost:4200/app/banks)，可从 [10 个官方题库](docs/开发记录/22-官方面试题库.md)的 400 道题中选择练习方向。支持按场景、关键词和难度筛选。点击「查看答案与解析」可对照[参考答案、知识点与资料出处](docs/开发记录/23-官方题库参考答案与解析.md)。教练也可以指定官方题库布置训练营任务。
- 查看自己的面试报告或[复盘本](http://localhost:4200/app/notes)时，可以点「原题口述重练」按原有问答顺序再练一次，对照原回答补写笔记。口述重练不消耗 AI 额度。需要新的 AI 评分时，选择复盘本里的「单题重练」。
- 教练负责题库、训练营任务和报告点评。管理员负责用户角色、题库审核、AI 每日额度及审计日志。

## 目录

- `server/` 后端 API、数据库迁移和接口测试。
- `web/` Angular 前端和 Playwright 测试。
- `deploy/` Nginx 配置。
- `docs/` 开题报告和开发记录。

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

从项目根目录运行以下命令。

```powershell
cd server
npm run typecheck
npm test
cd ../web
npm run build
npm test -- --watch=false
```

浏览器测试在生成前端生产构建后运行 `npm run test:e2e`。测试使用 Mock AI 和独立 PostgreSQL 数据库。设置 `MOCKMATE_E2E_ORIGIN` 可对启动后的测试环境运行同一套用例。 [E2E 记录](docs/开发记录/08-E2E测试与CI.md)

## 容器部署与交付

[下载第 23 步部署交接包](deploy/MockMate-Deploy-23.zip)。解压后先阅读包内的 `README.md`。数据库迁移会自动写入 10 个官方题库、400 道题及其答案、解析和参考资料，重复执行不会增加副本。[第 21 步部署交接包](deploy/MockMate-Deploy-21.zip)仅供历史版本复现。

交给组员部署时，请先看[交接说明](docs/开发记录/部署交接说明.md)和[服务器首次部署指南](docs/开发记录/服务器首次部署指南.md)，使用[验收回执](docs/开发记录/部署验收回执.md)记录实测。打包时，在项目根目录运行 `python deploy/package.py ../MockMate-Deploy-23.zip`，输出文件需使用尚不存在的名称。ZIP 包含当前工作目录下的应用源码、构建配置、预检脚本、说明和虚构简历。

根目录复制 `.env.example` 为 `.env` 并设置容器凭据，然后运行 `docker compose up --build --wait`。默认入口是 `http://127.0.0.1:8080`。[Docker 配置](docs/开发记录/06-Docker构建与编排.md) · [HTTPS 配置](docs/开发记录/07-Nginx与HTTPS.md)

[实施路线图](docs/开发记录/00-实施路线图.md) · [系统设计](docs/开发记录/系统设计.md) · [API Contract](docs/开发记录/API-Contract.md) · [测试报告](docs/开发记录/测试报告.md) · [课程开题报告](docs/MockMate开题报告.md)
