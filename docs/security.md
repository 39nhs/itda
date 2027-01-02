# 보안 기본 (E25)

설계서 "개인정보와 보안 > 보안 기능" 표의 MVP 칸을 어디서 어떻게 만들었는지, 화면에서 어떻게 부르는지 적는다.
DB는 `supabase/migrations/20261216006000_security_basics.sql`, 코드는 `lib/security/`.
아직 켜지 않았거나 비어 있는 보안은 [security-later.md](security-later.md)에 모아 두었다.

| 보안 기능            | 만든 것                                                                                                                              | 확인 테스트                                                              |
| -------------------- | ------------------------------------------------------------------------------------------------------------------------------------ | ------------------------------------------------------------------------ |
| 로그인 5회 실패 잠금 | `auth_lockouts` + `auth_guard_check/fail/reset` RPC(service_role), `lib/security/login-guard.ts`                                     | `tests/db/security-lockout.test.ts`                                      |
| 본인 확인 3회 잠금   | 같은 장치(kind = identity), `registerGraduateWithLockout`                                                                            | `tests/db/security-lockout.test.ts`                                      |
| 비밀번호 10자 이상   | `passwordSchema` (Supabase Auth 최소 길이는 대시보드에서 10으로)                                                                     | `lib/security/validation.test.ts`                                        |
| 세션 시간            | proxy의 마지막 활동 쿠키(`lib/security/session.ts`), 역할 클레임 훅 `custom_access_token_hook`                                       | `lib/security/session.test.ts`, `tests/unit/supabase-proxy-idle.test.ts` |
| 비밀번호 변경 시     | `changePasswordAndSignOutOthers` (`signOut({scope: "others"})`)                                                                      | `lib/security/password.test.ts`                                          |
| 계정당 속도 제한     | `rate_limit_counters` + `check_rate_limit` RPC, `lib/security/rate-limit.ts`                                                         | `tests/db/security-rate-limit.test.ts`                                   |
| 오픈 직후 반복 기록  | `security_events`(kind = open_burst, rate_limited). 자동 차단은 확장                                                                 | `tests/db/security-rate-limit.test.ts`                                   |
| 입력 검증            | `lib/security/validation.ts`(zod), ESLint `react/no-danger`                                                                          | `lib/security/validation.test.ts`                                        |
| 화면 노출 최소화     | `lib/security/mask.ts`(상담사 화면도 이것 하나), 전체 보기는 `reveal_graduate_contact` RPC(20261216004000, 감사 로그 contact_viewed) | `lib/security/mask.test.ts`, `tests/db/security-access.test.ts`          |
| 내보내기 통제        | `record_export` RPC(관리자만, 사유 필수, 감사 로그 export), `lib/security/export.ts`(CSV 머리)                                       | `lib/security/export.test.ts`, `tests/db/security-access.test.ts`        |
| 감사 로그 추가만     | 이미 있음(20261214000300). 이 작업이 남기는 기록도 고칠 수 없는지 확인                                                               | `tests/db/security-access.test.ts`                                       |
| 보안 헤더            | `lib/security/headers.ts` → `next.config.ts` headers()                                                                               | `lib/security/headers.test.ts`                                           |
| 증빙 파일            | 버킷 `proofs`(20261216003000) + 상담사 읽기 정책 `proofs_select_staff`, 10분 서명 URL 도우미                                         | `tests/db/security-access.test.ts`, `lib/security/evidence.test.ts`      |
| 탈퇴                 | `delete_my_account` RPC + `lib/security/delete-account.ts`(증빙·auth 계정 삭제)                                                      | `tests/db/security-delete-account.test.ts`                               |
| 비밀 키·의존성 점검  | 이미 있음(`docs/ci/security.yml`, lefthook gitleaks). 손대지 않음                                                                    | –                                                                        |

숫자(5회·15분, 3회·10분, 속도 한도, 내보내기 사유 길이)는 settings의 `security.*` 키에서 읽는다. 세션 시간(30일·8시간)만
proxy가 요청마다 DB를 읽지 않도록 `lib/security/session.ts`에 둔다.

## 로그인 잠금 (로그인 화면 서버 액션)

잠금 표와 RPC는 service_role 전용이라 브라우저에서 부를 수 없다. 로그인은 반드시 서버 액션에서 이 함수로 한다.

```ts
"use server";
import { redirect } from "next/navigation";
import { signInWithPasswordGuarded } from "@/lib/security/login-guard";

export async function loginAction(formData: FormData) {
  const r = await signInWithPasswordGuarded(
    formData.get("email"),
    formData.get("password"),
  );
  if (r.ok) redirect(nextPath); // 세션 쿠키는 이미 심어졌다
  return r; // 화면이 r.code로 문구를 고른다
}
```

| `r.code`              | 뜻                                                               | 화면 안내 예                                          |
| --------------------- | ---------------------------------------------------------------- | ----------------------------------------------------- |
| `invalid_input`       | 형식이 틀림(`r.fields`: email → invalid_email 등). 세지 않음     | 칸 옆 오류                                            |
| `invalid_credentials` | 이메일이나 비밀번호가 틀림. `r.remaining` = 잠기기까지 남은 횟수 | "이메일이나 비밀번호를 확인해 주세요 (n번 남음)"      |
| `locked`              | 잠김. `r.lockedUntil`(UTC), `r.retryAfterSeconds`                | "15분 뒤에 다시 시도해 주세요" + 비밀번호 재설정 링크 |
| `auth_error`          | 이메일 미인증 등 Supabase 오류(`r.authCode`). 세지 않음          | authCode별 안내                                       |

- 잠금 열쇠는 소문자 이메일이다. 없는 이메일도 똑같이 세고 잠그므로 가입 여부가 드러나지 않는다.
- 표에는 열쇠의 SHA-256만 남는다.

### 가입 2단계 본인 확인

```ts
import { registerGraduateGuarded } from "@/lib/security/login-guard";
const r = await registerGraduateGuarded({ studentNo, name, birth, email });
// r.ok → r.data = register_graduate 결과 {graduate_id, approval_status, code, counselor_id}
// r.code: invalid_input | identity_mismatch(r.remaining) | locked(10분, "상담사 확인 요청" 안내) | already_registered(r.detail = a***@...) | ...
```

계정(`user:<uid>`)과 학번(`student:<학번>`) 두 열쇠에 실패를 센다. 계정을 바꿔 가며 남의 학번을 맞혀 보는 것도 막는다.

## 세션 시간

- `proxy.ts` → `lib/supabase/proxy.ts`가 요청마다 `itda_last_active` 쿠키(httpOnly, `v1.<세션 id>.<ms>`)를 읽고 1분마다 갱신한다.
- 쉰 시간이 졸업생 30일, 상담사·관리자 8시간을 넘으면 `signOut({scope: "local"})` 뒤 `/login?next=<경로>&reason=idle`로 보낸다.
  로그인 화면은 `reason=idle`이면 "오래 쓰지 않아 로그아웃했어요" 같은 안내를 보여 주면 된다.
- 역할은 액세스 토큰의 `user_role` 클레임(훅 `public.custom_access_token_hook`)에서 읽는다. 훅이 꺼져 있으면 8시간이 넘었을 때만 DB에서 역할을 읽는다.
- 쿠키가 없으면 로그인 시각(JWT `amr`)부터 센다.

### 비밀번호 변경

```ts
import { changePasswordAndSignOutOthers } from "@/lib/security/password";
const supabase = await createServerSupabaseClient();
const r = await changePasswordAndSignOutOthers(
  supabase.auth,
  formData.get("password"),
);
// r.ok → 다른 기기 세션 끊김. r.code: invalid_input(password_too_short) | auth_error(same_password 등)
```

## 계정당 요청 속도 제한

상태를 바꾸는 서버 액션은 RPC를 부르기 전에 부른다. 사용자 세션 클라이언트를 넘긴다.

```ts
import { enforceRateLimit, RateLimitError } from "@/lib/security/rate-limit";
import { asRpcClient } from "@/lib/security/rpc";

const supabase = await createServerSupabaseClient();
try {
  await enforceRateLimit(asRpcClient(supabase), "apply", programId); // 프로그램 id면 오픈 직후 반복 요청도 기록
} catch (e) {
  if (e instanceof RateLimitError)
    return {
      ok: false,
      code: "rate_limited",
      retryAfterSeconds: e.result.retryAfterSeconds,
    };
  throw e;
}
const { data, error } = await supabase.rpc("apply_to_program", {
  p_program_id: programId,
});
```

action과 한도(settings `security.rate_limits`, 임의 값): apply 10/분, wishlist 30/분, checkin 10/분, counseling 10/분,
employment 5/분, upload 10/10분, export 10/시간, account 5/10분, 그 밖 default 30/분.

한계: 서버 액션을 거치지 않고 PostgREST로 RPC를 바로 부르면 이 제한을 지나친다. 중복 신청은 DB 유니크 제약이 막고,
비정상 요청 자동 차단은 확장(설계서)이다.

## 입력 검증

```ts
import {
  parseInput,
  studentNoSchema,
  emailSchema,
  phoneSchema,
  freeText,
} from "@/lib/security/validation";
const schema = z.object({ phone: phoneSchema, memo: freeText(5000) });
const r = parseInput(schema, input); // {ok, data} | {ok: false, code: "invalid_input", fields: {phone: "invalid_phone"}}
```

오류 코드: `required`, `too_short`, `too_long`, `html_not_allowed`, `invalid_student_no`, `invalid_email`, `invalid_phone`,
`invalid_birth`, `password_too_short`, `password_too_long`. HTML 판정은 DB `staff_text_has_html()`과 같다.
화면 출력은 React가 이스케이프한다. `dangerouslySetInnerHTML`은 ESLint `react/no-danger`가 막는다.

## 연락처 가림과 전체 보기

```ts
import { maskPhone, maskEmail } from "@/lib/security/mask";
maskPhone("010-1234-5678"); // "010-****-5678"
maskEmail("abc@example.com"); // "a***@example.com"
// "전체 보기"를 누르면 (담당 상담사·관리자만, 감사 로그 contact_viewed, 20261216004000)
const { data } = await supabase.rpc("reveal_graduate_contact", {
  p_graduate_id: id,
}); // {graduate_id, phone, email}
```

## 내보내기 (export_report 서버 액션)

```ts
import {
  recordExport,
  buildAuditedCsv,
  exportFileName,
} from "@/lib/security/export";
const rec = await recordExport(asRpcClient(supabase), {
  kind: "dept_status",
  reason,
  rowCount: rows.length,
  params: { from, to },
});
if (!rec.ok) return rec; // 사유 없음 → fields.reason = "required" | "too_short"
const csv = buildAuditedCsv({
  title: "학과별 현황",
  columns,
  rows,
  meta: rec.record,
});
// new Response(csv, { headers: { "content-type": "text/csv; charset=utf-8", "content-disposition": `attachment; filename="${exportFileName("dept_status", rec.record.exportedAt)}"` } })
```

관리자가 아니면 `SecurityRpcError(forbidden)`. 파일 머리에 제목·(기간)·내보낸 사람·시각(KST)·(사유)·(감사 로그 번호)·(안내)가 들어간다.
통계 화면 보고서 내보내기(`app/(staff)/staff/stats/actions.ts`)는 행과 감사 로그(report_exported)를 한 트랜잭션에서 만드는
`export_report_rows`를 쓰므로 `recordExport`를 부르지 않고, 사유 검사(`exportReasonSchema`)·속도 제한(export)·파일 형식(`buildAuditedCsv`)만 여기 것을 쓴다.
`=`, `+`, `-`, `@`로 시작하는 칸은 앞에 `'`를 붙여 수식으로 열리지 않게 한다.

## 증빙 파일

- 올리기: 졸업생 브라우저가 `proofs` 버킷 본인 폴더에 바로 올린다 (`lib/support/files.ts`, 정책 `proofs_insert_own`).
  - 취업 증빙 `<uid>/employment/<id>.<확장자>`, 불참 이의 증빙 `<uid>/appeals/<id>.<확장자>` (`evidencePath(uid, "appeals", ext)`)
  - DB에는 경로를 넣는다: `report_employment(p_file_path)`, `submit_appeal(p_file)`.
- 읽기: 본인(`proofs_select_own`), 담당 상담사, 그 이의 신청을 다룰 수 있는 운영 상담사·관리자(`proofs_select_staff`).
  정해진 모양이 아닌 경로는 상담사가 읽지 못한다.
- 열람 링크: 서버에서 로그인한 사용자 권한으로 10분 서명 URL을 만든다. 권한이 없으면 null.

```ts
import { createEvidenceSignedUrl } from "@/lib/security/evidence";
const url = await createEvidenceSignedUrl(employment.proof_file_url); // 10분, 내려받기
```

## 탈퇴

설정 화면의 `withdrawAction`이 `deleteMyAccount()`(`lib/security/delete-account.ts`)를 부른다.

1. `delete_my_account` RPC: 진행 중 신청·상담 취소, 개인 식별 정보와 본인이 쓴 글 파기, 감사 로그. 여기까지 끝나면 탈퇴된 것이다.
2. auth 사용자 soft delete(service role). hard delete는 cascade로 통계가 사라지므로 쓰지 않는다.
3. 이 기기 세션 쿠키 삭제.

파기 본문은 보존 기간 파기(`purge_expired_data`), 외부 요청 삭제(`admin_delete_graduate`)와 같은 `anonymize_graduates`다. 다시 불러도 같은 결과다.

**올린 파일은 바로 지우지 않는다.** `proofs/<uid>/`는 설정값 `retention.file_months`(3~6개월) 동안 보관한 뒤 지운다. 보관하는 동안 DB에는 파일 경로가 없고 로그인도 막혀, service role만 접근할 수 있다.

파기할 때 `erasure_cleanups`에 한 줄이 생기고, 예약 작업 `finish_erasures`가 매일 남은 로그인 계정과 기한이 된 파일을 지운다. 실패하면 이유를 적고 다음 날 다시 한다. 오래 남은 일은 이렇게 본다.

```sql
select * from public.erasure_cleanups where attempts > 2 order by erased_at;
```

## 실제 Supabase에서 할 일

- Authentication > Hooks > Customize Access Token: `public.custom_access_token_hook` 켜기
  (로컬은 `supabase/config.jsonc`의 `auth.hook.custom_access_token`에 등록했다. config.jsonc는 `.prettierignore`에 넣어 CLI 모양 그대로 둔다)
- Authentication > Providers > Email: 최소 비밀번호 길이 10, 메일 인증(Confirm email) 켜기 (로컬 config.jsonc도 같게)
- Authentication > URL Configuration: Site URL과 Redirect URLs에 서비스 주소와 `<주소>/auth/confirm` (로컬은 `http://localhost:3000`)
- Authentication > SMTP Settings: 학교 도메인으로 보내는 메일 서버(SMTP) 연결. Supabase 기본 메일은 프로젝트 팀원에게만, 시간당 2통만 가므로
  연결하지 않으면 졸업생이 가입 확인 코드를 받지 못한다. 연결한 뒤 Rate Limits의 시간당 메일 수도 가입 안내 규모에 맞게 올린다
  (https://supabase.com/docs/guides/auth/auth-smtp). 메일 서비스의 링크 추적은 끈다(확인 링크가 바뀐다).
- Authentication > Email Templates: Invite user에 `supabase/templates/invite.html` 내용. 기본 템플릿의 링크는 이 앱에서 열리지 않는다
  (초대는 PKCE를 지원하지 않아 토큰이 주소의 # 뒤에 오고, 서버가 읽지 못한다). 붙인 뒤 상담사 한 명을 초대해 비밀번호를 정하고 들어오는지 확인한다.
- Authentication > Email Templates: Confirm signup·Reset password에 `supabase/templates/confirmation.html`·`recovery.html` 내용
  (`{{ .Token }}` 코드와 `/auth/confirm?token_hash=...&type=email|recovery&next=...` 링크)
- 버킷 `proofs`의 크기·형식 제한이 실제로 걸렸는지 (20261216003000)
- `delete_my_account`가 `auth.users`의 이메일을 지울 수 있는지 (권한이 없으면 감사 로그 detail.auth_error에 남고, 서버 액션의 soft delete가 지운다)

---

# 실서비스 전 보안 (X1)

설계서 "보안 기능" 표와 "시스템 유지보수 기능" 표의 "실서비스 전" 행, "비기능 요구사항"의 실서비스 목표.
DB는 `supabase/migrations/20261217007000_preprod_security.sql`(+ pg_cron 일정 `20261217007001`), 테스트는 `tests/db/preprod-security.test.ts`.
**데모 때문에 2단계 인증·컬럼 암호화는 기능 스위치로 꺼져 있고, CAPTCHA·Sentry는 키가 없으면 꺼진다.**

| 항목                  | 만든 것                                                                                                              | 켜는 법                                             | 확인 테스트                                                    |
| --------------------- | -------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------- | -------------------------------------------------------------- |
| 2단계 인증 (OTP 앱)   | `/staff/mfa`(등록·확인), 상담사 레이아웃 게이트 `requireStaffMfa`, `staff_mfa_policy()`                              | 기능 스위치 `staff_mfa` + Supabase TOTP 켜기 (아래) | `lib/security/mfa-policy.test.ts`, DB `staff_mfa_policy`       |
| 관리자 메뉴 다시 인증 | `/staff/system`·`/staff/programs`의 `layout.tsx` → 마지막 OTP 확인이 `security.mfa.reauth_minutes`(15분, 임의 값) 안 | 위와 같음                                           | `lib/security/mfa-policy.test.ts`                              |
| 봇 방지 (CAPTCHA)     | Turnstile 위젯 `components/security/turnstile-widget.tsx`, 서버 검증 `lib/security/captcha.ts`, CSP 출처             | 키 두 개 + Supabase CAPTCHA 보호 (아래)             | `lib/security/captcha.test.ts`, `lib/security/headers.test.ts` |
| 컬럼 암호화           | `phone_enc`·`note_enc`, Vault 키, 트리거, `encrypt_backfill`, `scripts/encrypt-backfill.mjs`                         | `docs/encryption.md`                                | DB 컬럼 암호화 묶음                                            |
| 오류 알림             | `instrumentation.ts`(onRequestError) → `lib/ops/error-report.ts` → Sentry 또는 `error_events` + `ops_error_alert`    | `SENTRY_DSN`(선택). 없으면 DB 기록이 기본           | `lib/ops/error-report.test.ts`, DB 오류 알림 묶음              |
| 백업과 복구           | `docs/backup-restore.md`, `docs/ci/backup.yml`(일일 확인), `deploy.yml` 4a와 연결                                    | CI를 켤 때 `backup.yml`을 옮긴다                    | –                                                              |
| 정기 권한 점검        | `staff_access_review()`, `/staff/system/access-review`, `access_review_notify()` + pg_cron 분기 첫날                 | 기능 스위치 `job.access_review`(기본 켜짐)          | DB 권한 점검 묶음                                              |
| 라이브러리 업데이트   | 이미 있음: `.github/dependabot.yml`(주 1회, 보안 업데이트는 바로) + `security.yml` `pnpm audit`                      | –                                                   | –                                                              |
| 부하 1,000명          | `tests/load/preprod-1000.js`, `docs/ci/load.yml` `script` 선택                                                       | staging에서 수동                                    | –                                                              |
| 접근성 KWCAG 2.2      | `docs/accessibility-checklist.md`                                                                                    | 실서비스 전 1회 + 분기 핵심 흐름                    | –                                                              |
| 가용성 감시           | 아래 "가용성 감시"                                                                                                   | 외부 서비스 가입                                    | –                                                              |

## 2단계 인증 켜기

1. Supabase 대시보드 > Authentication > Multi-Factor > **TOTP 켜기**(호스팅 Supabase 기본값은 켜짐).
   로컬은 `supabase/config.jsonc`의 `auth.mfa.totp.enroll_enabled`·`verify_enabled`가 지금 `false`라 로컬에서 시험할 때 `true`로 바꾼다
   (이 PR에서는 E25와 같은 이유 — 커밋 훅 prettier가 파일 전체를 바꿈 — 로 config.jsonc를 고치지 않았다).
2. 상담사·관리자에게 안내: 로그인 뒤 `/staff/mfa`에서 OTP 앱 등록(스위치가 꺼져 있어도 미리 등록할 수 있다).
3. 모두 등록했으면 시스템 메뉴 > 기능 스위치 `staff_mfa` 켜기. 이때부터 aal2가 아닌 세션은 상담사 화면 대신 `/staff/mfa`로 간다.
4. OTP 앱을 잃어버린 직원: 관리자가 Supabase 대시보드 > Authentication > Users > 그 사용자 > MFA factors 삭제 → 다시 등록. 이 조치는 감사 로그에 남지 않으므로 사고 기록에 적는다.

동작

- 상담사 레이아웃(`app/(staff)/layout.tsx`)이 역할 확인 뒤 `requireStaffMfa()`를 부른다. 정책은 `staff_mfa_policy()`(스위치 + `security.mfa`).
  마이그레이션 전 DB(함수 없음, PGRST202)면 꺼진 것으로 본다. 그 밖의 RPC 오류는 화면 오류가 된다(잠그는 쪽).
- 관리자 메뉴는 `amr`의 `totp` 시각을 본다. 15분이 지났으면 `/staff/mfa?next=/staff/system&reason=reauth`에서 코드를 다시 넣는다.
  다시 확인하면 Supabase가 새 토큰(amr 시각 갱신)을 쿠키로 준다.
- `/staff/mfa`는 상담사 레이아웃 밖(`app/(staff-mfa)`)에 있어 게이트와 고리가 생기지 않는다. 확인 뒤 돌아갈 곳은 `/staff` 아래 경로만 받는다.
- 처음 등록을 확인하면 감사 로그 `mfa_enrolled`. 코드 확인은 계정당 속도 제한 `account`(5회/10분)를 함께 쓴다.

다음 단계 (아직 안 함): DB도 aal을 보게 하기. 상담사·관리자 RLS·RPC에 `(auth.jwt() ->> 'aal') = 'aal2'` 조건을 더하면 화면을 거치지 않는
PostgREST 직접 호출도 막힌다. 모든 정책을 고쳐야 해서 별도 작업으로 둔다.

## CAPTCHA 연결 (로그인·가입 화면 작업자용)

Supabase Auth가 지원하는 hCaptcha·Turnstile 중 **Cloudflare Turnstile**을 골랐다(무료, 퍼즐이 거의 없어 접근성 부담이 적음, 개인정보 수집이 적음).

준비

1. Cloudflare > Turnstile > 사이트 추가(도메인: 운영·staging·미리보기 주소), 위젯 모드 Managed.
2. Vercel 환경변수: `NEXT_PUBLIC_TURNSTILE_SITE_KEY`(사이트 키), `TURNSTILE_SECRET_KEY`(비밀 키, 서버 전용).
   사이트 키가 있어야 CSP에 `https://challenges.cloudflare.com`이 열린다(`next.config.ts` → `lib/security/headers.ts`). 빌드 때 정해지므로 키를 넣고 다시 배포한다.
3. Supabase 대시보드 > Authentication > Attack Protection > **Enable Captcha protection**, 제공자 Turnstile, 비밀 키 입력.
   이걸 켜면 `signInWithPassword`·`signUp`·`resetPasswordForEmail`·`signInWithOtp`에 토큰이 없을 때 Supabase가 거절한다.
   **화면 연결(아래)을 먼저 배포하고 나서 켠다.**

토큰은 한 번만 쓸 수 있다. 한 폼 제출에서 Supabase Auth로 넘기거나 우리 서버에서 검증하거나 **둘 중 하나만** 한다.

로그인 폼 (`app/login/login-form.tsx`, `actions.ts`)

```tsx
// login-form.tsx: <form> 안, 제출 버튼 위. 실패해 다시 보낼 때 새 토큰을 받도록 resetKey에 상태를 넘긴다
import { TurnstileWidget } from "@/components/security/turnstile-widget";
<TurnstileWidget action="login" resetKey={state} />;
```

```ts
// actions.ts loginAction: Supabase가 검증한다 (우리 서버에서 verifyCaptcha 하지 않는다)
import { supabaseCaptchaOptions } from "@/lib/security/captcha";
const r = await signInWithPasswordGuarded(
  email,
  password,
  supabase,
  supabaseCaptchaOptions(form),
);
// r.code === "auth_error" && r.authCode === "captcha_failed" → CAPTCHA_COPY.errors.captcha_failed (lib/security/preprod-copy.ts)
// CAPTCHA 실패는 로그인 실패 횟수로 세지 않는다
```

비밀번호 찾기(`forgotPasswordAction`)도 같다: `resetPasswordForEmail(email, { redirectTo, captchaToken })`.

가입 2단계 본인 확인 (`app/(graduate)/(flow)/signup/actions.ts`): Supabase Auth를 거치지 않으므로 우리 서버가 검증한다.

```ts
import { headers } from "next/headers";
import { verifyCaptcha, remoteIpFrom } from "@/lib/security/captcha";
const c = await verifyCaptcha(form, {
  remoteIp: remoteIpFrom(await headers()),
  expectedAction: "identity",
});
if (!c.ok) return { ok: false, code: c.code }; // captcha_required | captcha_failed | captcha_unavailable
const r = await registerGraduateGuarded({ studentNo, name, birth, email });
```

- 키가 없으면 `TurnstileWidget`은 아무것도 그리지 않고 `verifyCaptcha`는 `{ ok: true, skipped: true }`, `supabaseCaptchaOptions`는 `{}`.
- Cloudflare에 닿지 못하면 기본은 막는다(`captcha_unavailable`). 신청 오픈처럼 로그인이 몰리는 때 Cloudflare 장애가 걱정되면 `failOpen: true`(잠금·속도 제한은 그대로).
- 위젯이 보이지 않는 사용자(스크린리더 등)는 Turnstile이 대부분 자동 통과시킨다. 실패하면 "상담사 확인 요청" 안내로 돌린다(접근성 체크리스트 29).

## 오류 알림

- 잡지 않은 서버 오류는 `instrumentation.ts`의 `onRequestError`가 모은다(Node.js 런타임, redirect·notFound는 제외).
  잡은 오류를 따로 보고하려면 `import { reportError } from "@/lib/ops/report-server-error"`.
- 메시지·경로에서 이메일·전화번호·uuid·긴 숫자를 지운 뒤 보낸다. 요청 본문·쿠키·머리는 보내지 않는다.
- **`SENTRY_DSN`이 있으면 Sentry**로 보낸다(envelope API를 fetch로, SDK 없음). Sentry 프로젝트 > Alerts에서
  "같은 이슈(fingerprint)가 10분에 5번 넘게 → 운영 담당 메일" 규칙을 만든다. 오류 묶음은 우리가 보낸 fingerprint로 맞춘다.
- **없으면 DB**: `record_error_event`가 `error_events`에 넣고, 같은 fingerprint가 `ops.error_alert.window_minutes`(10분) 안에
  `more_than`(5)번을 넘은 순간 `ops_error_alert` 알림을 예약한다(창마다 한 번). 받는 사람은 `recipient_user_ids`(비면 관리자 전원),
  메일은 `send_due_notifications`(10분마다)가 보낸다. 기록은 `retention_days`(30일, 임의 값) 뒤 지운다.
- Sentry 전송이 실패하면 DB로 기록한다. DB 기록도 실패하면 콘솔(Vercel 로그)에만 남는다.
- `@sentry/nextjs`를 넣지 않은 이유: 직접 의존성 14개(rollup, OpenTelemetry, 번들러 플러그인 포함)를 끌고 오고 next.config를 감싸야 한다.
  지금 필요한 것은 서버 오류 수집과 빈도 알림뿐이라 수신 API 한 번 호출로 충분하다. 브라우저 오류·성능 추적이 필요해지면 그때 넣는다.

## 정기 권한 점검

- 분기 첫날 한국 09:00(1·4·7·10월 1일, 임의 값)에 pg_cron이 `access_review_notify()`를 부른다 → 관리자 전원에게 `access_review_due`(분기당 한 번).
- 관리자는 `/staff/system/access-review`에서 목록을 본다(열 때 감사 로그 `access_review_viewed`).
  - 비활성화했는데 담당 졸업생·운영 프로그램·학과 기본 상담사·열린 할 일·다가올 상담이 남은 계정 → 담당을 옮긴다(`reassign_graduates`)
  - `security.access_review.inactive_days`(90일, 임의 값) 넘게 로그인하지 않은 활성 상담사·관리자 → 그만뒀으면 `deactivate_user`
- 예약 작업 표(`job_kind`, `lib/jobs/registry.ts`)에는 넣지 않았다: 다른 작업이 `job_kind`를 다시 만드는 중이라 겹치지 않게
  `access_review_notify`가 `job_runs`에 직접 기록한다. 시스템 메뉴의 "다시 실행"에 넣으려면 `job_kind`·`run_job`·`JOBS`에 `access_review`(sql)를 더한다.

## 가용성 감시 (월 99.5% 이상, 오픈 시간대 집중 감시)

외부 uptime 서비스를 하나 쓴다(예: Better Stack Uptime, UptimeRobot — 무료 요금제로 시작, 1분 간격은 유료). 앱 안에 만들지 않는다
(앱이 죽으면 감시도 죽으므로).

| 감시 대상     | 주소                                       | 간격             | 기대                                     |
| ------------- | ------------------------------------------ | ---------------- | ---------------------------------------- |
| 첫 화면       | `https://<운영 주소>/`                     | 1분 (무료면 5분) | 200, 응답에 "잇다" 포함                  |
| 로그인 화면   | `https://<운영 주소>/login`                | 5분              | 200                                      |
| Supabase REST | `https://<ref>.supabase.co/rest/v1/`       | 5분              | 401 또는 200 (키 없이 부르면 401이 정상) |
| Supabase Auth | `https://<ref>.supabase.co/auth/v1/health` | 5분              | 200                                      |

- 알림: 2회 연속 실패(임의 값)면 운영 담당 메일 + 문자/메신저. 담당자와 연락처는 연간 운영 캘린더에 적는다(장애 대응 절차).
- **신청 오픈 시간대 집중 감시**: 오픈 30분 전~오픈 후 1시간은 첫 화면 간격을 30초(유료) 또는 1분으로 올리고, 담당자가 Supabase 대시보드
  (Database > Reports)와 Vercel(Observability)을 함께 띄워 둔다. 오픈 일정은 연간 운영 캘린더에서 가져온다.
- 상태 페이지(선택): 같은 서비스의 공개 상태 페이지를 만들어 장애 공지에 링크한다.
- 월 가용성은 감시 서비스의 월간 보고를 월간 보고(관리자)에 붙인다. 99.5%는 한 달 약 3시간 36분 중단까지다.
- 계획된 점검은 점검 모드(확장 X14)를 켜고 감시를 일시 중지해 가용성 계산에서 뺀다.
