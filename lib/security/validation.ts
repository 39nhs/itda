import { z } from "zod";

/**
 * 서버 입력 검증 도우미 (설계서 "보안 기능 > 입력 검증": 모든 입력을 서버에서 형식 검사, 메모에 HTML 불가).
 *
 * - 서버 액션은 받은 값을 RPC에 넘기기 전에 여기 스키마로 한 번 거른다. DB 함수도 같은 규칙을 다시 확인한다.
 * - 오류 메시지는 화면 문구가 아니라 코드다(`invalid_student_no` 등). 화면이 messages 키로 바꿔 보여 준다.
 * - 화면 출력 이스케이프는 React 기본 동작에 맡기고, `dangerouslySetInnerHTML`은 ESLint(react/no-danger)로 막는다.
 * - 브라우저에서도 같은 스키마로 미리 검사할 수 있다(서버 전용 코드 없음).
 */

/** DB의 staff_text_has_html()과 같은 규칙: 태그처럼 보이는 `<a`, `</`, `<!` 가 있으면 HTML로 본다. */
const HTML_TAG = /<\s*\/?\s*[A-Za-z!]/;

export function hasHtml(value: string): boolean {
  return HTML_TAG.test(value);
}

/** 학번: 영문·숫자 4~20자. 앞뒤 공백은 지우고 영문은 대문자로 맞춘다 (숫자 학번은 그대로). */
export const studentNoSchema = z
  .string()
  .trim()
  .regex(/^[A-Za-z0-9]{4,20}$/, "invalid_student_no")
  .transform((s) => s.toUpperCase());

/** 이메일: 소문자로 맞추고 254자까지. */
export const emailSchema = z
  .string()
  .trim()
  .max(254, "invalid_email")
  .pipe(z.email("invalid_email"))
  .transform((s) => s.toLowerCase());

/**
 * 전화번호: 휴대전화(010 등)와 지역번호 유선전화. 숫자만 남겨 검사하고 010-1234-5678 모양으로 돌려준다.
 * 국제번호(+82 10 ...)는 0으로 바꾼다.
 */
export const phoneSchema = z
  .string()
  .trim()
  .transform((s) => {
    let d = s.replace(/[\s().-]/g, "");
    if (d.startsWith("+82")) d = "0" + d.slice(3).replace(/^0/, "");
    return d;
  })
  .refine((d) => /^0\d{8,10}$/.test(d), "invalid_phone")
  .transform(formatPhone);

/** 숫자만 있는 전화번호를 하이픈 모양으로 (02는 2자리 지역번호). */
export function formatPhone(digits: string): string {
  if (digits.startsWith("02")) {
    const rest = digits.slice(2);
    const mid = rest.length - 4;
    return `02-${rest.slice(0, mid)}-${rest.slice(mid)}`;
  }
  const head = digits.slice(0, 3);
  const rest = digits.slice(3);
  const mid = rest.length - 4;
  return `${head}-${rest.slice(0, mid)}-${rest.slice(mid)}`;
}

/** 생년월일: YYMMDD, YYYYMMDD, YYYY-MM-DD. 숫자만 남겨 돌려준다(register_graduate 입력 형식). */
export const birthSchema = z
  .string()
  .trim()
  .regex(/^(\d{6}|\d{8}|\d{4}-\d{2}-\d{2})$/, "invalid_birth")
  .transform((s) => s.replace(/-/g, ""))
  .refine((d) => {
    const mm = Number(d.slice(d.length - 4, d.length - 2));
    const dd = Number(d.slice(d.length - 2));
    return mm >= 1 && mm <= 12 && dd >= 1 && dd <= 31;
  }, "invalid_birth");

/** 비밀번호: 10자 이상(설계서 "로그인"), 72자까지(bcrypt 한계). */
export const PASSWORD_MIN = 10;
export const PASSWORD_MAX = 72;
export const passwordSchema = z
  .string()
  .min(PASSWORD_MIN, "password_too_short")
  .max(PASSWORD_MAX, "password_too_long");

/**
 * 자유 입력(메모·사유·질문): 앞뒤 공백 제거, 길이 제한, HTML 불가.
 * 길이는 DB 함수와 같게 맞춘다 (상담 메모 5000, 다음 행동 500, 사유·질문 200 등).
 */
export function freeText(max: number, opts: { min?: number } = {}) {
  const min = opts.min ?? 1;
  return z
    .string()
    .trim()
    .min(1, "required")
    .min(min, "too_short")
    .max(max, "too_long")
    .refine((s) => !hasHtml(s), "html_not_allowed");
}

/** 비어 있어도 되는 자유 입력. 빈 문자열은 null로 바꾼다. */
export function optionalFreeText(max: number) {
  return z
    .string()
    .trim()
    .max(max, "too_long")
    .refine((s) => !hasHtml(s), "html_not_allowed")
    .transform((s) => (s === "" ? null : s))
    .nullish()
    .transform((s) => s ?? null);
}

/** 이름: 1~50자, HTML 불가. */
export const nameSchema = freeText(50);

/** 내보내기 사유: 필수, 2~200자 (DB record_export와 같은 규칙, settings security.export_reason). */
export const exportReasonSchema = freeText(200, { min: 2 });

/** uuid (RPC에 넘기는 id) */
export const idSchema = z.uuid("invalid_id");

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** 주소·폼으로 받은 id가 uuid 모양인지 (DB에 보내기 전에 거른다). 화면·서버 공용 */
export function isUuid(v: unknown): v is string {
  return typeof v === "string" && UUID.test(v);
}

/** 로그인 입력. 비밀번호는 형식만 본다(예전 비밀번호가 10자 미만일 수 있어 길이는 가입·변경 때만 본다). */
export const loginInputSchema = z.object({
  email: emailSchema,
  password: z
    .string()
    .min(1, "required")
    .max(PASSWORD_MAX, "password_too_long"),
});

/** 가입 본인 확인 입력 (register_graduate) */
export const identityInputSchema = z.object({
  studentNo: studentNoSchema,
  name: nameSchema,
  birth: birthSchema,
  email: emailSchema,
});

export type FieldErrors = Record<string, string>;

export type Parsed<T> =
  | { ok: true; data: T }
  | { ok: false; code: "invalid_input"; fields: FieldErrors };

/**
 * 스키마로 검사하고 실패하면 {code: "invalid_input", fields: {필드: 오류 코드}}를 돌려준다.
 * 필드 이름은 점으로 잇는다(`profile.phone`). 맨 위 값 자체가 틀리면 키는 "_".
 */
export function parseInput<S extends z.ZodType>(
  schema: S,
  input: unknown,
): Parsed<z.output<S>> {
  const r = schema.safeParse(input);
  if (r.success) return { ok: true, data: r.data };
  const fields: FieldErrors = {};
  for (const issue of r.error.issues) {
    const key = issue.path.length ? issue.path.map(String).join(".") : "_";
    if (key in fields) continue;
    // 값이 없거나 문자열이 아닌 경우는 zod 기본(영문) 메시지 대신 코드로
    fields[key] = issue.code === "invalid_type" ? "required" : issue.message;
  }
  return { ok: false, code: "invalid_input", fields };
}
