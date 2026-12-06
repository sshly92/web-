# 08　Playwright E2E 与 GitHub Actions

状态为已完成。2026-12-06，GitHub Actions 的两个作业均通过。

`web/e2e` 默认在隔离 PostgreSQL 数据库上启动 Fastify 和 Mock AI，并使用 Angular 生产构建。三项测试覆盖注册登录与 Cookie 属性、材料库深链接刷新、上传和预览材料、选择材料后创建面试、暂停和键盘恢复、多轮 SSE、报告雷达图，以及窄屏上传限制、错误恢复和删除材料。独立的流式测试检查浏览器在收到结束事件前已收到增量。默认模式在测试结束后清理自己创建的数据库。

在已有 `TEST_DATABASE_URL` 的环境中执行，数据库账户需有 `CREATEDB`。本机可使用 `CHROMIUM_EXECUTABLE_PATH` 指定 Chromium 或 Chrome。

```sh
cd web
npx playwright install chromium
npm run build
npm run test:e2e
```

设置 `MOCKMATE_E2E_ORIGIN` 可以用同一套测试验收已运行的服务，例如 `http://127.0.0.1:8080`。目标使用独立测试库并开启 Mock AI，测试会写入账号和面试数据。开启 `MOCKMATE_E2E_EXPECT_SECURE_COOKIE=1` 会检查生产模式登录 Cookie 的 `Secure` 属性。应在测试结束后清理该部署的测试数据。

2026-12-05，本机 Chrome 直连 Fastify、经 Nginx 代理生产模式 Fastify 两种方式各通过 3 项。 [Playwright 全局准备与清理](https://playwright.dev/docs/test-global-setup-teardown)

2026-12-06，Chrome 经 Docker Compose 的 Nginx 入口通过全部 3 项。完整流程等待退出后实际跳回首页，再打开登录页，避免重新导航打断异步退出请求。 [Docker 三容器验收](06-Docker构建与编排.md)

## GitHub Actions 验收

向 `sshly92/web-` 的验收分支 `ci/mockmate-validation-20261206-172849` 推送提交 `0fb7874d62fd8f2410a3a97c839e5705fa51ac30` 触发 CI。GitHub 显示运行结束，结论为 `success`。 [完整运行记录](https://github.com/sshly92/web-/actions/runs/47633630851)

| 作业 | 实际结果 | 运行链接 |
| --- | --- | --- |
| `checks` | 后端类型检查和 25 项 PostgreSQL 接口测试通过。Angular 生产构建、1 项单测和 3 项直连浏览器测试通过。 | [checks](https://github.com/sshly92/web-/actions/runs/47633630851/job/146031606497) |
| `containers` | Compose 配置及镜像构建通过，三容器正常启动。Nginx 健康接口返回 `200`，通过 3 项 Docker 端到端测试，测试卷清理成功。 | [containers](https://github.com/sshly92/web-/actions/runs/47633630851/job/146031606292) |

首次运行的 `containers` 作业在 Playwright 初始化时缺少宿主机的 `@fastify/cookie`。`web/e2e/setup.mts` 已改为仅在本地直连模式加载后端依赖。Compose 验收直接通过 Nginx 访问已启动的服务。复跑确认了两种模式都通过。 [首次运行记录](https://github.com/sshly92/web-/actions/runs/47633338619)
