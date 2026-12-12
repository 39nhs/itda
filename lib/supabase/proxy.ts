/**
 * proxy.ts(옛 middleware)에서 부르는 세션 갱신.
 *
 * 요청마다 Supabase 세션 쿠키를 확인해 만료된 토큰을 갱신하고, 새 쿠키를 응답에 싣는다.
 * 로그인이 필요한 경로에 세션이 없으면 /login으로 보낸다.
 * 역할(졸업생·상담사·관리자) 확인은 여기서 하지 않고 서버 레이아웃·서버 액션·RLS에서 한다.
 */
import { createServerClient } from "@supabase/ssr";
import { NextResponse, type NextRequest } from "next/server";
import { getSupabaseEnv } from "./env";

/** 로그인 없이 볼 수 있는 경로. */
const PUBLIC_PATHS = ["/", "/login", "/signup", "/help"] as const;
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
  const signedIn = Boolean(data?.claims);

  if (!signedIn && !isPublicPath(request.nextUrl.pathname)) {
    const url = request.nextUrl.clone();
    url.pathname = "/login";
    url.search = "";
    url.searchParams.set("next", request.nextUrl.pathname);
    const redirect = NextResponse.redirect(url);
    // 갱신 과정에서 지운 쿠키(만료 세션)도 함께 보낸다.
    for (const cookie of response.cookies.getAll())
      redirect.cookies.set(cookie);
    return redirect;
  }

  return response;
}
