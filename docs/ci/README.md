# CI/CD 워크플로 (대기 중)

GitHub에 워크플로 파일을 올리려면 토큰에 `workflow` 권한이 필요하다. 저장소를 만든 토큰에는 이 권한이 없어서, 워크플로를 여기에 보관한다. 계획서 "CI/CD 파이프라인" 표의 단계와 아래처럼 대응한다.

| 파일                  | 계획서 단계                                        | 언제                                                               | 하는 일                                                                                                                                |
| --------------------- | -------------------------------------------------- | ------------------------------------------------------------------ | -------------------------------------------------------------------------------------------------------------------------------------- |
| (로컬) `lefthook.yml` | 1 · 커밋 전 검사                                   | 커밋                                                               | 바뀐 파일에만 Prettier·ESLint, gitleaks는 설치돼 있을 때만                                                                             |
| `ci.yml`              | 2 · 정적 검사, 3 · 단위 테스트, 5 · 빌드           | PR, main 푸시                                                      | 타입 검사, ESLint, 바뀐 파일 Prettier, Vitest(단위 + PGlite DB 테스트), `pnpm build` 후 빌드 결과물에 service role 키 등이 없는지 검사 |
| `db.yml`              | 2 · `supabase db lint`·DB 타입 최신, 4 · DB 테스트 | PR, main 푸시                                                      | `supabase start` → `db reset` → `db lint` → `supabase test db`(pgTAP) → `database.types.ts` 비교                                       |
| `e2e.yml`             | 6 · E2E                                            | Vercel 미리보기 배포 성공 시                                       | 미리보기 주소에서 Playwright (크롬, WebKit, 360px 모바일)                                                                              |
| `security.yml`        | 7 · 보안                                           | PR, main 푸시, 매주 월요일 09:00 KST                               | gitleaks 전체 이력, `pnpm audit --audit-level high` (Dependabot은 `.github/dependabot.yml`)                                            |
| `lighthouse.yml`      | 8 · 접근성                                         | 화면 파일(`app/`, `components/`, `public/`, `messages/`)이 바뀐 PR | Lighthouse CI, 접근성 90 미만이면 실패, LCP 2초 초과는 경고 (`.lighthouserc.json`)                                                     |
| `load.yml`            | 9 · 부하                                           | 수동                                                               | staging에 k6 300명 동시 신청 (`tests/load/apply-burst.js`). 실서비스 목표는 `script=preprod-1000.js`, 1,000명 (X1)                     |
| `backup.yml`          | (X1) 백업과 복구                                   | 매일 03:00 KST, 수동                                               | Supabase 백업 26시간 안 확인 + 암호화한 자체 pg_dump 30일 보관 (`docs/backup-restore.md`)                                              |
| `deploy.yml`          | 10 · 배포                                          | main 푸시, 수동                                                    | staging `db push` → staging 스모크 → production 승인 → 백업 → production `db push` → Vercel production → 스모크                        |

## 켜는 순서

아래 1·2번은 Vercel·Supabase 계정이 없어도 바로 할 수 있다.

1. **계정 없이 켜는 워크플로:** `ci.yml`, `db.yml`, `security.yml`, `lighthouse.yml`
   ```bash
   gh auth refresh -h github.com -s workflow
   mkdir -p .github/workflows
   git mv docs/ci/ci.yml docs/ci/db.yml docs/ci/security.yml docs/ci/lighthouse.yml .github/workflows/
   git commit -m "ci: 워크플로 켜기" && git push
   ```
2. **main 보호 규칙** (Settings → Branches 또는 Rulesets, 계획서 "main 보호 규칙")
   - 직접 푸시 금지, PR 승인 1명, 최신 main과 동기화된 상태에서만 합치기
   - 필수 상태 검사: `정적 검사 (타입, ESLint)`, `단위·DB 테스트 (Vitest, PGlite)`, `빌드·키 노출 검사`, `마이그레이션·pgTAP`, `gitleaks (전체 이력)`, `pnpm audit (high 이상)`. E2E를 켠 뒤에는 `Playwright (크롬, WebKit, 360px 모바일)`도 넣는다.
   - `lighthouse.yml`은 화면이 바뀐 PR에서만 돌기 때문에 필수 검사로 넣지 않는다(넣으면 화면을 안 바꾼 PR이 영원히 대기한다).
3. **Supabase staging·production 프로젝트를 만든 뒤:** 아래 "GitHub Environments"와 "비밀 값"을 채우고 `deploy.yml`, `load.yml`, `backup.yml`을 옮긴다.
4. **Vercel 프로젝트를 만든 뒤:** GitHub 연동을 켜서 PR마다 미리보기가 올라오게 하고 `e2e.yml`을 옮긴다. 그리고 main의 자동 운영 배포를 꺼서 `deploy.yml`만 운영에 올리게 한다(DB를 먼저 바꾸고 앱을 나중에 올리는 순서를 지키기 위해서다). 저장소 루트의 `vercel.json`이 이 설정을 이미 담고 있다.
   ```json
   { "git": { "deploymentEnabled": { "main": false } } }
   ```
   그래서 `deploy.yml`을 켜기 전에는 main이 운영에 배포되지 않는다. 그 사이에 운영 배포가 필요하면 `vercel deploy --prod`로 직접 올린다.

워크플로를 옮긴 뒤에는 Dependabot이 액션 버전도 관리한다(`.github/dependabot.yml`의 `github-actions`).

## GitHub Environments

Settings → Environments에서 두 개를 만든다. 같은 이름의 비밀 값을 환경마다 다른 값으로 넣는다.

| 환경         | 보호 규칙                                                                                                                                                         | 쓰는 워크플로                    |
| ------------ | ----------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------- |
| `staging`    | 없음 (배포 브랜치는 모든 브랜치, 수동 워크플로로 PR 브랜치의 마이그레이션을 올릴 수 있게)                                                                         | `deploy.yml` 1·2단계, `load.yml` |
| `production` | **Required reviewers: 릴리스 담당** (계획서 "배포 순서" 3단계), Deployment branches: `main`만. 비밀 값은 릴리스 담당과 B만 볼 수 있게 저장소 관리자를 최소로 둔다 | `deploy.yml` 3~5단계             |

## 비밀 값과 변수

이름은 `.env.example`과 같게 한다. 앱이 실행 중에 쓰는 값(`ANTHROPIC_API_KEY`, `RESEND_API_KEY`, `CRON_SECRET`, `APP_ENV` 등)은 GitHub이 아니라 **Vercel 환경변수**(Preview = staging, Production = production)에 둔다. `deploy.yml`은 `vercel pull`로 그 값을 받아 빌드한다.

**환경별 비밀 값 (`staging`, `production` 각각)**

| 이름                            | 어디에 쓰나                                            | 비고                                          |
| ------------------------------- | ------------------------------------------------------ | --------------------------------------------- |
| `SUPABASE_DB_PASSWORD`          | `supabase link`, `db push`, `db dump`                  | 프로젝트를 만들 때 정한 DB 비밀번호           |
| `NEXT_PUBLIC_SUPABASE_URL`      | `load.yml` (staging)                                   | `.env.example`과 같은 이름                    |
| `NEXT_PUBLIC_SUPABASE_ANON_KEY` | `load.yml` (staging)                                   | 〃                                            |
| `SUPABASE_SERVICE_ROLE_KEY`     | `load.yml` (staging, 선택: 끝나고 DB를 직접 세어 확인) | production 환경에는 넣지 않아도 된다          |
| `LOAD_TEST_PASSWORD`            | `load.yml` (staging)                                   | staging 시드의 가상 부하 테스트 계정 비밀번호 |
| `BACKUP_PASSPHRASE`             | `deploy.yml`, `backup.yml` (production)                | 백업 암호화 문구. 릴리스 담당이 따로 보관한다 |

**환경별 변수 (Variables)**

| 이름                      | 예                        | 비고                              |
| ------------------------- | ------------------------- | --------------------------------- |
| `SUPABASE_PROJECT_REF`    | `abcdefghijklmnop`        | 환경마다 다른 프로젝트            |
| `PRODUCTION_URL`          | `https://itda.vercel.app` | production 환경. 운영 스모크 주소 |
| `LOAD_USER_EMAIL_PATTERN` | `load-{n3}@example.test`  | staging 환경. 가상 계정만         |

**저장소 비밀 값 (Repository secrets)**

| 이름                              | 어디에 쓰나                    | 비고                                                           |
| --------------------------------- | ------------------------------ | -------------------------------------------------------------- |
| `SUPABASE_ACCESS_TOKEN`           | Supabase CLI (`deploy.yml`)    | Supabase 계정 → Access Tokens                                  |
| `VERCEL_TOKEN`                    | Vercel CLI (`deploy.yml`)      | Vercel → Account Settings → Tokens                             |
| `VERCEL_AUTOMATION_BYPASS_SECRET` | `e2e.yml`, `deploy.yml` 스모크 | Vercel 배포 보호를 켰을 때 Protection Bypass for Automation 값 |

**저장소 변수 (Repository variables)**

| 이름                                 | 비고                                                                                                 |
| ------------------------------------ | ---------------------------------------------------------------------------------------------------- |
| `VERCEL_ORG_ID`, `VERCEL_PROJECT_ID` | `vercel link` 후 `.vercel/project.json`에 있는 값                                                    |
| `DEPLOY_FREEZE`                      | `true`면 운영 배포를 막는다. 신청 오픈 24시간 전부터 그 회차 마감까지 켠다 (계획서 "배포 금지 시간") |

CI(`ci.yml`, `db.yml`, `lighthouse.yml`)는 비밀 값이 필요 없다. 빌드는 가짜 값으로 하고, 키 노출 검사는 표식 값을 넣어 빌드한 뒤 결과물에서 찾는다.

## 키 노출 검사

`pnpm build && pnpm check:bundle` (`scripts/check-build-secrets.mjs`)

- `.next/static`(브라우저로 내려가는 파일): `.env.example`의 서버 전용 값(`SUPABASE_SERVICE_ROLE_KEY`, `ANTHROPIC_API_KEY`, `RESEND_API_KEY`, `CRON_SECRET`)의 실제 값, 그 변수 이름, `"role":"service_role"`이 든 JWT, `sb_secret_`·`sk-ant-` 모양 문자열이 하나라도 있으면 실패
- `.next` 전체: 실제 값이 있으면 실패 (서버 코드에 변수 이름이 있는 것은 괜찮다)
- `deploy.yml`은 `vercel build` 결과물(`.vercel/output`)을 실제 키로 같은 방식으로 검사한다.

## 백업과 복구

`deploy.yml`은 production `db push` 전에 `supabase db dump`(pg_dump)로 역할·스키마·데이터를 받아 `BACKUP_PASSPHRASE`로 암호화한 뒤 실행 아티팩트(30일 보관)로 남긴다. 복구는 데이터가 상했을 때만 한다 (계획서 "롤백"). 매일 확인·사본은 `backup.yml`, 복구 절차와 분기 리허설은 `docs/backup-restore.md`.

```bash
gh run download <run-id> -n db-backup-production-<sha>
gpg --decrypt backup-<sha>.tgz.gpg > backup.tgz && mkdir backup && tar -xzf backup.tgz -C backup
psql --single-transaction -v ON_ERROR_STOP=1 -f backup/roles.sql -f backup/schema.sql \
  -c 'SET session_replication_role = replica' -f backup/data.sql --dbname "<연결 문자열>"
```

## 부하 테스트 (load.yml)

staging에 아래를 준비한 뒤 Actions → Load (k6) → Run workflow에서 프로그램 id를 넣는다.

- 신청 오픈 상태인 선착순 프로그램 1개: 정원 30, 대기 한도 270 이상(작으면 `waitlist_full`이 정상 응답으로 집계된다)
- 가입·승인을 마친 가상 계정 300개 (`LOAD_USER_EMAIL_PATTERN`, `LOAD_TEST_PASSWORD`). 실제 개인정보를 쓰지 않는다.
- Supabase Auth의 로그인 속도 제한에 걸리면 staging에서만 한도를 올리거나 토큰 파일(`USER_TOKENS_FILE`)을 쓴다. 토큰 파일은 `node tests/load/make-tokens.mjs`로 미리 만든다(동시 로그인 수를 낮추고 429면 기다렸다 다시 시도한다).

로컬 실행 방법과 환경변수는 `tests/load/apply-burst.js` 맨 위 주석에 있다.

## 로컬에서

- 커밋 전 검사: `pnpm install`이 `prepare` 스크립트로 lefthook 훅을 설치한다. gitleaks는 따로 설치하면 함께 돈다.
- E2E: 처음 한 번 `pnpm exec playwright install chromium webkit`, 그다음 `pnpm test:e2e` (dev 서버를 자동으로 띄운다). 배포된 주소를 검사하려면 `PLAYWRIGHT_BASE_URL=https://… pnpm test:smoke`.
- 부하: [k6](https://grafana.com/docs/k6/latest/set-up/install-k6/) 설치 후 `tests/load/apply-burst.js` 주석대로.
