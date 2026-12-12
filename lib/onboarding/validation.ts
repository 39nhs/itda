/**
 * 가입·로그인 입력 검사 (서버 액션과 화면이 같은 규칙을 쓴다).
 *
 * - 칸 규칙은 lib/security/validation.ts의 스키마를 그대로 쓴다 (이메일·비밀번호 10~72자·학번·이름).
 *   여기서는 화면에만 필요한 것(비밀번호 확인, 생년월일 6자리 날짜 검사, 메일 인증 코드)만 더한다.
 * - 스키마 오류는 security 쪽 오류 코드(invalid_email, password_too_short 등)다. `fieldErrorsOf`·`fieldErrorKey`가
 *   칸 이름과 코드를 보고 화면 문구 키로 바꾼다.
 * - 생년월일은 6자리(YYMMDD). register_graduate가 6자리 또는 8자리를 받는다.
 */
import { z } from "zod";
import type { MessageKey } from "@/lib/i18n";
import {
  PASSWORD_MAX,
  PASSWORD_MIN,
  emailSchema as securityEmailSchema,
  loginInputSchema,
  nameSchema as securityNameSchema,
  passwordSchema as securityPasswordSchema,
  studentNoSchema as securityStudentNoSchema,
} from "@/lib/security/validation";

export const PASSWORD_MIN_LENGTH = PASSWORD_MIN;
export const PASSWORD_MAX_LENGTH = PASSWORD_MAX;

export const emailSchema = securityEmailSchema;
export const passwordSchema = z
  .string()
  .min(1, "required")
  .pipe(securityPasswordSchema);
export const studentNoSchema = securityStudentNoSchema;
export const nameSchema = securityNameSchema;

/** YYMMDD가 실제로 있는 날짜인지 (1900년대·2000년대 중 하나라도 있으면 통과: 2월 29일) */
export function isValidBirth6(v: string): boolean {
  if (!/^\d{6}$/.test(v)) return false;
  const yy = Number(v.slice(0, 2));
  const mm = Number(v.slice(2, 4));
  const dd = Number(v.slice(4, 6));
  if (mm < 1 || mm > 12 || dd < 1) return false;
  return [1900 + yy, 2000 + yy].some((y) => {
    const d = new Date(Date.UTC(y, mm - 1, dd));
    return d.getUTCMonth() === mm - 1 && d.getUTCDate() === dd;
  });
}

/** 가입 화면의 생년월일: 6자리만 받는다(하이픈 등은 지움). 서버의 security birthSchema도 이 값을 통과시킨다 */
export const birthSchema = z
  .string()
  .trim()
  .transform((v) => v.replace(/[^0-9]/g, ""))
  .refine(isValidBirth6, "invalid_birth");

/** 메일 인증 코드: 숫자 6~10자리 (Supabase otp_length 기본 6) */
export const otpSchema = z
  .string()
  .trim()
  .transform((v) => v.replace(/\s/g, ""))
  .refine((v) => /^\d{6,10}$/.test(v), "invalid_code");

export const identitySchema = z.object({
  studentNo: studentNoSchema,
  name: nameSchema,
  birth: birthSchema,
});
export type IdentityInput = z.infer<typeof identitySchema>;

export const newAccountSchema = identitySchema
  .extend({
    email: emailSchema,
    password: passwordSchema,
    passwordConfirm: z.string(),
  })
  .refine((v) => v.password === v.passwordConfirm, {
    path: ["passwordConfirm"],
    message: "password_mismatch",
  });

/** 로그인 입력: lib/security/validation.ts loginInputSchema (길이는 가입·변경 때만 본다) */
export const loginSchema = loginInputSchema;

export const newPasswordSchema = z
  .object({ password: passwordSchema, passwordConfirm: z.string() })
  .refine((v) => v.password === v.passwordConfirm, {
    path: ["passwordConfirm"],
    message: "password_mismatch",
  });

export type FieldErrors = Partial<Record<string, MessageKey>>;

const V = "graduate.onboarding.validation";
const key = (name: string) => `${V}.${name}` as MessageKey;

/**
 * 칸 이름 + 검사 오류 코드(lib/security/validation.ts) → 화면 문구 키.
 * 서버 액션이 lib/security 함수(signInWithPasswordGuarded 등)의 `fields`를 받을 때도 쓴다.
 */
export function fieldErrorKey(field: string, code: string): MessageKey {
  switch (field) {
    case "email":
      return key("emailInvalid");
    case "password":
      if (code === "password_too_short") return key("passwordTooShort");
      if (code === "password_too_long") return key("passwordTooLong");
      return key("passwordRequired");
    case "passwordConfirm":
      return key("passwordMismatch");
    case "studentNo":
      return key("studentNoInvalid");
    case "name":
      return code === "too_long" || code === "html_not_allowed"
        ? key("nameInvalid")
        : key("nameRequired");
    case "birth":
      return key("birthInvalid");
    case "code":
      return key("codeInvalid");
    default:
      return "graduate.onboarding.errors.invalidInput";
  }
}

/** {칸: 오류 코드} → {칸: 문구 키} */
export function fieldKeysOf(fields: Record<string, string>): FieldErrors {
  const out: FieldErrors = {};
  for (const [field, code] of Object.entries(fields))
    out[field] = fieldErrorKey(field, code);
  return out;
}

/** zod 오류 → 칸별 첫 오류 문구 키 */
export function fieldErrorsOf(error: z.ZodError): FieldErrors {
  const out: FieldErrors = {};
  for (const issue of error.issues) {
    const field = String(issue.path[0] ?? "_");
    if (field in out) continue;
    const code = issue.code === "invalid_type" ? "required" : issue.message;
    out[field] = fieldErrorKey(field, code);
  }
  return out;
}

/** FormData에서 문자열 값만 꺼낸다 (파일·없는 값은 빈 문자열). 비밀번호 때문에 앞뒤 공백을 지우지 않는다 */
export function formString(form: FormData, name: string): string {
  const v = form.get(name);
  return typeof v === "string" ? v : "";
}
