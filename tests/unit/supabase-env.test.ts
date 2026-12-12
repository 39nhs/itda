import { afterEach, describe, expect, it, vi } from "vitest";
import { getSupabaseEnv, isSupabaseConfigured } from "@/lib/supabase/env";

describe("Supabase 환경변수", () => {
  afterEach(() => {
    vi.unstubAllEnvs();
  });

  it("값이 없으면 null을 돌려준다 (빌드가 깨지지 않게)", () => {
    vi.stubEnv("NEXT_PUBLIC_SUPABASE_URL", "");
    vi.stubEnv("NEXT_PUBLIC_SUPABASE_ANON_KEY", "");
    expect(getSupabaseEnv()).toBeNull();
    expect(isSupabaseConfigured()).toBe(false);
  });

  it("둘 중 하나만 있어도 설정되지 않은 것으로 본다", () => {
    vi.stubEnv("NEXT_PUBLIC_SUPABASE_URL", "http://127.0.0.1:54321");
    vi.stubEnv("NEXT_PUBLIC_SUPABASE_ANON_KEY", "");
    expect(getSupabaseEnv()).toBeNull();
  });

  it("둘 다 있으면 값을 돌려준다", () => {
    vi.stubEnv("NEXT_PUBLIC_SUPABASE_URL", "http://127.0.0.1:54321");
    vi.stubEnv("NEXT_PUBLIC_SUPABASE_ANON_KEY", "test-anon-key");
    expect(getSupabaseEnv()).toEqual({
      url: "http://127.0.0.1:54321",
      anonKey: "test-anon-key",
    });
    expect(isSupabaseConfigured()).toBe(true);
  });
});
