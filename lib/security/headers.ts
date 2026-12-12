/**
 * 보안 헤더 (설계서 "보안 기능 > 보안 헤더": CSP, HSTS, 다른 사이트 안에 화면이 들어가지 못하게 막는 헤더).
 * next.config.ts의 headers()가 모든 경로에 붙인다. 단위 테스트: lib/security/headers.test.ts.
 *
 * CSP는 nonce 없이 쓴다. cacheComponents·partialPrefetching(정적 셸)과 nonce는 함께 쓸 수 없어서
 * (node_modules/next/dist/docs/app/guides/content-security-policy.md "Without Nonces") 인라인 스크립트는
 * 'unsafe-inline'으로 허용하고, 대신 스크립트 출처를 'self'로 좁히고 dangerouslySetInnerHTML을 ESLint로 막는다.
 *
 * 허용 출처
 *   - 'self'
 *   - Supabase (NEXT_PUBLIC_SUPABASE_URL): REST·Auth·Storage(fetch), Realtime(wss), Storage 서명 URL 이미지
 *   - 개발 모드: 'unsafe-eval'(React 디버깅), ws:(HMR), 로컬 Supabase(http://127.0.0.1:54321)
 *   - CAPTCHA(Cloudflare Turnstile): NEXT_PUBLIC_TURNSTILE_SITE_KEY가 있을 때만 스크립트·iframe 출처 허용 (X1)
 * 메일(Resend)은 서버에서 보내므로 화면 CSP에 넣을 출처가 없다. 메일 속 이미지는 메일 클라이언트가 읽는다.
 */

export type HeaderEntry = { key: string; value: string };

export type SecurityHeaderOptions = {
  /** NEXT_PUBLIC_SUPABASE_URL */
  supabaseUrl?: string | null;
  /** next dev 인가 */
  isDev: boolean;
  /** CAPTCHA 위젯(Turnstile)을 쓰는가 = NEXT_PUBLIC_TURNSTILE_SITE_KEY가 있는가 */
  captcha?: boolean;
};

/** Cloudflare Turnstile 스크립트·위젯 iframe 출처 */
export const TURNSTILE_ORIGIN = "https://challenges.cloudflare.com";

/** 문자열 URL의 origin. 형식이 틀리면 null */
function originOf(url: string | null | undefined): string | null {
  if (!url) return null;
  try {
    const u = new URL(url);
    if (u.protocol !== "https:" && u.protocol !== "http:") return null;
    return u.origin;
  } catch {
    return null;
  }
}

/** https://x.supabase.co → wss://x.supabase.co (Realtime) */
function wsOriginOf(origin: string): string {
  return origin.replace(/^http/, "ws");
}

export function buildCsp({
  supabaseUrl,
  isDev,
  captcha = false,
}: SecurityHeaderOptions): string {
  const supabase = originOf(supabaseUrl);
  const supabaseSources = supabase ? [supabase, wsOriginOf(supabase)] : [];
  const captchaSources = captcha ? [TURNSTILE_ORIGIN] : [];

  const directives: Record<string, string[]> = {
    "default-src": ["'self'"],
    "script-src": [
      "'self'",
      "'unsafe-inline'",
      ...(isDev ? ["'unsafe-eval'"] : []),
      ...captchaSources,
    ],
    "style-src": ["'self'", "'unsafe-inline'"],
    "img-src": ["'self'", "blob:", "data:", ...(supabase ? [supabase] : [])],
    "font-src": ["'self'", "data:"],
    "connect-src": [
      "'self'",
      ...supabaseSources,
      ...captchaSources,
      ...(isDev
        ? ["ws:", "http://127.0.0.1:54321", "http://localhost:54321"]
        : []),
    ],
    "media-src": ["'self'"],
    "worker-src": ["'self'", "blob:"],
    "manifest-src": ["'self'"],
    "frame-src": captcha ? captchaSources : ["'none'"],
    "object-src": ["'none'"],
    "base-uri": ["'self'"],
    "form-action": ["'self'"],
    "frame-ancestors": ["'none'"],
  };
  const parts = Object.entries(directives).map(
    ([k, v]) => `${k} ${Array.from(new Set(v)).join(" ")}`,
  );
  // 개발 서버(http://localhost)에서는 켜지 않는다. 켜면 로컬 Supabase(http) 요청이 https로 바뀌어 실패한다.
  if (!isDev) parts.push("upgrade-insecure-requests");
  return parts.join("; ");
}

export function buildSecurityHeaders(
  opts: SecurityHeaderOptions,
): HeaderEntry[] {
  const headers: HeaderEntry[] = [
    { key: "Content-Security-Policy", value: buildCsp(opts) },
    // 다른 사이트의 iframe 안에 들어가지 못하게 (CSP frame-ancestors를 모르는 옛 브라우저용)
    { key: "X-Frame-Options", value: "DENY" },
    { key: "X-Content-Type-Options", value: "nosniff" },
    { key: "Referrer-Policy", value: "strict-origin-when-cross-origin" },
    {
      key: "Permissions-Policy",
      value:
        "camera=(), microphone=(), geolocation=(), payment=(), usb=(), interest-cohort=(), browsing-topics=()",
    },
    { key: "Cross-Origin-Opener-Policy", value: "same-origin" },
  ];
  // HSTS: 운영(https)에서만. 개발 서버(http://localhost)에 붙이면 브라우저가 localhost를 https로만 열려 한다.
  if (!opts.isDev) {
    headers.push({
      key: "Strict-Transport-Security",
      value: "max-age=63072000; includeSubDomains",
    });
  }
  return headers;
}

/** next.config.ts headers()에 그대로 넣는 모양 */
export function securityHeaderRoutes(
  opts: SecurityHeaderOptions,
): Array<{ source: string; headers: HeaderEntry[] }> {
  return [{ source: "/:path*", headers: buildSecurityHeaders(opts) }];
}
