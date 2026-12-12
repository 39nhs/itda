/**
 * 가입 화면(/signup)의 단계 판단.
 *
 * 설계서 "온보딩" 표: 2단계 본인 확인(학번 + 생년월일 → 명단 대조, 이메일 인증 코드), 3단계 동의, 4단계 연락 선호,
 * 5단계 첫 체크인. 화면은 본인 확인과 이메일 인증을 두 칸으로 나눠 4칸으로 보여 준다.
 *
 * - register_graduate는 로그인한 사용자만 부를 수 있어, 계정 만들기(이메일·비밀번호) → 이메일 인증 → 명단 대조
 *   순서로 처리한다. 로그인은 됐는데 졸업생 정보가 없으면(중간에 나간 경우) 본인 확인 칸만 다시 보여 준다.
 * - 4단계를 마쳤는지는 graduates.contact_prefs에 quiet_hours 키가 있는지로 본다(연락 선호 저장 때 늘 넣는다. 임의).
 */
import type { Role } from "@/lib/auth";

export type SignupStep = "identity" | "email_code" | "consent" | "contact";

export const SIGNUP_STEPS: readonly SignupStep[] = [
  "identity",
  "email_code",
  "consent",
  "contact",
];

/** 분석 이벤트 onboarding_step_* 의 단계 번호 (설계서 온보딩 표 번호) */
export const DESIGN_STEP_NUMBER: Record<SignupStep, number> = {
  identity: 2,
  email_code: 2,
  consent: 3,
  contact: 4,
};
/** 첫 체크인은 온보딩 5단계 */
export const FIRST_CHECKIN_DESIGN_STEP = 5;

export type GraduateOnboardingRow = {
  consent_at: string | null;
  contact_prefs: Record<string, unknown> | null;
  approval_status?: string | null;
};

export type OnboardingSnapshot = {
  signedIn: boolean;
  role: Role | null;
  graduate: GraduateOnboardingRow | null;
  hasCheckin: boolean;
};

export type SignupRoute =
  { kind: "step"; step: SignupStep } | { kind: "redirect"; to: string };

export function contactPrefsDone(
  prefs: Record<string, unknown> | null | undefined,
): boolean {
  return (
    prefs != null && Object.prototype.hasOwnProperty.call(prefs, "quiet_hours")
  );
}

/** 지금 보여 줄 가입 단계, 또는 이미 끝났으면 갈 곳 */
export function resolveSignupRoute(s: OnboardingSnapshot): SignupRoute {
  if (!s.signedIn) return { kind: "step", step: "identity" };
  if (s.role !== null && s.role !== "graduate")
    return { kind: "redirect", to: "/staff/dashboard" };
  if (!s.graduate) return { kind: "step", step: "identity" };
  if (!s.graduate.consent_at) return { kind: "step", step: "consent" };
  if (s.hasCheckin) return { kind: "redirect", to: "/home" };
  if (!contactPrefsDone(s.graduate.contact_prefs))
    return { kind: "step", step: "contact" };
  return { kind: "redirect", to: "/checkin" };
}

/** 졸업생이 가입(본인 확인·동의)을 마치지 않았으면 /signup 으로 보낼 필요가 있다 */
export function needsSignup(s: OnboardingSnapshot): boolean {
  if (!s.signedIn || s.role !== "graduate") return false;
  return !s.graduate || !s.graduate.consent_at;
}

/** 진행 막대용 (1부터) */
export function signupProgress(step: SignupStep): {
  current: number;
  total: number;
} {
  return {
    current: SIGNUP_STEPS.indexOf(step) + 1,
    total: SIGNUP_STEPS.length,
  };
}

// ───────────── 연락 선호 (4단계) ─────────────

export const QUIET_HOUR_OPTIONS = Array.from(
  { length: 24 },
  (_, h) => `${String(h).padStart(2, "0")}:00`,
);

/** 기본 연락 금지 시간: 알림 정책의 야간 발송 금지(22~08시)와 같게 (임의) */
export const DEFAULT_QUIET_HOURS = { start: "22:00", end: "08:00" } as const;

export type QuietHours = { start: string; end: string } | null;

export type ContactPrefsInput = {
  channel: string;
  frequency: string;
  quietHours: QuietHours;
};

export function isQuietHour(v: string): boolean {
  return QUIET_HOUR_OPTIONS.includes(v);
}

/**
 * 기존 contact_prefs에 4단계 답을 합친다 (체크인 0번이 넣는 available_time 같은 다른 키는 그대로 둔다).
 * quiet_hours는 끄면 null로 넣어 "4단계를 마쳤다"는 표시를 남긴다.
 */
export function mergeContactPrefs(
  existing: Record<string, unknown> | null | undefined,
  input: ContactPrefsInput,
): Record<string, unknown> {
  return {
    ...(existing ?? {}),
    channel: input.channel,
    frequency: input.frequency,
    quiet_hours: input.quietHours
      ? {
          start: input.quietHours.start,
          end: input.quietHours.end,
          tz: "Asia/Seoul",
        }
      : null,
  };
}
