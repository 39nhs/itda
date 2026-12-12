# CI/CD 워크플로 (대기 중)

GitHub에 워크플로 파일을 올리려면 토큰에 `workflow` 권한이 필요하다. 저장소를 만든 토큰에는 이 권한이 없어서, 워크플로를 여기에 보관한다. 단계 번호는 계획서(`docs/plan.md`) "CI/CD 파이프라인" 표의 번호다.

| 파일                       | 계획서 단계      | 언제                                                          | 하는 일                                                                                                                      | 통과 기준                       |
| -------------------------- | ---------------- | ------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------- | ------------------------------- |
| (로컬) `.husky/pre-commit` | 1 · 커밋 전 검사 | 로컬 커밋                                                     | 바뀐 파일에만 ESLint·Prettier(lint-staged), gitleaks(설치돼 있으면)                                                          | 오류 0                          |
| `ci.yml`                   | 2·3·5            | PR 푸시, main                                                 | 타입 검사, ESLint, Prettier(바뀐 파일), Vitest(단위 + PGlite DB 테스트), 빌드, 빌드 결과물에 service role 키가 없는지        | 오류 0, 키 노출 0               |
| `db.yml`                   | 2(DB)·4          | `supabase/**`가 바뀐 PR, main                                 | `supabase start`로 마이그레이션·시드 적용, `db reset`, `supabase db lint`, DB 타입 파일 최신 여부, `supabase test db`(pgTAP) | 권한 매트릭스 100% 일치         |
| `e2e.yml`                  | 6 · E2E          | Vercel 미리보기 배포 성공 뒤                                  | 미리보기 주소에서 Playwright (크롬·WebKit·360px 모바일 크롬·사파리)                                                          | 핵심 시나리오 전부 통과         |
| `security.yml`             | 7 · 보안         | PR, 매주 월요일 09:00 KST                                     | gitleaks 전체 이력, `pnpm audit --audit-level high`                                                                          | high 이상 0                     |
| `lighthouse.yml`           | 8 · 접근성       | 화면(`app/`, `components/`, `messages/`, `public/`)이 바뀐 PR | Lighthouse CI(모바일, 4G 시뮬레이션), 설정은 루트 `lighthouserc.json`                                                        | 접근성 90 이상                  |
| `load.yml`                 | 9 · 부하         | 수동 실행                                                     | staging에 k6로 가상 사용자 300명 동시 신청 (`tests/load/apply-burst.js`)                                                     | 확정 정확히 30, 중복 0, p95 1초 |
| `deploy.yml`               | 10 · 배포        | main 머지                                                     | staging `db push` → staging 스모크 → production 승인 → `pg_dump` 백업 → production `db push` → Vercel production → 스모크    | 스모크 통과                     |

Dependabot(7단계)은 워크플로가 아니라서 이미 `.github/dependabot.yml`에 있다(npm, 매주 월요일).

## 켜는 방법

```bash
gh auth refresh -h github.com -s workflow
mkdir -p .github/workflows && git mv docs/ci/*.yml .github/workflows/
git commit -m "ci: 워크플로 켜기" && git push
```

`ci.yml`, `security.yml`, `lighthouse.yml`, `db.yml`은 비밀 값 없이 바로 돈다. `e2e.yml`, `load.yml`, `deploy.yml`은 아래 계정·비밀 값·Environments가 준비된 뒤에 돈다(그 전에는 실패하므로, 계정이 없으면 이 세 파일은 옮기지 않고 둬도 된다).

## 준비할 것

### 1. 계정

- **Supabase:** staging, production 프로젝트 두 개(계획서 "브랜치와 환경 전략"). 각 프로젝트의 project ref, DB 비밀번호, API 키를 확인한다.
- **Vercel:** 프로젝트를 이 저장소에 연결한다. Environment Variables의 **Preview**에는 staging Supabase 값을, **Production**에는 production 값을 넣는다(이름은 `.env.example`과 같다).
  - 루트 `vercel.json`이 main 브랜치의 자동 배포를 꺼 둔다. production 배포는 `deploy.yml`이 승인 뒤에만 한다. PR 미리보기 배포는 그대로 자동이다.
  - Deployment Protection을 켜면 Settings → Deployment Protection → Protection Bypass for Automation에서 값을 만들어 `VERCEL_AUTOMATION_BYPASS_SECRET`에 넣는다.

### 2. 저장소 비밀 값 (Settings → Secrets and variables → Actions → Repository secrets)

| 이름                              | 쓰는 곳     | 값                                                                   |
| --------------------------------- | ----------- | -------------------------------------------------------------------- |
| `SUPABASE_ACCESS_TOKEN`           | deploy      | Supabase 계정의 Access Token (supabase.com/dashboard/account/tokens) |
| `VERCEL_TOKEN`                    | deploy      | Vercel Account Settings → Tokens                                     |
| `VERCEL_ORG_ID`                   | deploy      | `vercel link` 뒤 `.vercel/project.json`의 `orgId`                    |
| `VERCEL_PROJECT_ID`               | deploy      | 같은 파일의 `projectId`                                              |
| `VERCEL_AUTOMATION_BYPASS_SECRET` | e2e, deploy | 배포 보호 우회 값 (보호를 안 켜면 비워 둠)                           |
| `LHCI_GITHUB_APP_TOKEN`           | lighthouse  | 선택. Lighthouse CI GitHub App을 설치하면 PR 상태로 결과를 보여 준다 |

### 3. GitHub Environments (Settings → Environments)

환경별로 값이 다른 것은 Environment에 둔다. 앱 환경변수와 같은 값은 `.env.example`과 같은 이름을 쓴다.

**`staging`** — 보호 규칙 없음

| 종류     | 이름                                    | 쓰는 곳     | 값                                                                                 |
| -------- | --------------------------------------- | ----------- | ---------------------------------------------------------------------------------- |
| variable | `SUPABASE_PROJECT_REF`                  | deploy      | staging 프로젝트 ref                                                               |
| secret   | `SUPABASE_DB_PASSWORD`                  | deploy      | staging DB 비밀번호                                                                |
| secret   | `NEXT_PUBLIC_SUPABASE_URL`              | load        | staging 주소                                                                       |
| secret   | `NEXT_PUBLIC_SUPABASE_ANON_KEY`         | load        | staging 공개 키                                                                    |
| secret   | `SUPABASE_SERVICE_ROLE_KEY`             | load        | staging service role 키 (k6 시작 전·끝난 뒤 검사용)                                |
| variable | `E2E_GRADUATE_EMAIL`, `E2E_STAFF_EMAIL` | e2e, deploy | staging 시드의 가상 졸업생·상담사 계정                                             |
| secret   | `E2E_PASSWORD`                          | e2e, deploy | 위 가상 계정의 비밀번호                                                            |
| variable | `LOAD_USER_EMAIL_PATTERN`               | load        | 부하 테스트 가상 졸업생 이메일 형식, 예: `load-{n}@example.test` (`{n}` = 001~300) |
| secret   | `LOAD_USER_PASSWORD`                    | load        | 부하 테스트 가상 계정 공통 비밀번호                                                |

**`production`** — Required reviewers에 릴리스 담당(과 B)을 넣고, Deployment branches를 `main`으로 제한한다. 계획서 "비밀 키: production 키는 릴리스 담당과 B만".

| 종류            | 이름                                                    | 쓰는 곳 | 값                                                                                            |
| --------------- | ------------------------------------------------------- | ------- | --------------------------------------------------------------------------------------------- |
| variable        | `SUPABASE_PROJECT_REF`                                  | deploy  | production 프로젝트 ref                                                                       |
| variable        | `APP_URL`                                               | deploy  | 운영 주소 (스모크 대상)                                                                       |
| secret          | `SUPABASE_DB_PASSWORD`                                  | deploy  | production DB 비밀번호                                                                        |
| secret          | `PRODUCTION_DB_URL`                                     | deploy  | `pg_dump`용 연결 문자열 (Supabase → Connect → Session pooler, `postgresql://…:5432/postgres`) |
| secret          | `BACKUP_PASSPHRASE`                                     | deploy  | 백업 파일 암호화 문구. 복원할 때 필요하므로 팀 비밀번호 관리자에도 둔다                       |
| variable·secret | `E2E_GRADUATE_EMAIL`, `E2E_STAFF_EMAIL`, `E2E_PASSWORD` | deploy  | 운영의 데모 시드 계정                                                                         |

### 4. main 보호 규칙 (Settings → Branches)

계획서 "main 보호 규칙": 직접 푸시 금지, 승인 1명, 최신 main과 동기화된 상태에서만 합치기, 필수 상태 검사에 다음을 넣는다.

- CI: `타입 검사`, `ESLint·Prettier`, `단위·DB 테스트 (Vitest + PGlite)`, `빌드·키 노출 검사`
- DB: `마이그레이션·pgTAP` (paths 필터 때문에 안 도는 PR이 막히지 않게, 필수로 넣으려면 paths 필터를 빼거나 건너뛰는 잡을 둔다)
- E2E: `Playwright (크롬·WebKit·360px 모바일)`

## 운영 메모

- **배포 금지 시간:** 신청 오픈 24시간 전부터 그 회차 마감까지는 production 승인을 누르지 않는다(계획서 "브랜치와 환경 전략"). 승인 대기 중인 배포는 그 기간이 끝난 뒤 승인한다.
- **백업 복원:** `deploy` 실행의 `prod-db-backup-<sha>` 아티팩트(14일 보관)를 받아 `gpg --decrypt` 후 `pg_restore`. 데이터가 상했을 때만 쓴다. 평소에는 고치는 마이그레이션을 새로 낸다(계획서 "롤백").
- **E2E·스모크:** 시나리오는 `tests/e2e/`에 있다. 화면이 생기기 전이라 본문은 `test.fixme`이고, 랜딩 페이지 스모크만 실제로 돈다. 로컬은 `pnpm exec playwright install chromium webkit` 뒤 `pnpm test:e2e`(E2E_BASE_URL이 없으면 `pnpm dev`를 띄움).
- **부하 테스트:** staging에 정원 30인 부하 테스트 전용 선착순 프로그램(신청 0건)과 가상 졸업생 300명이 시드돼 있어야 한다. 한 번 돌리면 신청이 쌓이므로 다시 돌릴 때는 새 프로그램을 쓰거나 신청을 지운다. Supabase Auth 로그인 횟수 제한(기본 5분에 30회/IP)에 걸리면 staging의 Auth → Rate Limits를 테스트 동안만 올린다. 로컬: `k6 run tests/load/apply-burst.js` (환경변수는 스크립트 머리말). 설계서 "같은 사람 연타"는 `VUS=1 TAPS=20`.
- **Lighthouse 화면 로딩 2초:** CI 러너의 시뮬레이션 수치는 흔들리므로 LCP 2초는 경고로 두었다. 실제 화면이 생기면 기준을 실패로 올릴지 정한다.
- **gitleaks 로컬 설치:** `winget install gitleaks` / `brew install gitleaks`. 없으면 커밋 전 검사가 경고만 하고 넘어간다.
