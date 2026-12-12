# NousLink — 전체 설명 및 사용 안내서

NousLink는 Nous 모델 nous/welcome에 연결하는 Node.js 게이트웨이입니다. Supabase Auth 기반 호스팅 신원 확인, 사용자 캐비닛, OpenAI 호환 API 및 SQLite 저장소를 제공합니다. Supabase는 가입, 로그인, 사용자 확인을 처리하고, NousLink는 사용자와 API 키의 연결 정보 및 요청 잔액을 저장합니다. 비밀번호는 NousLink로 전송되지 않습니다.

## 1. 기능 및 제한

- Supabase Auth를 통한 이메일/비밀번호 가입 및 로그인.
- 이메일이 이미 등록된 경우 안내를 표시합니다. “비밀번호를 잊으셨나요?”를 선택하면 복구 이메일을 보내며, 링크에서 새 비밀번호 양식을 엽니다.
- Supabase 사용자 ID마다 연결된 API 키 하나를 사용합니다. 키를 만들거나 교체할 때 비밀 키 전체를 한 번만 보여 주며, 데이터베이스에는 salt와 scrypt 해시만 저장합니다.
- /cabinet 사용자 캐비닛: 이메일, 키 상태, 사용 가능한 요청 수, 진행률과 다음 크레딧 지급까지 남은 시간, 키 발급/교체 및 엔드포인트 설정.
- SSE 스트리밍을 지원하는 OpenAI 호환 엔드포인트 /v1/models 및 /v1/chat/completions.
- 유일한 요금제는 free입니다. 하루에 새 요청 50회를 지급합니다. 사용하지 않은 크레딧은 만료 없이 이월되며 상한이 없습니다. 매 UTC 날짜마다 50회가 추가됩니다.
- 응답이 완전히 성공하면 크레딧 1회를 차감합니다. 오류, 대기열 시간 초과, 응답 중단, [DONE]이 없는 SSE 스트림은 예약된 크레딧을 반환합니다. 동시 요청은 트랜잭션 방식으로 예약됩니다.
- 결제와 유료 요금제는 비활성화되어 있습니다.
- 가입 제한: IP당 시간당 새 계정 최대 5개. API 제한: IP당 분당 /v1/* 요청 120회.
- 모든 계정이 Nous 프로필과 대기열 하나를 공유합니다. 업스트림 할당량도 공유되며 NousLink가 제어하지 않습니다.
- 관리자 패널: 키와 가입, 소유자 프롬프트, 로그, 감사 기록 및 백업을 관리합니다.
- SQLite에는 할당량, 키, 계정 연결이 저장되고, Nous 및 Tunnel 토큰은 비공개 데이터 디렉터리에 저장됩니다.

다음 UTC 자정 전에 키를 발급하면 처음 50 크레딧을 받습니다. 이후 매일 갱신될 때마다 50 크레딧이 더해지며 잔액은 이월됩니다.

### 로컬 OpenCode 동작

프로젝트의 OpenCode 설정은 일반 로컬 모드에서 직접 loopback 연결에만 허용되는 가짜 local-gateway 자격 증명을 사용합니다. 이러한 로컬 요청은 온라인 계정에 연결되지 않으며 계정 잔액도 차감하지 않습니다(IP 제한 및 공유 대기열은 적용됨). 사용자별 할당량을 확인하려면 nb_... 키를 사용하세요. 온라인/Tunnel 모드에서는 이 로컬 우회 기능이 비활성화됩니다.

## 2. 요구 사항 및 시작

Windows 10/11, Node.js 22.13 이상, 인터넷 연결이 필요합니다. OpenCode CLI는 OpenCode를 실행할 때만 필요합니다. 외부 npm 종속성은 없습니다.

### Supabase Auth 구성

1. Supabase 프로젝트를 만들고 Authentication에서 Email provider를 활성화합니다.
2. 제품 정책에 따라 이메일 확인과 SMTP를 구성합니다. 이메일 확인을 활성화하면 사용자는 로그인 전에 이메일을 인증해야 합니다.
3. Authentication URL Configuration에 Redirect URL http://127.0.0.1:8787/cabinet 및 http://localhost:8787/cabinet을 추가합니다. 배포 시에는 정확한 https://your-domain/cabinet 주소를 추가하고 Site URL을 공개 사이트 루트인 https://your-domain으로 설정합니다. NousLink는 가입 시 /cabinet 콜백을 명시적으로 전달합니다. 현재 연결된 프로젝트의 Supabase Site URL은 http://localhost:3000이며 예비 주소로만 사용됩니다.
4. env.example.bat을 env.local.bat으로 복사합니다.
5. env.local.bat에 SUPABASE_URL과 공개 SUPABASE_ANON_KEY(anon/publishable key)를 설정합니다. secret/service-role key는 사용하지 마세요. NousLink는 공개 키를 브라우저에 전달하고 Supabase Auth /auth/v1/user를 요청하여 access token을 검증합니다.

가입과 로그인은 Supabase Auth REST API에서 직접 처리합니다. 키 발급 전과 모든 캐비닛 요청 시 NousLink 서버가 access token을 다시 온라인 검증합니다. Supabase를 사용할 수 없으면 새로운 캐비닛 작업은 실패하지만, 이미 발급된 nb_... 키는 별도로 비활성화되기 전까지 API에서 계속 사용할 수 있습니다.

### 로컬 실행

1. start_nouslink.bat을 실행합니다.
2. http://127.0.0.1:8787/cabinet을 엽니다(또는 홈 페이지를 열고 “Cabinet”을 선택합니다).
3. 계정을 만들고 Supabase가 요청하면 이메일을 인증한 뒤 로그인합니다. 이미 등록된 이메일이면 캐비닛에서 로그인 또는 비밀번호 복구를 안내합니다.
4. “Get key”를 선택하고 대화상자에 표시된 비밀 키를 저장합니다. 캐비닛에서는 다시 표시되지 않습니다. 분실했다면 키를 교체하세요.
5. 클라이언트를 base URL http://127.0.0.1:8787/v1, model nous/welcome, Bearer key로 구성합니다.
6. OpenCode에는 `start_project.bat`을 사용하고, 필요하면 `OPENCODE_CLI`를 설정합니다. `-NoOpenCode` 플래그는 게이트웨이만 시작합니다.

NousLink 서비스를 완전히 다시 시작하려면 restart_nouslink.bat을 실행합니다. 게이트웨이를 다시 시작하고, Cloudflare Tunnel이 실행 중이었으면 Tunnel도 다시 시작합니다. 데이터, 키, 할당량은 보존됩니다. 열려 있는 OpenCode 창은 닫지 않습니다.

최초 사용 시 Nous에서 브라우저 확인을 요청할 수 있습니다. start_nouslink.bat은 8787 포트에서 loopback 전용 게이트웨이를 시작합니다. npm start도 서버를 시작하며 BOSS_HOST와 BOSS_PORT로 호스트 및 포트를 설정할 수 있습니다.

### HTTPS 리버스 프록시를 통한 공개 배포

env.local.bat에서 BOSS_ADMIN_TOKEN을 32자 이상의 무작위 값으로 설정합니다. TLS 리버스 프록시를 loopback 포트 8787로 구성하고 외부 연결은 HTTPS만 허용하며 포트 8787에 대한 직접 외부 접근은 차단합니다. 그런 다음 start_nous_server_online.bat을 실행합니다.

    api.example.com {
        reverse_proxy 127.0.0.1:8787
    }

공개 캐비닛 주소와 Supabase redirect URL은 실제 HTTPS 호스트명을 사용해야 합니다. HTTP로 키를 공개하지 마세요.

### Cloudflare Tunnel

강력한 BOSS_ADMIN_TOKEN을 설정하고 start_cloudflare_tunnel.bat을 실행합니다. cloudflared가 없으면 스크립트가 공식 Windows 바이너리를 다운로드하고 SHA-256을 확인합니다. trycloudflare quick tunnel 또는 구성된 named tunnel을 사용합니다. 스크립트는 API 키와 연결 설정이 담긴 로컬 파일을 만듭니다. 이 파일에는 비밀 키가 들어 있습니다. 고정 named tunnel을 사용한다면 Supabase Redirect URL과 Site URL을 실제 HTTPS 호스트명으로 설정하세요. stop_cloudflare_tunnel.bat으로 중지합니다.

## 3. 캐비닛과 키

/cabinet은 /auth/config에서 공개 Supabase URL과 anon key를 요청합니다. 가입/로그인에는 /auth/v1/signup 및 /auth/v1/token을 사용하며 비밀번호는 NousLink API로 전송되지 않습니다. Supabase access token은 sessionStorage에 보관되며 refresh token으로 갱신됩니다. 서버는 브라우저 세션 객체만 신뢰하지 않고 Auth API를 통해 토큰을 확인합니다.

“Forgot password?”는 허용된 /cabinet redirect URL과 함께 Supabase Auth /auth/v1/recover에 요청을 보냅니다. 응답은 항상 중립적입니다. Supabase는 해당 주소가 존재하는지 공개하지 않습니다. 이메일 링크를 연 뒤 캐비닛은 새 비밀번호 양식을 표시하고 인증된 복구 세션에서 새 비밀번호를 Supabase Auth /auth/v1/user로 전송합니다. 이미 확인된 이메일로 다시 가입하면 Supabase가 빈 identities 목록을 반환할 수 있으며, 이 경우 캐비닛은 로그인 또는 비밀번호 재설정을 안내합니다. 공급자가 이 신호를 숨기면 이메일 확인이나 로그인/비밀번호 복구에 대한 일반 안내를 표시합니다.

온라인 로그인이 성공하면 “Get key”가 Supabase bearer token과 함께 POST /register를 호출합니다. NousLink는 키를 만들고 user.id를 key ID에 연결합니다. 전체 API secret은 한 번만 반환됩니다. 캐비닛에서 잊어버린 비밀 키를 복구할 수 없습니다. “Issue new key”는 POST /cabinet/key/rotate를 호출합니다. 이전 키를 폐기하고 사용자 연결 및 누적 잔액을 새 키로 옮깁니다.

캐비닛은 서버에서 잔액을 새로 가져오고 다음 UTC 자정 지급까지 타이머를 표시합니다. 타이머가 끝나면 페이지가 잔액을 다시 불러옵니다. 잔액 계산: 이전 사용 가능 잔액에서 성공적으로 완료된 요청을 뺀 뒤, 다음 갱신이 생성/기록된 시점부터 도래한 50 크레딧 지급분을 모두 더합니다. 미사용 크레딧은 만료되지 않으며 상한은 없습니다.

## 4. API 및 경로

| 메서드/경로 | 인증 | 기능 |
|---|---|---|
| GET / 또는 /landing | 공개 | 랜딩 페이지 |
| GET /cabinet | HTML 공개 | 캐비닛; 작업에는 Supabase 세션 필요 |
| GET /auth/config | 공개 | Supabase URL 및 공개 anon key |
| POST /register | Supabase access token | 연결된 NousLink API 키 생성 |
| GET /cabinet/data | Supabase access token | 프로필, 잔액, 다음 지급 시각 |
| POST /cabinet/key/rotate | Supabase access token | 사용자 키 재발급 |
| GET /plans | 공개 | 유일한 free 요금제와 결제 상태 |
| GET /account | NousLink API key | 요금제, 사용량, 잔액 |
| GET /v1/models | NousLink API key | nous/welcome 모델 |
| POST /v1/chat/completions | NousLink API key(또는 local-gateway loopback) | OpenAI 호환 completion/SSE |
| GET /health, /ready | 공개 | 프로세스/로컬 토큰 상태 |
| /admin | HTML 공개, API에는 관리자 토큰 필요 | 관리자 패널 |
| /admin/* | BOSS_ADMIN_TOKEN | 관리 및 감사 |
| POST /checkout, 결제 webhooks | 결제 기능 비활성화 | 503 billing_unavailable |
| /connect, /connect-data | 로컬 모드에서 직접 로컬 접근만 허용 | 클라이언트 설정 데이터; 공개 모드에서는 비활성화 |

요청 예시:

    curl https://your-domain/v1/chat/completions \
      -H 'Authorization: Bearer YOUR_NOUSLINK_API_KEY' \
      -H 'Content-Type: application/json' \
      -d '{"model":"nous/welcome","messages":[{"role":"user","content":"안녕하세요!"}]}'

API key는 Supabase bearer token과 다릅니다. 전자는 AI 클라이언트에 사용하고 후자는 캐비닛 로그인/키 발급에만 사용합니다. Chat 요청 본문은 1 MiB로 제한됩니다. 업스트림 시간 제한은 설정할 수 있으며 기본값은 120초입니다. 업스트림 429는 최대 3회 재시도하며 냉각 시간은 최대 45초입니다.

## 5. 관리자 패널

/admin을 열고 BOSS_ADMIN_TOKEN을 입력합니다. 토큰은 해당 탭의 sessionStorage에 저장됩니다.

- 개요: 키 수, 요청 수, 활성 free 요금제, 온라인 Auth 상태.
- 키: 검색, 필터, CSV 내보내기, 생성, 활성화/비활성화, 교체.
- 가입: 공개 가입 토글.
- Owner prompt: 모든 사용자 요청에 추가되는 공유 시스템 프롬프트. 최대 20,000자.
- 로그: 최근 200줄.
- 감사 기록: 최근 200개 작업.
- SQLite 백업.

Supabase 사용자는 Supabase Dashboard에서 관리합니다. Supabase 사용자를 차단해도 이미 발급된 API 키가 자동으로 비활성화되지는 않습니다. 추론을 중지하려면 NousLink Admin에서도 해당 키를 비활성화하세요.

Admin API: GET /admin/stats, /admin/keys, /admin/payments, /admin/logs, /admin/env, /admin/prompt, /admin/audit; POST /admin/key/create, /admin/key/update, /admin/key/rotate, /admin/registration, /admin/prompt, /admin/backup.

## 6. 제한 및 설정

현재 config.json에는 plans.free(requestsPerDay: 50) 및 billing.enabled: false만 있습니다.

- registration.enabled: 새 연결 키 생성 허용/차단(관리자 패널).
- registration.maxPerIpPerHour: IP당 시간당 신규 가입 최대 5회.
- registration.trustCloudflareIpHeader: BOSS_TRUST_CLOUDFLARE_IP=1도 설정된 경우에만 CF-Connecting-IP를 신뢰합니다. Tunnel 스크립트가 이 변수를 자동 설정합니다. 수동으로 실행할 때는 Cloudflare 프록시 뒤에서만 설정하고 포트 직접 접근을 차단하세요.
- security.requestsPerIpPerMinute: IP당 분당 /v1/* 요청 최대 120회.
- security.authChecksPerIpPerMinute, authFailuresPerIpPer15Min: API 키 인증 추측 공격을 방어합니다.
- security.upstreamTimeoutMs: 120000ms.
- security.allowedOrigins, allowedHosts: CORS 허용 목록(기본값은 비어 있음).

공급자 설정은 env.local.bat에 저장됩니다.

| 변수 | 값 |
|---|---|
| SUPABASE_URL | Supabase 프로젝트 URL |
| SUPABASE_ANON_KEY | 공개 Supabase 키. service-role key는 사용하지 마세요 |
| BOSS_ADMIN_TOKEN | 소유자 토큰. 온라인/Tunnel 모드 필수, 32자 이상 |
| BOSS_HOST, BOSS_PORT | 바인딩 호스트/포트. 보통 스크립트에서 설정 |
| BOSS_NODE | PATH에서 Node.js를 찾지 못할 때 사용할 경로 |
| OPENCODE_CLI | OpenCode CLI 경로 |
| CLOUDFLARED_EXE | 선택적 cloudflared.exe 경로 |
| NOUSBRIDGE_DATA_DIR | 비공개 데이터 디렉터리 재정의. 이전 변수명도 호환을 위해 유지 |

## 7. 데이터, 보안 및 백업

기본 데이터 디렉터리는 %LOCALAPPDATA%/NousLink/data입니다.

- SQLite nouslink.sqlite: API 키 salt/해시, 계정, Supabase user ID → key ID 매핑, 잔액/예약, 가입 기록 및 감사 데이터.
- nous-session.json: Nous 업스트림 비밀 정보.
- Tunnel connect-key.json, connect-data.json, connect-details.html: 평문 API key.
- logs/gateway.log: JSON 로그, 약 5 MiB 단위 로테이션, 최대 3개 보관.
- backups/: SQLite 스냅샷 및 가져온 백업 데이터.

로컬 env.local.bat은 보호된 디렉터리로 복사됩니다. Windows ACL은 현재 사용자와 SYSTEM에만 접근을 허용합니다. .env, env.local.bat, 세션/키/Tunnel 파일, 로그 디렉터리 및 데이터베이스를 공개하지 마세요.

npm run backup으로 백업을 만듭니다. 서버를 중지한 상태에서 npm run restore -- "C:\path\backup.sqlite"로 복원합니다. 무결성을 확인하고 교체 전에 현재 상태를 백업합니다. 게이트웨이가 정상 종료될 때도 스냅샷을 만들려고 시도합니다.

## 8. 문제 해결

- 캐비닛에서 Supabase가 구성되지 않았다고 표시: URL과 anon key를 설정하고 프로세스를 재시작합니다.
- 가입 후 이메일 확인을 요청: 주소를 확인하고 Supabase SMTP 및 Redirect URLs를 점검합니다.
- 캐비닛에서 401 반환: 세션이 만료되었거나 취소되었습니다. 다시 로그인합니다.
- 502 auth_provider_unavailable: 게이트웨이의 Supabase 접근, URL 및 DNS를 확인합니다.
- 429 quota_exceeded: 잔액이 소진되었습니다. 타이머가 다음 지급 시각을 표시하며, 잔액을 지우지 않고 50을 추가합니다.
- 429 rate_limit_exceeded: Retry-After를 따르고 이 IP의 요청 빈도를 낮춥니다.
- 401 invalid_api_key: NousLink API secret을 사용하고 키가 폐기되지 않았는지 확인합니다.
- 502 nous_challenge/nous_auth: Nous 브라우저 확인을 완료하거나 다시 시도합니다.
- 502 nous_error 또는 429 nous_rate_limited: Nous 업스트림이 일시적으로 사용할 수 없거나 요청을 제한합니다. logs/gateway.log를 확인합니다.
- 503 auth_not_configured: Supabase 변수가 없거나 공개 모드 URL이 HTTPS가 아닙니다.
- refusing public exposure: 온라인/Tunnel 시작 시 강력한 BOSS_ADMIN_TOKEN이 제공되지 않았습니다.
- node:sqlite를 찾을 수 없음: Node.js 22.13 이상이 필요합니다.

## 9. 확인

    npm run check
    npm test
    npm run release:check

전체 백엔드 API는 외부 npm 종속성 없이 작동합니다. 실제 가입/로그인, 이메일, Supabase redirect 및 Nous 업스트림 접근에는 접속 가능한 Supabase 프로젝트와 유효한 env.local.bat 설정이 필요합니다. 사용자가 제공한 Supabase URL/key가 없으면 온라인 Auth는 활성화되지 않습니다.
