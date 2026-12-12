/**
 * proxy.ts(옛 middleware)에서 부르는 세션 갱신.
 *
 * 요청마다 Supabase 세션 쿠키를 확인해 만료된 토큰을 갱신하고, 새 쿠키를 응답에 싣는다.
 * 로그인이 필요한 경로에 세션이 없으면 /login으로 보낸다.
 * 무활동 로그아웃(졸업생 30일, 상담사·관리자 8시간)도 여기서 한다 (lib/security/session.ts).
 * 역할(졸업생·상담사·관리자)에 따른 화면 권한 확인은 여기서 하지 않고 서버 레이아웃·서버 액션·RLS에서 한다.
 */
import { createServerClient } from "@supabase/ssr";
import { NextResponse, type NextRequest } from "next/server";
import {
  ACTIVITY_COOKIE,
  ACTIVITY_COOKIE_MAX_AGE_SECONDS,
  IDLE_LOGOUT_REASON,
  evaluateActivity,
  isSessionRole,
  type SessionClaims,
  type SessionRole,
} from "@/lib/security/session";
import { siteGate } from "@/lib/ext-ops/site-gate";
import { getSupabaseEnv } from "./env";

/** 로그인 없이 볼 수 있는 경로. */
const PUBLIC_PATHS = [
  "/",
  "/login",
  "/signup",
  "/help",
  "/maintenance",
] as const;
const PUBLIC_PREFIXES = ["/auth/", "/api/"] as const;

export function isPublicPath(pathname: string): boolean {
  return (
    (PUBLIC_PATHS as readonly string[]).includes(pathname) ||
    PUBLIC_PREFIXES.some((prefix) => pathname.startsWith(prefix))
  );
}

export async function updateSession(
  request: NextRequest,
): Promise<NextResponse> {
  const env = getSupabaseEnv();
  // 환경변수가 없으면(빌드, Supabase 없는 미리보기) 세션 없이 그대로 통과시킨다.
  if (!env) return NextResponse.next({ request });

  let response = NextResponse.next({ request });

  const supabase = createServerClient(env.url, env.anonKey, {
    cookies: {
      getAll() {
        return request.cookies.getAll();
      },
      setAll(cookiesToSet, headers) {
        for (const { name, value } of cookiesToSet)
          request.cookies.set(name, value);
        response = NextResponse.next({ request });
        for (const { name, value, options } of cookiesToSet) {
          response.cookies.set(name, value, options);
        }
        for (const [key, value] of Object.entries(headers ?? {})) {
          response.headers.set(key, value);
        }
      },
    },
  });

  // createServerClient와 getClaims() 사이에 다른 코드를 넣지 않는다 (세션이 무작위로 끊길 수 있다).
  const { data } = await supabase.auth.getClaims();
  const claims = (data?.claims ?? null) as
    (SessionClaims & { sub?: unknown }) | null;
  let signedIn = Boolean(claims);
  let idleLogout = false;

  if (claims) {
    // 무활동 로그아웃
    const cookie = request.cookies.get(ACTIVITY_COOKIE)?.value;
    const now = Date.now();
    let role: SessionRole | null = isSessionRole(claims.user_role)
      ? claims.user_role
      : null;
    let decision = evaluateActivity({ now, claims, cookie, role });
    if (decision.action === "need_role") {
      // 액세스 토큰 훅이 꺼져 있어 역할 클레임이 없을 때만 DB에서 읽는다. 모르면 가장 짧은 시간(관리자 기준)
      role = await readRole(supabase, claims.sub);
      decision = evaluateActivity({
        now,
        claims,
        cookie,
        role: role ?? "admin",
      });
    }
    if (decision.action === "expire") {
      // 이 기기 세션만 끝낸다. 지운 세션 쿠키는 setAll로 response에 실린다.
      await supabase.auth.signOut({ scope: "local" });
      signedIn = false;
      idleLogout = true;
      response.cookies.delete(ACTIVITY_COOKIE);
    } else if (decision.action === "continue" && decision.cookie) {
      response.cookies.set(ACTIVITY_COOKIE, decision.cookie, {
        httpOnly: true,
        secure: process.env.NODE_ENV === "production",
        sameSite: "lax",
        path: "/",
        maxAge: ACTIVITY_COOKIE_MAX_AGE_SECONDS,
      });
    }
  }

  if (!signedIn && !isPublicPath(request.nextUrl.pathname)) {
    const url = request.nextUrl.clone();
    url.pathname = "/login";
    url.search = "";
    url.searchParams.set("next", request.nextUrl.pathname);
    if (idleLogout) url.searchParams.set("reason", IDLE_LOGOUT_REASON);
    const redirect = NextResponse.redirect(url);
    // 갱신 과정에서 지운 쿠키(만료 세션)도 함께 보낸다.
    for (const cookie of response.cookies.getAll())
      redirect.cookies.set(cookie);
    return redirect;
  }

  // 점검 모드·접속 대기열 (X14, lib/ext-ops/site-gate.ts). 관리자는 통과한다.
  const gated = await siteGate(request, supabase, signedIn ? claims : null);
  if (gated) {
    for (const cookie of response.cookies.getAll()) gated.cookies.set(cookie);
    return gated;
  }

  return response;
}

/** 역할 클레임이 없을 때 public.users에서 본인 역할을 읽는다 (본인 행은 RLS로 읽을 수 있다). */
async function readRole(
  supabase: { from: (table: string) => unknown },
  sub: unknown,
): Promise<SessionRole | null> {
  if (typeof sub !== "string") return null;
  try {
    const query = supabase.from("users") as {
      select: (cols: string) => {
        eq: (
          col: string,
          v: string,
        ) => {
          maybeSingle: () => PromiseLike<{
            data: { role?: unknown; is_active?: unknown } | null;
          }>;
        };
      };
    };
    const { data } = await query
      .select("role, is_active")
      .eq("id", sub)
      .maybeSingle();
    if (!data || data.is_active === false) return null;
    return isSessionRole(data.role) ? data.role : null;
  } catch {
    return null;
  }
}
