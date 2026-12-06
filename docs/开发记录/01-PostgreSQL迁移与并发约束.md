# 01　PostgreSQL 迁移与并发约束

完成日期为 2026-12-05。状态为已完成。本机使用 PostgreSQL 16.16 和 Drizzle ORM。

## 实际改动

- 将运行时数据库切换到 PostgreSQL。Drizzle 定义了 13 张业务表，初始迁移保存在 `server/drizzle/`。JSON 字段使用 `jsonb`，时间点使用带时区的时间戳。
- 在 `interview_sessions` 上添加 `idx_one_active_session` 部分唯一索引。索引以项目现有的 `in_progress` 状态值为条件，因此前端与现有 API 可以继续使用原来的小写状态值。
- 会话写入通过 `version` 比较后原子更新。生成面试问题或报告时，数据库使用带过期时间的处理标记，避免两个 API 实例重复执行。同一任务成功写入时，会话和对话轮次或报告在同一事务提交。过期或落后版本的写入会被拒绝。
- 增加 `db:migrate`、`db:generate` 和 `db:import-sqlite` 命令。导入以只读方式读取 SQLite，在 PostgreSQL 中以事务写入并保留原始 ID，已有数据的目标库会拒绝再次导入。

## 现有数据迁移

从 `server/data/mockmate.db` 导入到了本机 `mockmate` 库。对非空表逐字段核对了主键、原字段内容与时间点，原 SQLite 文件保留在原位置。

| 数据 | 逐字段核对通过 |
| --- | ---: |
| 用户 | 1 |
| 面试场次 | 2 |
| 对话轮次 | 16 |
| 评估报告 | 1 |

## 验证结果

| 检查 | 结果 |
| --- | --- |
| `npm run db:generate -- --name=initial_postgres` | 成功生成 13 张表的初始迁移与 Drizzle 快照。 |
| `npm run db:migrate` | 在本机 PostgreSQL 16.16 上成功应用迁移。 |
| `npm run db:import-sqlite -- data/mockmate.db` | 首次导入及字段对比通过。再次导入被拒绝，已迁移数据保留。 |
| `npm run typecheck` 和 `npm test` | 类型检查通过，后端 20 项测试全部通过。测试连接使用专用测试库，每个用例使用单独创建的数据库。 |
| 双实例并发测试 | 同一用户并发创建面试仅有一个 `201`，另一个返回 `409`。生成期间的竞争请求被拒绝，过期版本无法覆盖会话，AI 调用只记一次。 |
| 服务启动 | 用项目的实际 PostgreSQL 配置启动 Fastify，在临时本地端口验证 `GET /api/health` 返回 `200`。 |
| 前端 `npm run build` | 生产构建通过。 |

## 本机运行

本机 PostgreSQL 安装在 `%LOCALAPPDATA%\MockMate\PostgreSQL16`，监听 `127.0.0.1:55432`。运行库为 `mockmate`，测试管理连接为 `mockmate_test`。连接配置保存在 Git 忽略的 `server/.env` 中。迁移已应用，可从 `server/` 运行 `npm run dev`。

本机重启后若 PostgreSQL 未在运行，可用以下 PowerShell 命令启动。

```powershell
$mockmatePg = Join-Path $env:LOCALAPPDATA 'MockMate\PostgreSQL16'
& (Join-Path $mockmatePg 'native\bin\pg_ctl.exe') -D (Join-Path $mockmatePg 'data') -l (Join-Path $mockmatePg 'postgres.log') -o '-h 127.0.0.1 -p 55432' -w start
```

其他环境可使用自己的 PostgreSQL 16 实例，参考 `server/.env.example` 配置连接。测试连接应指向专用 PostgreSQL 库，账户须有 `CREATEDB` 权限。第 02 步继续处理面试的暂停、恢复与超时。
