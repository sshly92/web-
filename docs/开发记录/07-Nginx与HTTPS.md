# 07　Nginx、SSE 与 HTTPS

2026-12-06，Docker Compose 的 Nginx HTTPS 验收通过。公网部署顺延，届时再验收公网域名和 Let's Encrypt 证书。

Nginx 使用 `try_files` 处理 Angular 深链接，转发 `/api/` 至 `api:3000`。流式 `/api/sessions/:id/advance` 通过独立规则关闭代理缓冲、缓存和 gzip，使用 HTTP/1.1。HTTPS 模板加载 Certbot 证书，并把 HTTP 请求转向同一域名的 HTTPS 路径。 [Nginx 反向代理模块](https://nginx.org/en/docs/http/ngx_http_proxy_module.html)

## Docker HTTPS 验收

在本机隔离 Linux 虚拟机中合并基础和 HTTPS Compose 配置，启动 Nginx 1.31.10、生产模式 Fastify 和 PostgreSQL 16.16，使用 Mock AI。为 `localhost` 签发临时测试证书并通过 Windows 回环地址访问标准 80/443 端口。协议客户端显式信任临时根证书，Chrome 只为本轮测试指定服务端公钥指纹。

| 验证项 | 结果 |
| --- | --- |
| 配置和启动 | HTTPS 合并配置通过 `config --quiet`，三个容器启动成功，容器内 `nginx -t` 通过。 |
| HTTP 跳转 | 首页、材料库深路径、API 请求均返回 `301`。`Location` 保留原路径、百分号编码及重复查询参数。跟随跳转后，HTTPS 的 `/api/health` 返回 `200`。Chrome 也从 HTTP 跳转至带原查询参数的 HTTPS 登录页。 |
| TLS 和代理 | TLS 1.2 与 TLS 1.3 分别握手成功，校验了 `localhost` 主机名和经中间证书连接到临时根证书的链路。HTTPS 下 Angular 深链接可加载，登录 Cookie 包含 `HttpOnly` 和 `Secure`。 |
| SSE | `/api/sessions/:id/advance` 通过 HTTPS 返回 `200` 和 `text/event-stream`。独立客户端的一次请求在约 208 毫秒时从第 2 批读取到首个 `delta`，在约 4.57 秒时从第 34 批读取到 `done`。Chrome 同样在早于 `done` 的一批读取中收到 `delta`。 |
| Playwright | 3 项 HTTPS 端到端用例和 1 项浏览器 HTTP 跳转用例通过，覆盖完整面试、五维报告、SSE 分批到达及窄屏材料操作。 |

## 公网验收

在目标服务器上配置可用域名并开放 80/443 端口。使用 standalone 签发时，先让出端口 80，再通过 `certbot certonly --standalone -d <域名>` 签发证书。根目录 `.env` 中设置 `SERVER_NAME` 为该域名，`HTTP_BIND=0.0.0.0`、`HTTP_PORT=80`，然后应用合并后的 Compose 配置。 [Certbot standalone 文档](https://eff-certbot.readthedocs.io/en/stable/using.html#standalone)

```sh
docker compose -f docker-compose.yml -f docker-compose.https.yml config --quiet
docker compose -f docker-compose.yml -f docker-compose.https.yml up --build --wait
```

公网验收检查受信任的证书链、HTTP 跳转、登录 Cookie 和浏览器流式输出。用 Playwright 重跑时，目标环境应开启 Mock AI 并使用独立测试库。使用 standalone 模式续期时须让出端口 80，续期后重新启动 Nginx 读取新证书。 [E2E 测试与 CI](08-E2E测试与CI.md)
