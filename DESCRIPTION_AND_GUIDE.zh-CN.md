# NousLink — 完整说明与使用指南

NousLink 是一个连接到 Nous 模型 nous/welcome 的 Node.js 网关，提供基于 Supabase Auth 的托管身份验证、用户中心、兼容 OpenAI 的 API 和 SQLite 存储。Supabase 负责注册、登录和用户验证；NousLink 保存用户与 API 密钥的关联以及用户请求余额。密码不会发送给 NousLink。

## 1. 功能与限制

- 通过 Supabase Auth 使用电子邮件/密码注册和登录。
- 重复注册电子邮件时显示提示；“忘记密码？”会发送恢复邮件，邮件链接会打开新密码表单。
- 每个 Supabase 用户 ID 关联一个 API 密钥。创建或轮换密钥时只显示一次完整密钥；数据库仅保存 salt 和 scrypt 哈希。
- /cabinet 用户中心：电子邮件、密钥状态、可用请求数、进度及下次额度发放倒计时；密钥签发/轮换和端点参数。
- 兼容 OpenAI 的 /v1/models 和 /v1/chat/completions 端点，支持 SSE 流式响应。
- 唯一套餐为 free：每天新增 50 次请求。未使用的额度永久结转，没有上限；每个 UTC 日再增加 50 次。
- 完整响应成功后扣除 1 次额度。错误、队列超时、响应中断以及没有 [DONE] 的 SSE 流都会释放预留额度。并发请求通过事务进行预留。
- 支付和付费套餐已关闭。
- 注册限制：每个 IP 每小时最多 5 个新账户。API 限制：每个 IP 每分钟最多 120 个 /v1/* 请求。
- 所有账户共用一个 Nous 配置和队列；上游总额度由所有账户共享，NousLink 不控制该额度。
- 管理面板：管理密钥和注册、所有者提示词、日志、审计和备份。
- SQLite 保存额度、密钥和账户关联；Nous 与 Tunnel 令牌存储在私有数据目录中。

如果用户在下一个 UTC 午夜前签发密钥，首次会获得 50 次额度。之后每次每日续期都会再增加 50 次，剩余余额会结转。

### 本地 OpenCode 行为

项目的 OpenCode 配置使用虚拟凭据 local-gateway，仅在普通本地模式下接受直接 loopback 连接。本地请求不会关联在线账户，也不会扣减其余额（仍受 IP 限制和共享队列约束）。若要检查用户个人额度，请使用 nb_... 密钥。在线/Tunnel 模式会关闭此本地绕过机制。

## 2. 环境要求与启动

需要 Windows 10/11、Node.js 22.13+ 和互联网连接。只有启动 OpenCode 时才需要 OpenCode CLI。项目没有外部 npm 依赖。

### 配置 Supabase Auth

1. 创建 Supabase 项目，并在 Authentication 中启用 Email provider。
2. 按产品策略配置电子邮件确认和 SMTP。启用确认后，用户必须先验证邮箱才能登录。
3. 在 Authentication URL Configuration 中添加 Redirect URLs：http://127.0.0.1:8787/cabinet 和 http://localhost:8787/cabinet。部署时添加确切的 https://your-domain/cabinet，并将 Site URL 设为公开网站根地址 https://your-domain。注册时 NousLink 会明确传入 /cabinet 回调。当前已连接项目中的 Supabase Site URL 仍为 http://localhost:3000，仅作为备用地址。
4. 将 env.example.bat 复制为 env.local.bat。
5. 在 env.local.bat 中设置 SUPABASE_URL 和公开的 SUPABASE_ANON_KEY（anon/publishable key）。不要使用 secret/service-role key。NousLink 会将公开密钥发送给浏览器，并通过请求 Supabase Auth /auth/v1/user 来验证 access token。

注册和登录由 Supabase Auth REST API 直接处理。签发密钥之前以及每次用户中心请求时，NousLink 服务器都会再次在线验证 access token。如果 Supabase 不可用，新的用户中心操作会失败，但已签发的 nb_... 密钥仍可通过 API 使用，直到它被单独禁用。

### 本地启动

1. 运行 start_nouslink.bat。
2. 打开 http://127.0.0.1:8787/cabinet（或打开主页并选择“用户中心”）。
3. 创建账户；如果 Supabase 要求，请先验证电子邮件，然后登录。已注册的邮箱会显示登录或恢复密码选项。
4. 选择“获取密钥”，并保存对话框中显示的密钥。用户中心不会再次显示它；如果丢失，请轮换密钥。
5. 配置客户端：base URL 为 http://127.0.0.1:8787/v1，model 为 nous/welcome，使用 Bearer key。
6. OpenCode 使用 `start_project.bat`；必要时设置 `OPENCODE_CLI`。添加 `-NoOpenCode` 可只启动网关。

要完整重启 NousLink 服务，请运行 restart_nouslink.bat。它会重启网关，并在 Cloudflare Tunnel 原先处于活动状态时一并重启。数据、密钥和额度都会保留。脚本不会关闭已经打开的 OpenCode 窗口。

首次使用时，Nous 可能要求浏览器验证。start_nouslink.bat 会在 8787 端口启动仅 loopback 可访问的网关。npm start 也会启动服务器；通过 BOSS_HOST 和 BOSS_PORT 配置主机与端口。

### 通过 HTTPS 反向代理公开部署

在 env.local.bat 中将 BOSS_ADMIN_TOKEN 设置为至少 32 个字符的随机值。配置 TLS 反向代理到 loopback 的 8787 端口，只允许外部 HTTPS 访问，并阻止外部直接访问 8787。然后运行 start_nous_server_online.bat。

    api.example.com {
        reverse_proxy 127.0.0.1:8787
    }

公开用户中心地址和 Supabase redirect URL 必须使用实际的 HTTPS 主机名。不要通过 HTTP 发布密钥。

### Cloudflare Tunnel

设置强度足够的 BOSS_ADMIN_TOKEN，然后运行 start_cloudflare_tunnel.bat。如果没有 cloudflared，脚本会下载官方 Windows 二进制文件并校验 SHA-256。脚本会使用 trycloudflare quick tunnel 或已配置的 named tunnel。它会创建 API 密钥和本地连接设置文件；该文件包含密钥。如果使用固定的 named tunnel，请将 Supabase Redirect URL 和 Site URL 设置为实际的 HTTPS 主机名。使用 stop_cloudflare_tunnel.bat 停止 Tunnel。

## 3. 用户中心与密钥

/cabinet 从 /auth/config 获取公开的 Supabase URL 和 anon key。注册/登录使用 /auth/v1/signup 和 /auth/v1/token；密码不会发送给 NousLink API。Supabase access token 保存在 sessionStorage 中，并通过 refresh token 更新。服务器会通过 Auth API 验证令牌，而不是只信任浏览器会话对象。

“忘记密码？”会向 Supabase Auth /auth/v1/recover 发送请求，并使用允许的 /cabinet redirect URL。响应始终保持中性：Supabase 不会透露该邮箱是否存在。用户打开邮件链接后，用户中心会显示新密码表单，并在已授权的恢复会话中将密码发送到 Supabase Auth /auth/v1/user。对已确认的邮箱重复注册时，Supabase 可能返回空 identities 列表；此时用户中心会建议登录或重置密码。如果身份提供方隐藏此信号，页面会显示通用提示，让用户检查邮件或登录/恢复密码。

在线登录成功后，“获取密钥”会携带 Supabase bearer token 调用 POST /register。NousLink 创建密钥，并将 user.id 关联到 key ID。完整 API secret 只返回一次，用户中心无法找回已忘记的密钥。“签发新密钥”会调用 POST /cabinet/key/rotate；旧密钥会被撤销，用户关联和累计余额会转移到新密钥。

用户中心会从服务器刷新余额，并显示距离下一个 UTC 午夜发放额度的倒计时。计时结束后页面会重新加载余额。余额计算方式：之前的可用余额减去成功完成的请求，再加上自创建/记录下一次续期以来到期的所有 50 次额度。未使用的额度不会过期，没有余额上限。

## 4. API 与路由

| 方法/路径 | 授权 | 功能 |
|---|---|---|
| GET / 或 /landing | 公开 | 着陆页 |
| GET /cabinet | HTML 公开提供 | 用户中心；操作需要 Supabase 会话 |
| GET /auth/config | 公开 | Supabase URL 和公开 anon key |
| POST /register | Supabase access token | 创建关联的 NousLink API 密钥 |
| GET /cabinet/data | Supabase access token | 用户资料、余额和下次发放时间 |
| POST /cabinet/key/rotate | Supabase access token | 重新签发用户密钥 |
| GET /plans | 公开 | 唯一 free 套餐及计费状态 |
| GET /account | NousLink API key | 套餐、使用量和余额 |
| GET /v1/models | NousLink API key | nous/welcome 模型 |
| POST /v1/chat/completions | NousLink API key（或 local-gateway loopback） | OpenAI 兼容 completion/SSE |
| GET /health、/ready | 公开 | 进程/本地令牌状态 |
| /admin | HTML 公开；API 需要管理员令牌 | 管理面板 |
| /admin/* | BOSS_ADMIN_TOKEN | 管理和审计 |
| POST /checkout、支付 webhooks | 支付功能已关闭 | 503 billing_unavailable |
| /connect、/connect-data | 仅本地模式下允许直接本地访问 | 客户端配置数据；公开模式禁用 |

请求示例：

    curl https://your-domain/v1/chat/completions \
      -H 'Authorization: Bearer YOUR_NOUSLINK_API_KEY' \
      -H 'Content-Type: application/json' \
      -d '{"model":"nous/welcome","messages":[{"role":"user","content":"你好！"}]}'

API key 与 Supabase bearer token 不同：前者用于 AI 客户端；后者仅用于用户中心和签发密钥。Chat 请求正文限制为 1 MiB。上游超时可配置，默认为 120 秒。上游 429 最多重试 3 次，冷却时间最长 45 秒。

## 5. 管理面板

打开 /admin 并输入 BOSS_ADMIN_TOKEN。令牌存储在当前标签页的 sessionStorage 中。

- 概览：密钥数量、请求数、当前 free 套餐和在线 Auth 状态。
- 密钥：搜索、筛选、CSV 导出、创建、启用/禁用和轮换。
- 注册：切换是否开放公开注册。
- Owner prompt：添加到所有用户请求中的共享系统提示词；最多 20,000 个字符。
- 日志：最近 200 行。
- 审计：最近 200 项操作。
- SQLite 备份。

Supabase 用户由管理员在 Supabase Dashboard 中管理。封禁 Supabase 用户不会自动禁用已签发的 API 密钥；如需停止推理，也请在 NousLink Admin 中禁用该密钥。

Admin API：GET /admin/stats、/admin/keys、/admin/payments、/admin/logs、/admin/env、/admin/prompt、/admin/audit；POST /admin/key/create、/admin/key/update、/admin/key/rotate、/admin/registration、/admin/prompt、/admin/backup。

## 6. 限制与设置

当前 config.json 仅包含 plans.free（requestsPerDay: 50）和 billing.enabled: false。

- registration.enabled：允许或禁止创建新的关联密钥（管理面板）。
- registration.maxPerIpPerHour：每个 IP 每小时最多 5 次新注册。
- registration.trustCloudflareIpHeader：只有同时设置 BOSS_TRUST_CLOUDFLARE_IP=1 时才信任 CF-Connecting-IP。Tunnel 脚本会自动设置此变量；手动启动时仅应在 Cloudflare 代理之后设置，并阻止直接访问端口。
- security.requestsPerIpPerMinute：每个 IP 每分钟最多 120 次对 /v1/* 的请求。
- security.authChecksPerIpPerMinute 和 authFailuresPerIpPer15Min：保护 API key 验证免受暴力猜测。
- security.upstreamTimeoutMs：120000 毫秒。
- security.allowedOrigins、allowedHosts：CORS 允许列表，默认为空。

提供方设置存放在 env.local.bat：

| 变量 | 值 |
|---|---|
| SUPABASE_URL | Supabase 项目 URL |
| SUPABASE_ANON_KEY | Supabase 公开密钥，绝不能使用 service-role key |
| BOSS_ADMIN_TOKEN | 所有者令牌；在线/Tunnel 模式必需，至少 32 个字符 |
| BOSS_HOST、BOSS_PORT | 绑定主机/端口；通常由脚本设置 |
| BOSS_NODE | PATH 中找不到 Node.js 时使用的路径 |
| OPENCODE_CLI | OpenCode CLI 路径 |
| CLOUDFLARED_EXE | 可选的 cloudflared.exe 路径 |
| NOUSBRIDGE_DATA_DIR | 私有数据目录覆盖项；保留旧变量名以兼容 |

## 7. 数据、安全与备份

默认数据目录为 %LOCALAPPDATA%/NousLink/data：

- SQLite nouslink.sqlite：API 密钥 salt/哈希、账户、Supabase user ID → key ID 映射、余额/预留、注册记录和审计。
- nous-session.json：Nous 上游密钥。
- Tunnel connect-key.json、connect-data.json、connect-details.html：以明文保存的 API key。
- logs/gateway.log：JSON 日志，约 5 MiB 轮换，最多保留 3 个归档。
- backups/：SQLite 快照和导入的备份数据。

本地 env.local.bat 会复制到受保护目录。Windows ACL 仅向当前用户和 SYSTEM 授权。不要公开 .env、env.local.bat、会话/密钥/Tunnel 文件、日志目录或数据库。

使用 npm run backup 创建备份。服务器停止后，使用 npm run restore -- "C:\path\backup.sqlite" 恢复。恢复前会检查完整性，并备份当前状态。网关正常关闭时也会尝试创建快照。

## 8. 故障排查

- 用户中心提示尚未配置 Supabase：填写 URL 和 anon key，然后重启进程。
- 注册提示检查邮件：确认邮箱，并检查 Supabase SMTP 和 Redirect URLs。
- 用户中心返回 401：会话已过期/撤销；请重新登录。
- 502 auth_provider_unavailable：检查网关能否访问 Supabase、URL 和 DNS。
- 429 quota_exceeded：余额已用完。倒计时显示下次发放时间；届时增加 50，剩余额度不会清零。
- 429 rate_limit_exceeded：遵循 Retry-After，并降低此 IP 的请求频率。
- 401 invalid_api_key：使用 NousLink API secret，并确认其未被撤销。
- 502 nous_challenge/nous_auth：完成或重新进行 Nous 浏览器验证。
- 502 nous_error 或 429 nous_rate_limited：Nous 上游暂时不可用或正在限流；查看 logs/gateway.log。
- 503 auth_not_configured：缺少 Supabase 变量，或公开模式使用的 URL 不是 HTTPS。
- refusing public exposure：在线/Tunnel 启动未收到足够强的 BOSS_ADMIN_TOKEN。
- 找不到 node:sqlite：需要 Node.js 22.13+。

## 9. 验证

    npm run check
    npm test
    npm run release:check

完整后端 API 无需外部 npm 依赖即可运行。真实注册/登录、电子邮件、Supabase redirect 和 Nous 上游访问需要可访问的 Supabase 项目以及有效的 env.local.bat 配置。没有用户提供的 Supabase URL/key 时，不会启用在线 Auth。
