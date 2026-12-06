# 08　Playwright E2E 与 GitHub Actions

状态为本地验收通过，待 GitHub Actions 运行。

`web/e2e` 默认在隔离 PostgreSQL 数据库上启动 Fastify 和 Mock AI，并使用 Angular 生产构建。三项测试覆盖注册登录与 Cookie 属性、材料库深链接刷新、上传和预览材料、选择材料后创建面试、暂停和键盘恢复、多轮 SSE、报告雷达图，以及窄屏上传限制、错误恢复和删除材料。独立的流式测试检查浏览器在收到结束事件前已收到增量。默认模式在测试结束后清理自己创建的数据库。

在已有 `TEST_DATABASE_URL` 的环境中执行，数据库账户需有 `CREATEDB`。本机可使用 `CHROMIUM_EXECUTABLE_PATH` 指定 Chromium 或 Chrome。

```sh
cd web
npx playwright install chromium
npm run build
npm run test:e2e
```

设置 `MOCKMATE_E2E_ORIGIN` 可以用同一套测试验收已运行的服务，例如 `http://127.0.0.1:8080`。目标使用独立测试库并开启 Mock AI，测试会写入账号和面试数据。开启 `MOCKMATE_E2E_EXPECT_SECURE_COOKIE=1` 会检查生产模式登录 Cookie 的 `Secure` 属性。应在测试结束后清理该部署的测试数据。

2026-12-05，本机 Chrome 直连 Fastify、经 Nginx 代理生产模式 Fastify 两种方式各通过 3 项。GitHub Actions 的 `checks` 作业运行后端回归、前端构建、单测及直连浏览器测试。`containers` 作业启动三容器后通过 Nginx 入口运行同一套浏览器测试，并在结束后删除测试卷。远端执行待 Push 或 PR 触发。 [Playwright 全局准备与清理](https://playwright.dev/docs/test-global-setup-teardown)

2026-12-06，Chrome 经 Docker Compose 的 Nginx 入口通过全部 3 项。完整流程等待退出后实际跳回首页，再打开登录页，避免重新导航打断异步退出请求。 [Docker 三容器验收](06-Docker构建与编排.md)
