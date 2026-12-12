# NousLink Free — 스크린샷 가이드

시작 및 주요 시나리오를 화면으로 확인하는 안내서입니다. 스크린샷은 아카이브에서 압축을 푼 깨끗한 복사본에서 촬영했습니다. 데이터는 첫 실행 시 생성되며 아카이브에는 비밀 정보가 없습니다. 테스트를 분리하기 위해 **8899** 포트를 사용했고, 일반 실행에서는 **8787**을 사용합니다. 화면은 동일합니다.

## 1. 요구 사항 및 압축 해제

- Windows 10/11, Node.js **22.13 이상** (npm 의존성 없음).
- `NousLink-Free-clean.zip`을 원하는 폴더에 압축 해제합니다.
- `start_project.bat`(게이트웨이 + OpenCode) 또는 `start_nouslink.bat`(게이트웨이만)을 실행합니다.

`%LOCALAPPDATA%\NousLink\data` 폴더는 자동으로 생성됩니다. 여기에는 키, 사용량, Nous 세션 및 관리자 토큰이 저장됩니다. 첫 실행 시 `BOSS_ADMIN_TOKEN`이 자동 생성되어 콘솔에 **한 번** 표시되고 해당 폴더의 `env.local.bat`에 저장됩니다.

## 2. 메인 페이지

실행 후 `http://127.0.0.1:8787/`을 엽니다.

![NousLink 메인 페이지](screenshots/01-landing.jpeg)

무료 요금제(하루 50회 요청), `/v1/chat/completions` 요청 예시, 섹션 링크, 카비넷으로 이동하는 버튼이 표시됩니다.

## 3. 개인 카비넷

![카비넷: Supabase Auth 로그인](screenshots/02-cabinet.jpeg)

카비넷은 Supabase Auth(이메일/비밀번호)를 사용합니다. 깨끗한 빌드에서는 `SUPABASE_URL`과 `SUPABASE_ANON_KEY`가 설정되지 않아 안내 메시지가 표시되고 로그인 버튼이 비활성화됩니다. 등록 없이 로컬로 사용하는 경우 정상적인 동작입니다.

카비넷을 활성화하려면:

1. Supabase 프로젝트를 만들고 Email 공급자와 이메일 확인을 활성화합니다.
2. Redirect URLs에 `http://127.0.0.1:8787/cabinet`과 `http://localhost:8787/cabinet`을 추가합니다.
3. `env.example.bat`을 프로젝트 루트의 `env.local.bat`으로 복사하고 `SUPABASE_URL`과 공개 `SUPABASE_ANON_KEY`를 설정합니다. service-role 키는 사용하지 마세요.
4. 게이트웨이를 재시작합니다. 로그인 후 "키 받기"를 누르면 키가 한 번 표시됩니다.

## 4. `/connect` 페이지

![타사 애플리케이션 연결 페이지](screenshots/03-connect.jpeg)

브리지가 실행 중인 컴퓨터에서만 열립니다. "새로고침", "연결 확인" 버튼과 Base URL, API 키, `nous/welcome` 모델이 표시됩니다. 터널이 실행되지 않으면 값이 비어 있으며 정상입니다. `start_cloudflare_tunnel.bat`을 실행하면 공개 주소와 키가 표시됩니다.

이 HTML 페이지는 API 키가 포함되어 있으므로 공개하지 마세요.

## 5. 관리자 패널

`http://127.0.0.1:8787/admin`을 열고 `BOSS_ADMIN_TOKEN`을 입력합니다(첫 실행 시 콘솔 또는 `%LOCALAPPDATA%\NousLink\data\env.local.bat` 참조).

![관리자 패널 로그인](screenshots/04-admin-login.jpeg)

### 개요

![개요: 통계 및 통합 상태](screenshots/05-admin-overview.jpeg)

키 수, 유료 계정, 오늘의 요청 수, 결제 수, 요금제, 통합 설정 여부를 확인할 수 있습니다. 비밀 값은 표시되지 않습니다.

### 키 생성

![새 API 키 대화상자](screenshots/06-admin-created-key.jpeg)

"+ 키 만들기"를 누르고 이름을 입력한 뒤 "만들기"를 누릅니다. 키는 한 번만 표시되므로 즉시 복사하세요.

![API 키 테이블](screenshots/07-admin-keys.jpeg)

테이블에서 검색, 상태 필터, 키 활성화/비활성화, 요금제 변경이 가능합니다.

### 시스템 프롬프트

![시스템 프롬프트 저장](screenshots/08-admin-prompt.jpeg)

소유자 프롬프트는 모든 요청에 시스템 메시지로 삽입되며 재시작 없이 즉시 적용됩니다.

### 환경 및 백업

![환경 변수 및 백업 생성](screenshots/09-admin-settings.jpeg)

Supabase, 결제 공급자, 관리자 토큰 설정 여부를 확인하고, 등록을 켜거나 끄고, 검증된 SQLite 백업을 만들 수 있습니다.

## 6. Nous 브라우저 확인

첫 요청 시 무료 Nous 게스트 액세스에 일회용 브라우저 확인이 필요할 수 있습니다. 게이트웨이는 **정확한 확인 URL을 브라우저에서 자동으로 엽니다**. 동일한 코드는 1분에 한 번 이상 다시 열리지 않습니다.

![challengeUrl이 포함된 502 응답](screenshots/10-challenge-response.jpeg)

API를 직접 호출하면 `type: nous_auth`와 `challengeUrl` 필드가 포함된 응답을 받습니다.

![확인 페이지: VERIFIED](screenshots/11-challenge-verified.jpeg)

해당 URL을 브라우저에서 열고 **VERIFIED / You're all set**이 표시될 때까지 약 10초 기다립니다. 클릭할 필요는 없습니다.

![확인 후 성공한 채팅 응답](screenshots/12-chat-success.jpeg)

그다음 요청을 반복하면 `HTTP 200`이 반환됩니다. `http://127.0.0.1:8787/health`에서 `status: ready`, `challengeRequired: false`인지 확인하세요.

## 7. 진단

| 주소 | 표시 내용 |
| --- | --- |
| `/health` | 세션 상태, 확인 플래그, 호스트 및 포트 |
| `/ready` | 요청 처리 준비 상태(200/503) |
| `/v1/models` | 모델 목록(API 키 필요) |
| `/admin/logs` | 최근 로그 줄(관리자 토큰 필요) |

로그 파일: `%LOCALAPPDATA%\NousLink\data\logs\gateway.log`.

프로젝트 폴더에서 실행하는 검사(PowerShell 정책으로 `npm.ps1`이 차단될 수 있으므로 Node를 직접 호출):

```bat
node --test tests
node tools\backup.js
node tools\verify_release.js
```

## 8. 컴퓨터 간에 옮기면 안 되는 것

`%LOCALAPPDATA%\NousLink\data` 폴더에는 API 키, 잔액, Nous 세션 및 관리자 토큰이 들어 있습니다. 아카이브에는 포함되지 않으므로 새 장치에서는 깨끗한 상태로 시작합니다. 이 폴더는 Windows 계정과 함께, 그리고 상태 이전이 정말 필요할 때만 복사하세요.
