import "server-only";

/**
 * 가입·로그인 봇 방지 CAPTCHA (설계서 "보안 기능 > 봇 방지"). Cloudflare Turnstile을 쓴다.
 * Supabase Auth의 CAPTCHA 보호가 지원하는 두 서비스(hCaptcha, Turnstile) 중 하나이고, 사용자에게 퍼즐을 거의 내지 않는다.
 *
 * 키가 없으면 꺼진다 (데모·로컬):
 *   - NEXT_PUBLIC_TURNSTILE_SITE_KEY  위젯(components/security/turnstile-widget.tsx)을 그린다. 없으면 위젯도 검사도 없다
 *   - TURNSTILE_SECRET_KEY            이 파일의 서버 검증. 없으면 verifyCaptcha가 { ok: true, skipped: true }
 *
 * 토큰은 한 번만 검증할 수 있다. 그래서 두 길 중 하나만 쓴다 (docs/security.md "CAPTCHA 연결"):
 *   1. Supabase Auth 호출(signInWithPassword, signUp, resetPasswordForEmail) — Supabase 대시보드에서 CAPTCHA 보호를 켜고
 *      토큰을 `options.captchaToken`으로 넘긴다(`supabaseCaptchaOptions`). Supabase가 검증하므로 여기서 검증하지 않는다.
 *   2. 그 밖의 서버 액션(가입 2단계 본인 확인 등) — `verifyCaptcha(form)`으로 여기서 검증한다.
 */

/** Turnstile 위젯이 폼에 넣는 숨은 칸 이름 */
export const CAPTCHA_FIELD = "cf-turnstile-response";

const SITEVERIFY_URL =
  "https://challenges.cloudflare.com/turnstile/v0/siteverify";

export type CaptchaErrorCode =
  "captcha_required" | "captcha_failed" | "captcha_unavailable";

export type CaptchaResult =
  | { ok: true; skipped?: true }
  | { ok: false; code: CaptchaErrorCode; errorCodes?: string[] };

export type CaptchaDeps = {
  /** 기본 process.env.TURNSTILE_SECRET_KEY */
  secret?: string | null;
  fetch?: typeof fetch;
  /** 기본 5초 */
  timeoutMs?: number;
  /** Cloudflare에 닿지 못할 때 통과시킬지 (기본 false: 막는다) */
  failOpen?: boolean;
};

/** 위젯을 그리는가 (사이트 키가 있는가). 서버 컴포넌트에서 쓴다. */
export function isCaptchaEnabled(): boolean {
  return !!process.env.NEXT_PUBLIC_TURNSTILE_SITE_KEY;
}

/** 폼에서 토큰 꺼내기 */
export function captchaTokenFrom(form: FormData): string | null {
  const v = form.get(CAPTCHA_FIELD);
  return typeof v === "string" && v.trim() !== "" ? v.trim() : null;
}

/** Supabase Auth 호출의 options에 섞는다: `signInWithPassword({ email, password, options: supabaseCaptchaOptions(form) })` */
export function supabaseCaptchaOptions(form: FormData): {
  captchaToken?: string;
} {
  if (!isCaptchaEnabled()) return {};
  const token = captchaTokenFrom(form);
  return token ? { captchaToken: token } : {};
}

/** 요청 머리의 x-forwarded-for 첫 주소 (Turnstile remoteip, 선택) */
export function remoteIpFrom(headers: Headers): string | null {
  const xff = headers.get("x-forwarded-for");
  const ip = xff?.split(",")[0]?.trim() || headers.get("x-real-ip")?.trim();
  return ip || null;
}

/**
 * 토큰을 Cloudflare siteverify로 검증한다 (Supabase Auth를 거치지 않는 서버 액션용).
 * @param expectedAction 위젯의 action과 같아야 통과 (예: "identity")
 */
export async function verifyCaptchaToken(
  token: string | null,
  opts: { remoteIp?: string | null; expectedAction?: string } = {},
  deps: CaptchaDeps = {},
): Promise<CaptchaResult> {
  const secret =
    deps.secret === undefined ? process.env.TURNSTILE_SECRET_KEY : deps.secret;
  if (!secret) return { ok: true, skipped: true };
  if (!token || token.length > 2048) {
    return { ok: false, code: "captcha_required" };
  }

  const body = new URLSearchParams({ secret, response: token });
  if (opts.remoteIp) body.set("remoteip", opts.remoteIp);

  const doFetch = deps.fetch ?? fetch;
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), deps.timeoutMs ?? 5000);
  try {
    const res = await doFetch(SITEVERIFY_URL, {
      method: "POST",
      body,
      signal: controller.signal,
    });
    if (!res.ok) throw new Error(`siteverify ${res.status}`);
    const data = (await res.json()) as {
      success?: boolean;
      action?: string;
      "error-codes"?: string[];
    };
    if (!data.success) {
      return {
        ok: false,
        code: "captcha_failed",
        errorCodes: data["error-codes"] ?? [],
      };
    }
    if (opts.expectedAction && data.action !== opts.expectedAction) {
      return {
        ok: false,
        code: "captcha_failed",
        errorCodes: ["action-mismatch"],
      };
    }
    return { ok: true };
  } catch {
    return deps.failOpen
      ? { ok: true, skipped: true }
      : { ok: false, code: "captcha_unavailable" };
  } finally {
    clearTimeout(timer);
  }
}

/** 서버 액션용: 폼의 토큰을 검증한다. `verifyCaptcha(form, { remoteIp: remoteIpFrom(await headers()) })` */
export function verifyCaptcha(
  form: FormData,
  opts: { remoteIp?: string | null; expectedAction?: string } = {},
  deps: CaptchaDeps = {},
): Promise<CaptchaResult> {
  return verifyCaptchaToken(captchaTokenFrom(form), opts, deps);
}
