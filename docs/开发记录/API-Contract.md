# MockMate API Contract

后端路径统一以 `/api` 开头。除注册、登录、退出和健康检查外，其余接口通过 `mm_token` HttpOnly Cookie 认证。管理员或教练权限由服务端检查。JSON 时间点以 ISO 8601 返回。

## 认证与账户

| 方法和路径 | 请求与响应 |
| --- | --- |
| `GET /api/health` | PostgreSQL 可用时返回 `200`、`status: "ok"` 和 AI Provider 名称。数据库查询失败时返回 `503` 和错误码 `DATABASE_UNAVAILABLE`。 |
| `POST /api/auth/register` | 接收 `email`、`password`、`nickname`。201 返回用户并设置 Cookie。重复邮箱返回 409。 |
| `POST /api/auth/login` | 接收 `email`、`password`。返回用户并设置 Cookie，凭据错误返回 401。 |
| `POST /api/auth/logout` | 清除 Cookie，返回 204。 |
| `GET /api/me` | 当前用户的 `id`、`email`、`nickname`、`role`、`targetPosition`、`createdAt`。 |
| `PATCH /api/me` | 更新 `nickname`、`targetPosition`，返回用户。 |
| `PUT /api/me/password` | 接收 `currentPassword`、`newPassword`，成功返回 204。 |
| `GET /api/me/stats` | 支持可选 `scene`、`difficulty`、`position` 筛选完整面试。返回完成场次数、均分、最高分、成长趋势、各维度均分、`aiQuota`，以及满 2 场时的最近两场 `comparison` 五维分差。 |

## 面试与报告

| 方法和路径 | 请求与响应 |
| --- | --- |
| `POST /api/sessions` | 提供 `scene`、`position`、`difficulty`、`questionCount`（可选 `bankId`），或提供 `assignmentId`（营内任务）、`reviewNoteId`（单题重练）、`revisionRequestId`（教练复练）。`material` 与 `materialId` 二选一。201 返回场次，已有进行中场次时返回 409。 |
| `GET /api/sessions` | 支持 `status`、`scene`、`mode`（`full`/`replay`）、`page`、`pageSize`，返回 `items`（含 `mode`、`sourceNoteId`）、`page`、`pageSize`、`total`。 |
| `GET /api/sessions/:id` | 场次详情，含 `turns`、`access`、`ownerNickname` 和 `hasMaterial`。 |
| `PATCH /api/sessions/:id` | 仅本人。`action` 为 `pause`、`resume`、`finish` 或 `cancel`，返回更新后场次。 |
| `POST /api/sessions/:id/advance` | 仅本人。首题和继续未完成生成时用 `{}`，答题用 `{"answer":"…"}`，最多 4000 字符。成功返回 SSE，暂停期间返回 `409 SESSION_PAUSED`。 |
| `POST /api/sessions/:id/report` | 仅本人。在 `evaluating` 时生成报告，成功 201。报告已生成时返回 `409 REPORT_EXISTS`，AI 评分在重试后仍未通过格式校验时返回 `502 AI_INVALID_OUTPUT`。 |
| `GET /api/sessions/:id/report` | 本人、授权训练营教练或管理员可查看报告。 |
| `PATCH /api/sessions/:id/report` | 教练或管理员可设置 `coachComment`，传 `null` 可清空。 |

场次状态为 `in_progress`、`paused`、`evaluating`、`completed` 或 `cancelled`。场次响应包含 `deadlineAt`、`pausedAt` 和 `timedOut`。新场次默认有 60 分钟，可用 `SESSION_TIMEOUT_MINUTES` 调整。暂停期间停止计时，恢复后从剩余时长继续。同一账号已有进行中的面试时，恢复另一场会返回 `409 SESSION_ALREADY_IN_PROGRESS`。

查询场次详情、列表或操作场次时，后端检查超时。已有回答的场次进入 `evaluating`，尚无回答的场次进入 `cancelled`。正在生成的轮次写入后再检查截止时间。报告包含 `totalScore`、`summary`、五项 `dimensions`、逐题 `items`、`suggestions` 和可选教练点评。

SSE 正常序列为可选 `answer`，随后 `meta`、一个或多个 `delta`，最后 `done`。开始推流后发生错误时发送终止 `error` 事件。推流前的 HTTP 错误继续使用 JSON 响应。

## 题库、训练营与材料

题库摘要与详情增加 `isOfficial` 和 `suggestedPosition`。官方库返回 `isOfficial: true`、`isMine: false`、`ownerNickname: "MockMate"`。预填岗位或项目名称为字符串，没有预设时返回 `null`。查询 `public` 或 `available` 时官方库排在前面，另保留最多 100 个符合条件的自建库。查询 `mine` 不含官方库。

官方题库与题目通过管理接口只读，教练或管理员尝试改名、改题、导入或删除返回 403。题目详情的 `keyPoints` 仅题库所有者及管理员可见，其他访问者收到空数组。官方库没有个人所有者。

第 23 步开放独立的学习资料接口。登录学员、教练和管理员都可按题目编号读取已公开的官方题目解析。题库列表、题库详情、面试场次和 SSE 均不附带学习资料。教练自建题不开放这个接口。

直接新建面试或发布训练任务时，若 `bankId` 对应的题库与 `scene` 不符，返回 400 和 `BANK_SCENE_MISMATCH`。训练营只能指定本营教练的题库或已审核公开的题库。领取或复练时重新校验，其他教练的题库已转私有或待审核时返回 403。

| 方法和路径 | 请求与响应 |
| --- | --- |
| `GET /api/banks` | 按 `scope`（`mine`、`public`、`available`）和可选 `scene` 查可访问题库。 |
| `POST /api/banks` | 教练或管理员提交 `name`、`scene`，可选 `description`、`visibility`，201 返回题库。 |
| `GET /api/banks/:id` | 可访问题库的详情与题目。参考要点受权限保护。 |
| `GET /api/questions/:id/study` | 成功返回 200 和 `{ answer, explanation, source: { title, url } }`，字段均为字符串，链接为 HTTPS。响应使用 `Cache-Control: private, no-store`。未登录返回 401，自建题、未知编号或缺少资料均返回 404。 |
| `PATCH`、`DELETE /api/banks/:id` | 所有者或管理员更新、删除自建题库。删除返回 204。 |
| `POST /api/banks/:id/questions` | 提交 `content`、可选 `keyPoints`、`difficulty`，201 返回题目。 |
| `POST /api/banks/:id/questions/batch` | 教练或管理员提交 `items`（1–50 道题），事务内校验容量上限（50 道），201 返回新增题目。 |
| `PATCH`、`DELETE /api/questions/:id` | 所有者或管理员更新、移除题目。 |
| `GET`、`POST /api/camps` | 查看可参加的训练营。教练或管理员用 `name` 和可选 `description` 创建。 |
| `POST /api/camps/join` | 用 `inviteCode` 加入，返回训练营。 |
| `GET`、`PATCH`、`DELETE /api/camps/:id` | 详情供营员查看，编辑和删除由本营教练或管理员执行。 |
| `POST /api/camps/:id/invite-code` | 更新邀请码。 |
| `GET /api/camps/:id/members` | 本营教练或管理员查看成员。 |
| `DELETE /api/camps/:id/members/:userId` | 退出训练营或移除学员。 |
| `GET /api/camps/:id/leaderboard` | 营员、教练或管理员查看排行榜。 |
| `GET /api/camps/:id/sessions` | 教练或管理员查看训练营练习记录。 |
| `POST /api/camps/:id/assignments` | 发布任务，提交标题、场景、岗位、难度、题数，可指定题库与截止时间。 |
| `DELETE /api/camps/:id/assignments/:assignmentId` | 教练或管理员移除任务。 |
| `GET /api/materials` | 本人的分页材料，含 `type`、`fileName`、`charCount`、`skills` 和 `createdAt`。 |
| `POST /api/materials` | `multipart/form-data` 中提交 `type`（`resume` 或 `readme`）与 `file`，201 返回详情。支持可提取文字的 PDF、UTF-8 Markdown 和 TXT，单文件最多 5 MiB，PDF 最多 12 页。 |
| `GET /api/materials/:id` | 本人查看详情及 `extractedText`。 |
| `DELETE /api/materials/:id` | 本人删除，返回 204。 |
| `GET`、`POST /api/review-notes` | 本人按 `scene`、`status`、`sessionId` 分页查复盘笔记，或从已完成报告收藏/更新题目笔记（201/200）。 |
| `GET`、`PATCH`、`DELETE /api/review-notes/:id` | 本人查看、编辑笔记/掌握状态或移除复盘笔记。他人及训练营教练均返回 403。 |
| 复盘笔记返回字段 | `question` 为原题。`followUpQuestions: string[]` 按发言顺序返回追问原文，`followups` 为次数。`answers[0]` 对应主问题，`answers[i + 1]` 对应第 `i` 个追问数组元素。提前结束时，最后一条追问可能没有对应回答。 |
| `GET`、`POST /api/revisions` | 学员查看自己的复练任务，或教练按 `campId` 查看并针对营内已完成报告发起复练要求。 |
| `GET /api/revisions/by-session/:id` | 本人、本营教练或管理员查询场次关联的复练任务（原场次或复练场次）。 |
| `PATCH /api/revisions/:id/review` | 本营教练或管理员将已提交复练标记为 `reviewed`（幂等）。 |

材料库保存提取文字的前 24,000 字符及技能词。新建面试时，`materialId` 对应的提取文字或直接填写的 `material` 会保存为至多 6,000 字符的场次快照。删除材料库记录后，已有场次仍保留快照。启用外部模型时，提问请求会携带这一背景文本。

## 管理与错误

| 方法和路径 | 请求与响应 |
| --- | --- |
| `GET /api/admin/overview` | 平台统计、近 14 天 `aiUsageTrend` 与等待审核的题库。 |
| `GET /api/admin/users` | 按 `q`、`role`、`page`、`pageSize` 查询用户（含 `bannedAt`、`banReason`）。 |
| `PATCH /api/admin/users/:id` | 提交 `role` 和/或 `banned`、`banReason`，写 `user.role` / `user.ban` / `user.unban` 审计日志；封禁后既有会话与登录均返回 `403 ACCOUNT_BANNED`。 |
| `PATCH /api/admin/banks/:id/review` | 提交 `decision`（`approved` 或 `rejected`），写相关审计日志。 |
| `PATCH /api/admin/ai-quota` | 提交 `aiDailyQuota`，保存平台额度并写审计日志。 |
| `GET /api/admin/audit-logs` | 最近 50 条审计记录。 |

错误格式为 `{"error":{"code":"…","message":"…","details":[],"requestId":"…"}}`。常见状态包括 `400` 请求校验失败、`401` 未登录、`403` 权限不足、`404` 记录无可见结果、`409` 状态或版本冲突、`413` 文件过大、`415` 格式不符、`422` 无法解析、`429` 触发限流或额度、`502` 上游失败或报告校验失败。可确定重试时间时响应附带 `Retry-After`。
