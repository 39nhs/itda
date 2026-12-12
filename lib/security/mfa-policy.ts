/**
 * 상담사·관리자 2단계 인증 판단 (설계서 "보안 기능 > 2단계 인증": OTP 앱, 관리자 메뉴에 들어갈 때 다시 인증).
 *
 * 순수 함수만 둔다. 세션을 읽는 쪽은 lib/security/mfa.ts(서버 전용), 화면은 app/(staff-mfa)/staff/mfa.
 *
 * - 정책(DB staff_mfa_policy): 기능 스위치 staff_mfa가 켜져 있어야 요구한다(기본 꺼짐 — 데모).
 * - 세션 수준(Supabase Auth AAL): aal1 = 비밀번호만, aal2 = OTP까지 확인. nextLevel이 aal2면 등록한 OTP가 있다.
 * - 최근 인증 시각: 액세스 토큰의 amr 중 method = "totp"의 timestamp(초). 관리자 메뉴는 이것이 reauth_minutes 안이어야 한다.
 */

export type MfaPolicy = {
  /** 이 사용자에게 2단계 인증을 요구하는가 (기능 스위치 staff_mfa, 상담사·관리자만) */
  required: boolean;
  /** 관리자 메뉴 진입 때 마지막 OTP 확인이 이 시간(분)보다 오래됐으면 다시 확인 (settings security.mfa) */
  reauthMinutes: number;
};

export const MFA_POLICY_OFF: MfaPolicy = { required: false, reauthMinutes: 15 };

export type AmrEntry = { method: string; timestamp: number } | string;

export type AalState = {
  currentLevel: string | null;
  nextLevel: string | null;
  currentAuthenticationMethods: AmrEntry[];
};

export type MfaDecision =
  | { kind: "ok" }
  /** 등록한 OTP가 없다 → 등록 화면 */
  | { kind: "enroll" }
  /** OTP가 있는데 이 세션에서 확인하지 않았다 → 코드 입력 */
  | { kind: "verify" }
  /** 확인은 했지만 관리자 메뉴에 들어가기엔 오래됐다 → 다시 코드 입력 */
  | { kind: "reauth" };

/** RPC staff_mfa_policy 결과 → MfaPolicy. 모양이 다르면 꺼진 것으로 본다. */
export function parseMfaPolicy(data: unknown): MfaPolicy {
  if (!data || typeof data !== "object") return MFA_POLICY_OFF;
  const d = data as Record<string, unknown>;
  const minutes = Number(d.reauth_minutes);
  return {
    required: d.required === true,
    reauthMinutes:
      Number.isFinite(minutes) && minutes >= 1
        ? Math.floor(minutes)
        : MFA_POLICY_OFF.reauthMinutes,
  };
}

/** amr에서 마지막 OTP(totp) 확인 시각. 문자열 형식(RFC 8176)이면 시각을 알 수 없어 null. */
export function lastTotpAt(methods: readonly AmrEntry[]): Date | null {
  let latest: number | null = null;
  for (const m of methods) {
    if (typeof m === "string") continue;
    if (m.method !== "totp" || !Number.isFinite(m.timestamp)) continue;
    if (latest === null || m.timestamp > latest) latest = m.timestamp;
  }
  return latest === null ? null : new Date(latest * 1000);
}

/**
 * 이 요청을 그대로 보여 줄지, MFA 화면으로 보낼지.
 * @param recent 관리자 메뉴처럼 최근 인증이 필요한 화면이면 true
 */
export function decideStaffMfa(
  policy: MfaPolicy,
  aal: AalState,
  opts: { recent?: boolean; now?: Date } = {},
): MfaDecision {
  if (!policy.required) return { kind: "ok" };
  if (aal.currentLevel !== "aal2") {
    return aal.nextLevel === "aal2" ? { kind: "verify" } : { kind: "enroll" };
  }
  if (opts.recent) {
    const at = lastTotpAt(aal.currentAuthenticationMethods);
    const now = (opts.now ?? new Date()).getTime();
    if (!at || now - at.getTime() > policy.reauthMinutes * 60_000) {
      return { kind: "reauth" };
    }
  }
  return { kind: "ok" };
}

export const MFA_PATH = "/staff/mfa";

/** MFA 화면 주소. next는 확인 뒤 돌아갈 상담사 화면 경로 */
export function mfaPath(next: string, reason?: "reauth"): string {
  const q = new URLSearchParams({ next });
  if (reason) q.set("reason", reason);
  return `${MFA_PATH}?${q.toString()}`;
}

/** 확인 뒤 돌아갈 곳: 같은 사이트의 /staff 아래 경로만, MFA 화면 자신은 빼고. 아니면 대시보드. */
export function mfaNextPath(next: unknown): string {
  if (typeof next !== "string") return "/staff/dashboard";
  const s = next.trim();
  if (
    !/^\/staff(\/|$|\?)/.test(s) ||
    s.startsWith("//") ||
    /[\u0000-\u001f\u007f\\]/.test(s) ||
    s.length > 512
  ) {
    return "/staff/dashboard";
  }
  const path = s.split(/[?#]/, 1)[0];
  if (path === MFA_PATH || path.startsWith(`${MFA_PATH}/`))
    return "/staff/dashboard";
  return s;
}

/** OTP 앱 6자리 코드. 공백·하이픈은 지운다. 형식이 틀리면 null */
export function normalizeTotpCode(value: unknown): string | null {
  if (typeof value !== "string") return null;
  const code = value.replace(/[\s-]/g, "");
  return /^\d{6}$/.test(code) ? code : null;
}
