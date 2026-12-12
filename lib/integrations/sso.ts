/**
 * 학교 통합로그인(SSO) 설정 (확장 X9). 순수 함수.
 *
 * Supabase Auth의 SSO 로그인(supabase.auth.signInWithSSO)에 넘길 값을 환경변수에서 읽는다.
 *   SSO_PROVIDER_ID  Supabase에 등록한 SSO 공급자 id (있으면 이것을 쓴다)
 *   SSO_DOMAIN       학교 메일 도메인 (공급자에 도메인을 등록했을 때)
 * 둘 다 없으면 꺼짐. 기능 스위치 sso_login도 켜져 있어야 로그인 화면에 버튼이 보인다.
 * 학교 방식(SAML·OIDC)과 Supabase 쪽 설정 절차는 docs/integrations/sso-academic.md (공식 문서 확인 필요).
 */

export type SsoConfig =
  { kind: "provider"; providerId: string } | { kind: "domain"; domain: string };

export function ssoConfigFromEnv(
  env: Record<string, string | undefined> = process.env,
): SsoConfig | null {
  const providerId = env.SSO_PROVIDER_ID?.trim();
  if (providerId) return { kind: "provider", providerId };
  const domain = env.SSO_DOMAIN?.trim().toLowerCase();
  if (domain && /^[a-z0-9.-]+\.[a-z]{2,}$/.test(domain))
    return { kind: "domain", domain };
  return null;
}

/** signInWithSSO 인자 (redirectTo는 인증 콜백 경로) */
export function ssoSignInParams(
  config: SsoConfig,
  redirectTo: string,
):
  | { providerId: string; options: { redirectTo: string } }
  | { domain: string; options: { redirectTo: string } } {
  return config.kind === "provider"
    ? { providerId: config.providerId, options: { redirectTo } }
    : { domain: config.domain, options: { redirectTo } };
}

/** 인증 콜백 주소: 기존 /auth/confirm이 code를 세션으로 바꾸고 next로 보낸다 */
export function ssoRedirectTo(appUrl: string, next: string | null): string {
  const base = `${appUrl.replace(/\/+$/, "")}/auth/confirm`;
  return next ? `${base}?next=${encodeURIComponent(next)}` : base;
}
