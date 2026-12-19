# 잇다 (가칭) — 미취업 졸업생 관리시스템

기준 문서

- 설계서: https://claude.ai/artifact/QRtJhFyyH8JSQ8YksVqSch
- 구현 계획과 파이프라인: https://claude.ai/artifact/35NH8u8X2rtwvFZYyAmnoc

기능, 규칙, 숫자는 설계서의 표를 따른다. 함수와 테이블 이름은 설계서의 "API와 DB 함수", "데이터 모델", "추가 테이블" 표를 그대로 쓴다. 설계서와 다르게 만들면 PR에 이유를 적는다.

## 스택

- Next.js (App Router), TypeScript, Tailwind, shadcn/ui, pnpm
- Supabase (Postgres, RLS, Auth, Realtime, pg_cron, pg_net)
- Claude API, Resend
- 테스트: Vitest(단위), pgTAP(DB), Playwright(E2E), k6(부하)

## 폴더

- `app/(graduate)` 졸업생 화면, `app/(staff)` 상담사·관리자 화면
- `lib/supabase` 클라이언트·생성 타입, `lib/ai` 프롬프트·가명화·호출 제한, `lib/scoring` 위험도·추천·선발 점수(순수 함수), `lib/notify` 메일 템플릿·발송
- `supabase/migrations` 테이블·RLS·RPC(SQL), `supabase/tests` pgTAP
- `tests/unit`, `tests/e2e`, `tests/load`

## 스펙 사본

- `docs/design.md` 설계서, `docs/plan.md` 구현 계획 (Claude Docs 원본을 내보낸 사본). 그림은 빠져 있다.
- "(임의 값)"으로 표시된 값은 임의로 정한 값이다. 바꿔도 되지만 설계서와 같이 고친다.

## DB 테스트 (Docker 없이)

- `tests/db/harness.ts`가 PGlite(WASM Postgres)에 Supabase 흉내 스키마(`tests/db/supabase-shim.sql`)를 깔고 `supabase/migrations`를 순서대로 적용한다.
- RLS·RPC 테스트는 `tests/db/*.test.ts`에 Vitest로 쓴다. `asUser(uid, sql)`, `asAnon(sql)`, `asService(sql)`, `sql(sql)`(소유자), `createAuthUser(email)`.
- PGlite에 없는 확장(pg_cron, pg_net)을 쓰는 마이그레이션은 첫 줄에 `-- pglite:skip`을 적고, 그 안에는 다른 객체를 넣지 않는다.
- 권한 매트릭스의 칸 하나가 테스트 하나다 (계획서 E2).
- 실제 Supabase용 pgTAP 테스트는 CI가 켜지면(docs/ci) 추가한다.

## 명령

- `pnpm dev`, `pnpm check`(lint + typecheck + 단위·DB 테스트), `pnpm build`
- `pnpm db:start`, `pnpm db:reset`, `pnpm db:test`, `pnpm db:types` (Docker 필요, 이 개발 환경에는 없음)

## 규칙

- 금지: 브라우저 코드에서 service role 키 사용, RLS 끄기, 이미 합친 마이그레이션 수정, 테스트·시드에 실제 개인정보 넣기.
- 상태를 바꾸는 동작은 RPC나 서버 액션으로만 만들고, 같은 요청을 두 번 보내도 결과가 같게(멱등) 만든다.
- 정원, 48시간, 신청 한도 같은 규칙 숫자는 코드에 박지 않고 프로그램 행이나 settings에서 읽는다.
- 화면 문구는 설계서 문구 가이드와 `messages/ko.json` 키를 따른다. 졸업생 화면과 메일에는 "위험도", "미취업자" 같은 말을 쓰지 않는다.
- 시각은 DB에 UTC로 저장하고, 화면에는 한국 시간(KST)으로 시간대를 함께 표시한다. pg_cron은 UTC로 돈다.
- 테스트를 먼저 쓰고 구현한다. 한 PR에는 작업 하나, 마이그레이션은 PR 하나에 하나.
- 컬럼 삭제·이름 변경은 "추가 → 배포 → 정리" 두 번의 배포로 나눈다.
- PR에는 무엇을 왜 바꿨는지, 마이그레이션 여부, AI가 만든 범위, 사람이 고친 부분을 적는다.

## 브랜치

- main은 직접 푸시하지 않는다. `feat/<이름>`, `fix/<이름>`, `hotfix/<이름>`.
