# NousLink Free — 带截图指南

通过界面截图了解启动流程和主要操作。截图来自从压缩包解压出的干净副本：数据在首次运行时创建，压缩包中不含任何密钥。为隔离测试使用了 **8899** 端口；正常启动使用 **8787**，界面完全相同。

## 1. 要求与解压

- Windows 10/11，Node.js **22.13+**（无需 npm 依赖）。
- 将 `NousLink-Free-clean.zip` 解压到任意文件夹。
- 运行 `start_project.bat`（网关 + OpenCode）或 `start_nouslink.bat`（仅网关）。

`%LOCALAPPDATA%\NousLink\data` 文件夹会自动创建，其中保存密钥、额度、Nous 会话和管理员令牌。首次运行时 `BOSS_ADMIN_TOKEN` 会自动生成，在控制台显示 **一次**，并保存在该文件夹内的 `env.local.bat` 中。

## 2. 首页

启动后打开 `http://127.0.0.1:8787/`。

![NousLink 首页](screenshots/01-landing.jpeg)

页面介绍免费套餐（每天 50 次请求）、`/v1/chat/completions` 请求示例、各章节链接，以及进入个人面板的按钮。

## 3. 个人面板

![面板：Supabase Auth 登录](screenshots/02-cabinet.jpeg)

面板使用 Supabase Auth（邮箱/密码）。全新构建中未设置 `SUPABASE_URL` 和 `SUPABASE_ANON_KEY`，因此页面会显示明确提示且登录按钮不可用——对于不启用注册的本地使用来说这是正常的。

启用面板的方法：

1. 创建 Supabase 项目，启用 Email 提供商和邮箱确认。
2. 在 Redirect URLs 中添加 `http://127.0.0.1:8787/cabinet` 和 `http://localhost:8787/cabinet`。
3. 将 `env.example.bat` 复制为项目根目录的 `env.local.bat`，设置 `SUPABASE_URL` 和公开的 `SUPABASE_ANON_KEY`（切勿使用 service-role 密钥）。
4. 重启网关。登录后点击“获取密钥”——密钥只显示一次。

## 4. `/connect` 页面

![第三方应用连接页面](screenshots/03-connect.jpeg)

仅可从运行桥接的电脑访问。页面包含“刷新”和“检查连接”按钮，以及 Base URL、API 密钥和 `nous/welcome` 模型。若隧道未启动，这些值为空——这是预期的。启动 `start_cloudflare_tunnel.bat` 后会显示公网地址和密钥。

请勿公开此 HTML 页面：其中包含 API 密钥。

## 5. 管理面板

打开 `http://127.0.0.1:8787/admin`，输入 `BOSS_ADMIN_TOKEN`（首次运行时查看控制台或 `%LOCALAPPDATA%\NousLink\data\env.local.bat`）。

![管理面板登录](screenshots/04-admin-login.jpeg)

### 概览

![概览：统计与集成状态](screenshots/05-admin-overview.jpeg)

此处显示密钥数量、付费账户、今日请求数、支付笔数、套餐以及集成是否已配置（不会显示机密信息）。

### 创建密钥

![新建 API 密钥对话框](screenshots/06-admin-created-key.jpeg)

点击“+ 创建密钥”，输入名称，然后点击“创建”。密钥只显示一次，请立即复制。

![API 密钥表格](screenshots/07-admin-keys.jpeg)

表格支持搜索、按状态筛选、启用/禁用密钥以及修改套餐。

### 系统提示词

![保存系统提示词](screenshots/08-admin-prompt.jpeg)

所有者提示词会作为系统消息注入每个请求，保存后立即生效，无需重启。

### 环境与备份

![环境变量与创建备份](screenshots/09-admin-settings.jpeg)

该区域显示 Supabase、支付提供商和管理员令牌是否已配置，可开关注册功能并创建经过校验的 SQLite 备份。

## 6. Nous 浏览器验证

首次请求时，免费的 Nous 访客访问可能需要一次性浏览器检查。网关会**自动在浏览器中打开准确的验证链接**；同一验证码每分钟最多重新打开一次。

![带 challengeUrl 的 502 响应](screenshots/10-challenge-response.jpeg)

如果直接调用 API，响应会包含 `type: nous_auth` 和 `challengeUrl` 字段。

![验证页面：VERIFIED](screenshots/11-challenge-verified.jpeg)

在浏览器中打开该链接，等待约 10 秒直到显示 **VERIFIED / You're all set**。无需点击任何内容。

![验证后成功的聊天响应](screenshots/12-chat-success.jpeg)

之后重复请求，将返回 `HTTP 200`。可通过 `http://127.0.0.1:8787/health` 检查状态：应显示 `status: ready`、`challengeRequired: false`。

## 7. 诊断

| 地址 | 显示内容 |
| --- | --- |
| `/health` | 会话状态、验证标志、主机和端口 |
| `/ready` | 是否可处理请求（200/503） |
| `/v1/models` | 模型列表（需要 API 密钥） |
| `/admin/logs` | 最近的日志行（需要管理员令牌） |

日志文件：`%LOCALAPPDATA%\NousLink\data\logs\gateway.log`。

在项目目录中执行检查（PowerShell 策略可能阻止 `npm.ps1`，请直接调用 Node）：

```bat
node --test tests
node tools\backup.js
node tools\verify_release.js
```

## 8. 不可在不同电脑之间迁移的内容

`%LOCALAPPDATA%\NousLink\data` 文件夹包含 API 密钥、余额、Nous 会话和管理员令牌。压缩包中不含这些数据，因此新设备会从干净状态开始。仅在需要迁移状态时才连同 Windows 账户一起复制该文件夹。
