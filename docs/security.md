# 보안 기본 (E25)

설계서 "개인정보와 보안 > 보안 기능" 표의 MVP 칸을 어디서 어떻게 만들었는지, 화면에서 어떻게 부르는지 적는다.
DB는 `supabase/migrations/20261216006000_security_basics.sql`, 코드는 `lib/security/`.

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

설정 화면의 서버 액션:

```ts
"use server";
import { redirect } from "next/navigation";
import { deleteMyAccount } from "@/lib/security/delete-account";

export async function deleteAccountAction() {
  const r = await deleteMyAccount();
  if (r.ok) redirect("/");
  return r; // r.code: rate_limited | not_authenticated | forbidden | storage_error | auth_error, r.step
}
```

순서: `delete_my_account` RPC(진행 중 신청·상담 취소, 관심 담기 삭제, 상담사 할 일 종료, 파기, 감사 로그) →
`proofs/<uid>/` 파일 삭제(service role) → auth 사용자 soft delete(service role) → 이 기기 세션 쿠키 삭제.
hard delete는 `public.users → graduates → applications`가 cascade로 지워져 통계가 사라지므로 쓰지 않는다.
파기 본문은 `purge_expired_data`와 같은 `anonymize_graduates`다. 다시 불러도 같은 결과다.

## 실제 Supabase에서 할 일

- Authentication > Hooks > Customize Access Token: `public.custom_access_token_hook` 켜기
  (로컬은 `supabase/config.jsonc`의 `auth.hook.custom_access_token`에 등록했다. config.jsonc는 `.prettierignore`에 넣어 CLI 모양 그대로 둔다)
- Authentication > Providers > Email: 최소 비밀번호 길이 10, 메일 인증(Confirm email) 켜기 (로컬 config.jsonc도 같게)
- Authentication > URL Configuration: Site URL과 Redirect URLs에 서비스 주소와 `<주소>/auth/confirm` (로컬은 `http://localhost:3000`)
- Authentication > Email Templates: Confirm signup·Reset password에 `supabase/templates/confirmation.html`·`recovery.html` 내용
  (`{{ .Token }}` 코드와 `/auth/confirm?token_hash=...&type=email|recovery&next=...` 링크)
- 버킷 `proofs`의 크기·형식 제한이 실제로 걸렸는지 (20261216003000)
- `delete_my_account`가 `auth.users`의 이메일을 지울 수 있는지 (권한이 없으면 감사 로그 detail.auth_error에 남고, 서버 액션의 soft delete가 지운다)
