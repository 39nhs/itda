/**
 * 가입·로그인 입력 검사 (서버 액션과 화면이 같은 규칙을 쓴다).
 *
 * - 비밀번호 10자 이상 (설계서 "보안 기능" 로그인 행). 72자 상한은 bcrypt가 72바이트까지만 보기 때문이다(임의).
 * - 생년월일은 6자리(YYMMDD). register_graduate가 6자리 또는 8자리를 받는다.
 * - 오류는 문구 키로 돌려준다.
 */
import { z } from "zod";
import type { MessageKey } from "@/lib/i18n";

export const PASSWORD_MIN_LENGTH = 10;
export const PASSWORD_MAX_LENGTH = 72;

const k = (key: MessageKey) => key;

export const emailSchema = z
  .string()
  .trim()
  .toLowerCase()
  .max(254, k("graduate.onboarding.validation.emailInvalid"))
  .pipe(z.email(k("graduate.onboarding.validation.emailInvalid")));

export const passwordSchema = z
  .string()
  .min(1, k("graduate.onboarding.validation.passwordRequired"))
  .min(
    PASSWORD_MIN_LENGTH,
    k("graduate.onboarding.validation.passwordTooShort"),
  )
  .max(
    PASSWORD_MAX_LENGTH,
    k("graduate.onboarding.validation.passwordTooLong"),
  );

export const studentNoSchema = z
  .string()
  .trim()
  .regex(
    /^[0-9A-Za-z]{4,20}$/,
    k("graduate.onboarding.validation.studentNoInvalid"),
  );

export const nameSchema = z
  .string()
  .trim()
  .min(1, k("graduate.onboarding.validation.nameRequired"))
  .max(50, k("graduate.onboarding.validation.nameRequired"));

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

export const birthSchema = z
  .string()
  .trim()
  .transform((v) => v.replace(/[^0-9]/g, ""))
  .refine(isValidBirth6, k("graduate.onboarding.validation.birthInvalid"));

/** 메일 인증 코드: 숫자 6~10자리 (Supabase otp_length 기본 6) */
export const otpSchema = z
  .string()
  .trim()
  .transform((v) => v.replace(/\s/g, ""))
  .refine(
    (v) => /^\d{6,10}$/.test(v),
    k("graduate.onboarding.validation.codeInvalid"),
  );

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
    message: k("graduate.onboarding.validation.passwordMismatch"),
  });

export const loginSchema = z.object({
  email: emailSchema,
  password: passwordSchema,
});

export const newPasswordSchema = z
  .object({ password: passwordSchema, passwordConfirm: z.string() })
  .refine((v) => v.password === v.passwordConfirm, {
    path: ["passwordConfirm"],
    message: k("graduate.onboarding.validation.passwordMismatch"),
  });

export type FieldErrors = Partial<Record<string, MessageKey>>;

/** zod 오류 → 칸별 첫 오류 문구 키 */
export function fieldErrorsOf(error: z.ZodError): FieldErrors {
  const out: FieldErrors = {};
  for (const issue of error.issues) {
    const field = String(issue.path[0] ?? "_");
    if (!(field in out)) out[field] = issue.message as MessageKey;
  }
  return out;
}

/** FormData에서 문자열 값만 꺼낸다 (파일·없는 값은 빈 문자열) */
export function formString(form: FormData, name: string): string {
  const v = form.get(name);
  return typeof v === "string" ? v : "";
}
