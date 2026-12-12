/**
 * Supabase 공개 환경변수 (.env.example의 이름을 따른다).
 *
 * 값이 없으면 null을 돌려준다. 빌드(`next build`)와 미리보기에서 Supabase 없이도
 * 화면이 뜨게 하려는 것이다. 클라이언트를 실제로 만들 때는 `requireSupabaseEnv()`로 확인한다.
 *
 * NEXT_PUBLIC_ 값은 빌드 때 문자열로 박히므로 `process.env.이름`을 그대로 적어야 한다
 * (동적 키로 읽으면 브라우저에서 undefined가 된다).
 */
export type SupabaseEnv = { url: string; anonKey: string };

export function getSupabaseEnv(): SupabaseEnv | null {
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const anonKey = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY;
  if (!url || !anonKey) return null;
  return { url, anonKey };
}

export function isSupabaseConfigured(): boolean {
  return getSupabaseEnv() !== null;
}

export function requireSupabaseEnv(): SupabaseEnv {
  const env = getSupabaseEnv();
  if (!env) {
    throw new Error(
      "Supabase 환경변수가 없습니다. NEXT_PUBLIC_SUPABASE_URL과 NEXT_PUBLIC_SUPABASE_ANON_KEY를 .env.local에 넣으세요 (.env.example 참고).",
    );
  }
  return env;
}
