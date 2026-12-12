import { afterEach, describe, expect, it, vi } from "vitest";
vi.mock("server-only", () => ({}));
import {
  CAPTCHA_FIELD,
  remoteIpFrom,
  supabaseCaptchaOptions,
  verifyCaptcha,
  verifyCaptchaToken,
} from "./captcha";

function form(token?: string) {
  const f = new FormData();
  if (token !== undefined) f.set(CAPTCHA_FIELD, token);
  return f;
}

function fakeFetch(body: unknown, status = 200) {
  return vi.fn(async (_url: string | URL | Request, init?: RequestInit) => {
    void init;
    return new Response(JSON.stringify(body), { status });
  }) as unknown as typeof fetch & ReturnType<typeof vi.fn>;
}

afterEach(() => vi.unstubAllEnvs());

describe("CAPTCHA 서버 검증 (Turnstile)", () => {
  it("비밀 키가 없으면 꺼져 있다 (통과, skipped)", async () => {
    vi.stubEnv("TURNSTILE_SECRET_KEY", "");
    expect(await verifyCaptcha(form())).toEqual({ ok: true, skipped: true });
  });

  it("토큰이 없으면 captcha_required, 요청하지 않는다", async () => {
    const f = fakeFetch({ success: true });
    expect(
      await verifyCaptcha(form(""), {}, { secret: "s", fetch: f }),
    ).toEqual({
      ok: false,
      code: "captcha_required",
    });
    expect(f).not.toHaveBeenCalled();
  });

  it("siteverify에 비밀 키·토큰·IP를 보내고 성공이면 통과", async () => {
    const f = fakeFetch({ success: true, action: "identity" });
    const r = await verifyCaptcha(
      form("tok"),
      { remoteIp: "203.0.113.1", expectedAction: "identity" },
      { secret: "sec", fetch: f },
    );
    expect(r).toEqual({ ok: true });
    const [url, init] = f.mock.calls[0];
    expect(String(url)).toBe(
      "https://challenges.cloudflare.com/turnstile/v0/siteverify",
    );
    const sent = new URLSearchParams(String(init?.body));
    expect(Object.fromEntries(sent)).toEqual({
      secret: "sec",
      response: "tok",
      remoteip: "203.0.113.1",
    });
  });

  it("실패·action 불일치는 captcha_failed", async () => {
    expect(
      await verifyCaptchaToken(
        "t",
        {},
        {
          secret: "s",
          fetch: fakeFetch({
            success: false,
            "error-codes": ["timeout-or-duplicate"],
          }),
        },
      ),
    ).toEqual({
      ok: false,
      code: "captcha_failed",
      errorCodes: ["timeout-or-duplicate"],
    });
    expect(
      await verifyCaptchaToken(
        "t",
        { expectedAction: "login" },
        {
          secret: "s",
          fetch: fakeFetch({ success: true, action: "signup" }),
        },
      ),
    ).toMatchObject({ ok: false, code: "captcha_failed" });
  });

  it("Cloudflare에 닿지 못하면 기본은 막고(captcha_unavailable), failOpen이면 통과", async () => {
    const broken = vi.fn(async () => {
      throw new Error("network");
    }) as unknown as typeof fetch;
    expect(
      await verifyCaptchaToken("t", {}, { secret: "s", fetch: broken }),
    ).toEqual({
      ok: false,
      code: "captcha_unavailable",
    });
    expect(
      await verifyCaptchaToken(
        "t",
        {},
        { secret: "s", fetch: fakeFetch({}, 500), failOpen: true },
      ),
    ).toEqual({ ok: true, skipped: true });
  });
});

describe("Supabase Auth로 넘기기", () => {
  it("사이트 키가 있을 때만 captchaToken을 넣는다", () => {
    vi.stubEnv("NEXT_PUBLIC_TURNSTILE_SITE_KEY", "");
    expect(supabaseCaptchaOptions(form("tok"))).toEqual({});
    vi.stubEnv("NEXT_PUBLIC_TURNSTILE_SITE_KEY", "site");
    expect(supabaseCaptchaOptions(form("tok"))).toEqual({
      captchaToken: "tok",
    });
    expect(supabaseCaptchaOptions(form())).toEqual({});
  });
  it("x-forwarded-for 첫 주소", () => {
    expect(
      remoteIpFrom(
        new Headers({ "x-forwarded-for": "198.51.100.7, 10.0.0.1" }),
      ),
    ).toBe("198.51.100.7");
    expect(remoteIpFrom(new Headers())).toBeNull();
  });
});
