# MockMate 前端

在 `web/` 执行 `npm start` 后，打开 `http://localhost:4200/`。开发服务器将 `/api` 转发到 `http://127.0.0.1:3000`。 [完整启动说明](../README.md#本地运行)

`npm run build` 生成生产构建，`npm test -- --watch=false` 运行单测，`npm run test:e2e` 运行 Playwright。默认端到端测试需要前端生产构建和 `TEST_DATABASE_URL`。 [端到端测试说明](../docs/开发记录/08-E2E测试与CI.md)
