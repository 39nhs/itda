import "server-only";

/**
 * 서버 컴포넌트·서버 액션·라우트 핸들러용 Supabase 클라이언트.
 * 요청한 사용자의 세션 쿠키로 동작하므로 RLS가 그대로 적용된다.
 *
 * cacheComponents가 켜져 있어 `cookies()`를 읽는 컴포넌트는 `<Suspense>` 안에 둔다.
 */
import { createServerClient } from "@supabase/ssr";
import type { SupabaseClient } from "@supabase/supabase-js";
import { cookies } from "next/headers";
import { requireSupabaseEnv } from "./env";

export async function createServerSupabaseClient(): Promise<SupabaseClient> {
  const { url, anonKey } = requireSupabaseEnv();
  const cookieStore = await cookies();

  return createServerClient(url, anonKey, {
    cookies: {
      getAll() {
        return cookieStore.getAll();
      },
      setAll(cookiesToSet) {
        try {
          for (const { name, value, options } of cookiesToSet) {
            cookieStore.set(name, value, options);
          }
        } catch {
          // 서버 컴포넌트에서는 쿠키를 쓸 수 없다. 세션 갱신은 proxy.ts가 맡으므로 무시해도 된다.
        }
      },
    },
  });
}
