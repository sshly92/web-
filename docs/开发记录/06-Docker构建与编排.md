# 06　Docker 构建与服务编排

状态为已完成。2026-12-06 通过 Docker 三容器启动验收。

后端和前端分别使用多阶段 Dockerfile。后端在构建阶段执行类型检查，由非 root 用户运行；前端在构建阶段生成 Angular 静态产物，由 Nginx 托管。编排包含 `postgres`、`api` 和 `nginx`。数据库持久化，API 在数据库健康后执行迁移，Nginx 等待 API 健康。默认只在本机发布 `127.0.0.1:8080`，数据库和 API 走容器内部网络。 [Docker Compose 启动顺序](https://docs.docker.com/compose/how-tos/startup-order/)

从项目根目录复制 `.env.example` 为 `.env`，填入 `POSTGRES_PASSWORD` 和 `JWT_SECRET`。数据库密码建议使用随机十六进制字符串，以便直接用于连接 URL。根目录 `.env` 是容器环境配置，`server/.env` 是现有本机开发配置。

```sh
docker compose config --quiet
docker compose up --build --wait
curl --fail http://127.0.0.1:8080/api/health
```

## 冷启动修正

空数据卷首次启动时，PostgreSQL 初始化进程会临时监听 Unix 套接字。冷启动日志显示旧探针在正式进程监听 TCP 之前已报告健康。将探针改为 `pg_isready -h 127.0.0.1` 后，API 在 PostgreSQL 的 TCP 监听就绪后启动并完成迁移。API 的 `/api/health` 查询 PostgreSQL，查询失败时返回 `503`。

## 验收记录

在本机 VirtualBox 的隔离 Alpine Linux 3.25 虚拟机内，使用 Docker Engine 29.10.1、Compose 5.8.1、PostgreSQL 16.16、Node.js 24.23.0 和 Nginx 1.31.10。Nginx 仅发布在虚拟机的回环地址，Windows Chrome 通过本机 SSH 转发运行验收用例。

| 验证项 | 结果 |
| --- | --- |
| `docker compose config --quiet` | 基础和 HTTPS 合并配置均通过。 |
| `docker compose up --build --detach --wait --wait-timeout 150` | 两个项目镜像构建成功。从空数据卷启动 `postgres`、`api` 和 `nginx`，PostgreSQL 与 API 均为 `healthy`，且重启次数为 0。 |
| `docker compose exec -T nginx nginx -t` 与 `/api/health` | Nginx 配置有效。经 Nginx 访问 API 返回 `200`，响应为 `{"status":"ok","ai":"mock"}`。API 以 UID 1000 运行。 |
| `web/` 下 `npm run test:e2e` | Chrome 经 Compose 的 Nginx 入口通过 3 项，包括完整面试和五维报告、SSE 分批到达、窄屏材料管理。 |
| `docker compose down` 后 `docker compose up --wait` | PostgreSQL 容器 ID 已改变，复用原数据卷。重建前后均有 6 个测试账号、3 场面试、1 份报告，Nginx 入口恢复 `200`。 |

验收结束后移除了本轮的临时测试卷并关闭虚拟机。2026-12-06，GitHub Actions 的 `containers` 作业也通过了镜像构建、三容器启动、Nginx 健康检查、3 项端到端用例和测试卷清理。 [远端 Docker 作业](https://github.com/sshly92/web-/actions/runs/47633630851/job/146031606292)
