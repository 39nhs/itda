/**
 * 브라우저(클라이언트 컴포넌트)용 Supabase 클라이언트.
 * 공개 키(anon)만 쓴다. 권한은 RLS가 DB에서 강제한다.
 */
import { createBrowserClient } from "@supabase/ssr";
import type { SupabaseClient } from "@supabase/supabase-js";
import { requireSupabaseEnv } from "./env";

let browserClient: SupabaseClient | undefined;

/** 브라우저 탭 하나에 클라이언트 하나만 만든다. */
export function createBrowserSupabaseClient(): SupabaseClient {
  if (browserClient) return browserClient;
  const { url, anonKey } = requireSupabaseEnv();
  browserClient = createBrowserClient(url, anonKey);
  return browserClient;
}
