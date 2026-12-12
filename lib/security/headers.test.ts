import { describe, expect, it } from "vitest";
import nextConfig from "@/next.config";
import { buildCsp, buildSecurityHeaders } from "./headers";

const SUPABASE = "https://abcdefgh.supabase.co";

function directives(csp: string): Record<string, string[]> {
  return Object.fromEntries(
    csp
      .split(";")
      .map((d) => d.trim())
      .filter(Boolean)
      .map((d) => {
        const [name, ...values] = d.split(/\s+/);
        return [name, values];
      }),
  );
}

const header = (list: { key: string; value: string }[], key: string) =>
  list.find((h) => h.key === key)?.value;

describe("next.config.ts headers(): 모든 경로에 보안 헤더", () => {
  it("설정 객체에 /:path* 규칙 하나로 CSP·HSTS·X-Frame-Options·Referrer-Policy·Permissions-Policy가 붙는다", async () => {
    const prevUrl = process.env.NEXT_PUBLIC_SUPABASE_URL;
    process.env.NEXT_PUBLIC_SUPABASE_URL = SUPABASE;
    try {
      const routes = await nextConfig.headers!();
      expect(routes).toHaveLength(1);
      expect(routes[0].source).toBe("/:path*");
      const keys = routes[0].headers.map((h) => h.key);
      expect(keys).toEqual(
        expect.arrayContaining([
          "Content-Security-Policy",
          "Strict-Transport-Security",
          "X-Frame-Options",
          "X-Content-Type-Options",
          "Referrer-Policy",
          "Permissions-Policy",
        ]),
      );
      expect(header(routes[0].headers, "Content-Security-Policy")).toContain(
        SUPABASE,
      );
    } finally {
      process.env.NEXT_PUBLIC_SUPABASE_URL = prevUrl;
    }
  });

  it("기존 redirects(/staff → /staff/dashboard)는 그대로", async () => {
    expect(await nextConfig.redirects!()).toEqual([
      { source: "/staff", destination: "/staff/dashboard", permanent: false },
    ]);
  });
});

describe("운영 CSP", () => {
  const d = directives(buildCsp({ supabaseUrl: `${SUPABASE}/`, isDev: false }));

  it("기본은 자기 출처만, 플러그인·base 태그·외부 폼 전송 금지", () => {
    expect(d["default-src"]).toEqual(["'self'"]);
    expect(d["object-src"]).toEqual(["'none'"]);
    expect(d["base-uri"]).toEqual(["'self'"]);
    expect(d["form-action"]).toEqual(["'self'"]);
  });

  it("다른 사이트 안에 들어가지 못한다 (frame-ancestors 'none')", () => {
    expect(d["frame-ancestors"]).toEqual(["'none'"]);
    expect(d["frame-src"]).toEqual(["'none'"]);
  });

  it("스크립트는 자기 출처만, eval 금지 (nonce 없이 'unsafe-inline'은 허용)", () => {
    expect(d["script-src"]).toEqual(["'self'", "'unsafe-inline'"]);
    expect(d["script-src"]).not.toContain("'unsafe-eval'");
  });

  it("Supabase는 연결(https·wss)과 이미지(서명 URL)만 허용, 그 밖의 외부 출처는 없다", () => {
    expect(d["connect-src"]).toEqual([
      "'self'",
      SUPABASE,
      "wss://abcdefgh.supabase.co",
    ]);
    expect(d["img-src"]).toEqual(["'self'", "blob:", "data:", SUPABASE]);
    const all = Object.values(d).flat();
    const external = all.filter((v) => /^(https?|wss?):/.test(v));
    expect(new Set(external)).toEqual(
      new Set([SUPABASE, "wss://abcdefgh.supabase.co"]),
    );
  });

  it("http 요청을 https로 올린다", () => {
    expect("upgrade-insecure-requests" in d).toBe(true);
  });

  it("Supabase URL이 없거나 이상하면 자기 출처만", () => {
    for (const url of [undefined, "", "javascript:alert(1)", "not a url"]) {
      const x = directives(buildCsp({ supabaseUrl: url, isDev: false }));
      expect(x["connect-src"]).toEqual(["'self'"]);
    }
  });
});

describe("개발 모드는 완화", () => {
  const d = directives(
    buildCsp({ supabaseUrl: "http://127.0.0.1:54321", isDev: true }),
  );
  it("React 디버깅용 'unsafe-eval', HMR용 ws:, 로컬 Supabase", () => {
    expect(d["script-src"]).toContain("'unsafe-eval'");
    expect(d["connect-src"]).toEqual(
      expect.arrayContaining([
        "ws:",
        "http://127.0.0.1:54321",
        "ws://127.0.0.1:54321",
      ]),
    );
  });
  it("upgrade-insecure-requests·HSTS를 붙이지 않는다 (http://localhost)", () => {
    expect("upgrade-insecure-requests" in d).toBe(false);
    expect(
      header(
        buildSecurityHeaders({ isDev: true }),
        "Strict-Transport-Security",
      ),
    ).toBeUndefined();
  });
});

describe("그 밖의 헤더", () => {
  const h = buildSecurityHeaders({ supabaseUrl: SUPABASE, isDev: false });
  it("HSTS 2년 + 하위 도메인", () => {
    expect(header(h, "Strict-Transport-Security")).toBe(
      "max-age=63072000; includeSubDomains",
    );
  });
  it("X-Frame-Options DENY, nosniff, Referrer-Policy", () => {
    expect(header(h, "X-Frame-Options")).toBe("DENY");
    expect(header(h, "X-Content-Type-Options")).toBe("nosniff");
    expect(header(h, "Referrer-Policy")).toBe(
      "strict-origin-when-cross-origin",
    );
  });
  it("Permissions-Policy: 카메라·마이크·위치·결제 끔", () => {
    const v = header(h, "Permissions-Policy")!;
    for (const f of [
      "camera=()",
      "microphone=()",
      "geolocation=()",
      "payment=()",
    ])
      expect(v).toContain(f);
  });
});

describe("CAPTCHA(Turnstile) 출처 (X1)", () => {
  it("키가 없으면 열지 않는다 (frame-src 'none')", () => {
    const d = directives(buildCsp({ supabaseUrl: undefined, isDev: false }));
    expect(d["frame-src"]).toEqual(["'none'"]);
    expect(d["script-src"]).not.toContain("https://challenges.cloudflare.com");
  });
  it("키가 있으면 스크립트·iframe·연결에 challenges.cloudflare.com만 더한다", () => {
    const d = directives(
      buildCsp({ supabaseUrl: undefined, isDev: false, captcha: true }),
    );
    expect(d["script-src"]).toContain("https://challenges.cloudflare.com");
    expect(d["frame-src"]).toEqual(["https://challenges.cloudflare.com"]);
    expect(d["connect-src"]).toEqual([
      "'self'",
      "https://challenges.cloudflare.com",
    ]);
    expect(d["frame-ancestors"]).toEqual(["'none'"]);
  });
});
