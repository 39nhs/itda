import {
  afterEach,
  beforeEach,
  describe,
  expect,
  it,
  vi,
  type Mock,
} from "vitest";
import { NextRequest } from "next/server";
import { ACTIVITY_COOKIE, serializeActivity } from "@/lib/security/session";

/**
 * proxy의 무활동 로그아웃 (설계서 "보안 기능 > 세션"): 졸업생 30일, 상담사·관리자 8시간.
 * Supabase 클라이언트는 가짜로 바꾼다 (getClaims, signOut, from('users')).
 */
const HOUR = 3_600_000;
const SID = "8f6c7a2e-1111-4222-8333-944455556666";
const UID = "0a1b2c3d-4e5f-4a6b-8c7d-9e0f1a2b3c4d";

const state: {
  claims: Record<string, unknown> | null;
  dbRole: string | null;
  signOut: Mock<(arg: unknown) => void>;
  from: Mock<(table: string) => void>;
} = { claims: null, dbRole: null, signOut: vi.fn(), from: vi.fn() };

vi.mock("@supabase/ssr", () => ({
  createServerClient: (
    _url: string,
    _key: string,
    opts: {
      cookies: {
        setAll: (
          c: { name: string; value: string; options: object }[],
          h?: object,
        ) => void;
      };
    },
  ) => ({
    auth: {
      getClaims: async () => ({
        data: state.claims ? { claims: state.claims } : null,
      }),
      signOut: async (o: unknown) => {
        state.signOut(o);
        // 실제 클라이언트처럼 세션 쿠키를 지운다
        opts.cookies.setAll(
          [{ name: "sb-test-auth-token", value: "", options: { maxAge: 0 } }],
          {},
        );
        return { error: null };
      },
    },
    from: (table: string) => {
      state.from(table);
      return {
        select: () => ({
          eq: () => ({
            maybeSingle: async () => ({
              data: state.dbRole
                ? { role: state.dbRole, is_active: true }
                : null,
            }),
          }),
        }),
      };
    },
  }),
}));

const { updateSession } = await import("@/lib/supabase/proxy");

function req(path: string, cookie?: string) {
  const r = new NextRequest(new URL(path, "https://itda.example.test"));
  r.cookies.set("sb-test-auth-token", "token");
  if (cookie) r.cookies.set(ACTIVITY_COOKIE, cookie);
  return r;
}

const NOW = Date.parse("2027-03-02T09:00:00Z");
const claims = (role?: string, loginHoursAgo = 1) => ({
  sub: UID,
  session_id: SID,
  amr: [
    {
      method: "password",
      timestamp: Math.floor((NOW - loginHoursAgo * HOUR) / 1000),
    },
  ],
  ...(role ? { user_role: role } : {}),
});

describe("proxy 무활동 로그아웃", () => {
  beforeEach(() => {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(NOW);
    process.env.NEXT_PUBLIC_SUPABASE_URL = "https://abc.supabase.co";
    process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY = "anon-test";
    state.claims = null;
    state.dbRole = null;
    state.signOut = vi.fn();
    state.from = vi.fn();
  });
  afterEach(() => {
    vi.useRealTimers();
    delete process.env.NEXT_PUBLIC_SUPABASE_URL;
    delete process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY;
  });

  it("활동 중이면 통과하고 마지막 활동 쿠키(httpOnly)를 쓴다", async () => {
    state.claims = claims("counselor");
    const res = await updateSession(req("/staff/dashboard"));
    expect(res.headers.get("location")).toBeNull();
    const c = res.cookies.get(ACTIVITY_COOKIE);
    expect(c?.value).toBe(serializeActivity(SID, NOW));
    expect(c?.httpOnly).toBe(true);
    expect(state.signOut).not.toHaveBeenCalled();
  });

  it("상담사가 8시간 넘게 쉬면 이 기기만 로그아웃하고 /login?reason=idle로 보낸다", async () => {
    state.claims = claims("counselor", 10);
    const res = await updateSession(
      req("/staff/dashboard", serializeActivity(SID, NOW - 8 * HOUR - 1000)),
    );
    expect(state.signOut).toHaveBeenCalledWith({ scope: "local" });
    const loc = new URL(res.headers.get("location")!);
    expect(loc.pathname).toBe("/login");
    expect(loc.searchParams.get("next")).toBe("/staff/dashboard");
    expect(loc.searchParams.get("reason")).toBe("idle");
    // 세션 쿠키·활동 쿠키를 지운다
    const setCookie = res.headers.get("set-cookie") ?? "";
    expect(setCookie).toContain("sb-test-auth-token=;");
    expect(setCookie).toContain(`${ACTIVITY_COOKIE}=;`);
  });

  it("졸업생은 8시간이 지나도 계속 (30일 기준)", async () => {
    state.claims = claims("graduate", 30);
    const res = await updateSession(
      req("/home", serializeActivity(SID, NOW - 20 * HOUR)),
    );
    expect(res.headers.get("location")).toBeNull();
    expect(state.signOut).not.toHaveBeenCalled();
  });

  it("역할 클레임이 없으면 8시간이 넘었을 때만 DB에서 역할을 읽는다", async () => {
    state.claims = claims(undefined, 30);
    state.dbRole = "graduate";
    await updateSession(req("/home", serializeActivity(SID, NOW - HOUR)));
    expect(state.from).not.toHaveBeenCalled();

    const res = await updateSession(
      req("/home", serializeActivity(SID, NOW - 20 * HOUR)),
    );
    expect(state.from).toHaveBeenCalledWith("users");
    expect(res.headers.get("location")).toBeNull();

    state.dbRole = null; // 역할을 모르면 가장 짧은 시간(8시간)
    const res2 = await updateSession(
      req("/home", serializeActivity(SID, NOW - 20 * HOUR)),
    );
    expect(
      new URL(res2.headers.get("location")!).searchParams.get("reason"),
    ).toBe("idle");
  });

  it("공개 경로에서는 로그아웃만 하고 그대로 보여 준다", async () => {
    state.claims = claims("admin", 10);
    const res = await updateSession(
      req("/", serializeActivity(SID, NOW - 9 * HOUR)),
    );
    expect(state.signOut).toHaveBeenCalled();
    expect(res.headers.get("location")).toBeNull();
  });

  it("로그인하지 않았으면 예전처럼 /login?next=로 보낸다", async () => {
    const res = await updateSession(req("/home"));
    const loc = new URL(res.headers.get("location")!);
    expect(loc.pathname).toBe("/login");
    expect(loc.searchParams.get("reason")).toBeNull();
  });
});
