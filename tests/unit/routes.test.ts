/**
 * 경로 이동 점검: 화면의 링크·redirect 대상이 실제로 있는 경로인지.
 *
 * - `app/` 폴더 구조에서 경로 목록을 만든다 (page.tsx·route.ts, 경로 묶음 `(이름)`은 빼고, `[id]`는 아무 값이나).
 *   `public/` 파일, next.config.ts의 redirects 출발 경로도 있는 경로로 본다.
 * - `app/`, `components/`, `lib/`, `proxy.ts`의 코드에서 `href="/..."`, `href: "/..."`, `redirect("/...")`,
 *   `router.push("/...")`(replace 포함), `requireRole(..., "/...")` 같은 문자열을 찾아 대조한다.
 *   템플릿 문자열의 `${...}` 자리는 아무 값이 와도 되는 칸으로 본다. 검색어(`?`)·해시(`#`)는 뺀다.
 */
import { readFileSync, readdirSync, statSync } from "node:fs";
import { join, relative, sep } from "node:path";
import { describe, expect, it } from "vitest";

const ROOT = process.cwd();
const ANY = "\u0000";

function walk(dir: string, out: string[] = []): string[] {
  for (const name of readdirSync(dir)) {
    if (name === "node_modules" || name.startsWith(".")) continue;
    const p = join(dir, name);
    if (statSync(p).isDirectory()) walk(p, out);
    else out.push(p);
  }
  return out;
}

const toPosix = (p: string) => p.split(sep).join("/");

/** app/ 아래 파일 → 경로 (페이지·Route Handler·메타데이터 파일) */
function routeOfAppFile(file: string): string | null {
  const parts = file.split("/");
  const name = parts.pop() ?? "";
  const base = name.replace(/\.(tsx?|jsx?|mdx?)$/, "");
  const metadata =
    /^(favicon\.ico|manifest|robots|sitemap|icon|apple-icon|opengraph-image|twitter-image)/;
  let leaf: string | null = null;
  if (base === "page" || base === "route") leaf = "";
  else if (metadata.test(name)) {
    leaf = name.startsWith("favicon")
      ? "favicon.ico"
      : name.startsWith("manifest")
        ? "manifest.webmanifest"
        : name.startsWith("robots")
          ? "robots.txt"
          : name.startsWith("sitemap")
            ? "sitemap.xml"
            : base;
  }
  if (leaf === null) return null;
  const segs = parts
    .filter((s) => !(s.startsWith("(") && s.endsWith(")")))
    .filter((s) => !s.startsWith("@") && !s.startsWith("_"));
  if (leaf) segs.push(leaf);
  return "/" + segs.join("/");
}

function appRoutes(): string[] {
  const files = walk(join(ROOT, "app")).map((f) =>
    toPosix(relative(join(ROOT, "app"), f)),
  );
  const routes = new Set<string>();
  for (const f of files) {
    const r = routeOfAppFile(f);
    if (r) routes.add(r === "/" ? "/" : r.replace(/\/$/, ""));
  }
  for (const f of walk(join(ROOT, "public")))
    routes.add("/" + toPosix(relative(join(ROOT, "public"), f)));
  // next.config.ts의 redirects 출발 경로
  const config = readFileSync(join(ROOT, "next.config.ts"), "utf8");
  for (const m of config.matchAll(/source:\s*["'`](\/[^"'`]*)["'`]/g))
    routes.add(m[1]);
  return [...routes].sort();
}

function segMatches(route: string, actual: string): boolean {
  if (actual === ANY) return true;
  if (/^\[\[?\.\.\./.test(route)) return true;
  if (/^\[.+\]$/.test(route)) return actual !== "";
  return route === actual;
}

/** 코드의 경로(검색어·해시 뺀 것)가 경로 목록 중 하나와 맞는가 */
function matchesRoute(path: string, routes: readonly string[]): boolean {
  const actual =
    path === "/" ? [""] : path.replace(/\/$/, "").split("/").slice(1);
  return routes.some((r) => {
    const segs = r === "/" ? [""] : r.split("/").slice(1);
    const catchAll = segs.findIndex((s) => /^\[\[?\.\.\./.test(s));
    if (catchAll >= 0) {
      if (actual.length < catchAll) return false;
      return segs.slice(0, catchAll).every((s, i) => segMatches(s, actual[i]));
    }
    return (
      segs.length === actual.length &&
      segs.every((s, i) => segMatches(s, actual[i]))
    );
  });
}

/** 코드 안의 이동 대상 문자열 → 경로 (검색어·해시를 빼고 ${...}는 ANY 칸으로) */
function normalizeTarget(raw: string): string | null {
  let s = raw.replace(/\$\{[^}]*\}/g, ANY);
  s = s.split(/[?#]/)[0];
  if (!s.startsWith("/") || s.startsWith("//")) return null;
  // `${base}/x` 같은 칸이 한 마디 중간에 섞이면 그 마디는 아무 값으로
  return s
    .split("/")
    .map((seg) => (seg.includes(ANY) ? ANY : seg))
    .join("/");
}

const TARGET_PATTERNS: RegExp[] = [
  // JSX href="/..." · href={"/..."} · href={`/...`}
  /\bhref=\{?\s*(["'`])(\/[^"'`]*)\1/g,
  // 객체 속성 href: "/..." (메뉴 항목 등)
  /\bhref:\s*(["'`])(\/[^"'`]*)\1/g,
  // redirect("/..."), permanentRedirect, router.push/replace, requireRole(..., "/...")
  /\b(?:redirect|permanentRedirect|push|replace|prefetch)\(\s*(["'`])(\/[^"'`]*)\1/g,
  /\brequireRole\([^)]*?,\s*(["'`])(\/[^"'`]*)\1/g,
];

type Found = { file: string; line: number; target: string; path: string };

function codeTargets(): Found[] {
  const dirs = ["app", "components", "lib"].map((d) => join(ROOT, d));
  const files = [
    ...dirs.flatMap((d) => walk(d)),
    join(ROOT, "proxy.ts"),
  ].filter(
    (f) =>
      /\.(tsx?|jsx?)$/.test(f) && !/\.test\.|\.spec\.|test-helpers/.test(f),
  );
  const out: Found[] = [];
  for (const file of files) {
    const text = readFileSync(file, "utf8");
    for (const re of TARGET_PATTERNS) {
      for (const m of text.matchAll(re)) {
        const target = m[2];
        const path = normalizeTarget(target);
        if (!path) continue;
        out.push({
          file: toPosix(relative(ROOT, file)),
          line: text.slice(0, m.index).split("\n").length,
          target,
          path,
        });
      }
    }
  }
  return out;
}

describe("경로 목록 만들기", () => {
  it("경로 묶음은 빼고 동적 칸은 그대로 둔다", () => {
    expect(routeOfAppFile("(graduate)/(tabs)/programs/[id]/page.tsx")).toBe(
      "/programs/[id]",
    );
    expect(routeOfAppFile("(graduate)/(flow)/page.tsx")).toBe("/");
    expect(routeOfAppFile("auth/confirm/route.ts")).toBe("/auth/confirm");
    expect(routeOfAppFile("login/login-form.tsx")).toBeNull();
    expect(routeOfAppFile("favicon.ico")).toBe("/favicon.ico");
  });

  it("동적 칸·템플릿 칸·검색어를 맞춰 본다", () => {
    const routes = ["/", "/programs/[id]", "/staff/counseling/[id]", "/login"];
    expect(matchesRoute("/programs/abc", routes)).toBe(true);
    expect(matchesRoute(normalizeTarget("/login?next=/home")!, routes)).toBe(
      true,
    );
    expect(
      matchesRoute(
        normalizeTarget("/staff/counseling/$" + "{id}?tab=schedule")!,
        routes,
      ),
    ).toBe(true);
    expect(matchesRoute("/programs", routes)).toBe(false);
    expect(matchesRoute("/nowhere", routes)).toBe(false);
    expect(normalizeTarget("//evil.example")).toBeNull();
  });

  it("MVP 화면 경로가 모두 있다 (docs/routes.md)", () => {
    const routes = appRoutes();
    for (const p of [
      "/",
      "/signup",
      "/checkin",
      "/home",
      "/programs",
      "/programs/[id]",
      "/apply",
      "/applications",
      "/counsel",
      "/employment",
      "/notifications",
      "/settings",
      "/help",
      "/login",
      "/login/reset",
      "/auth/confirm",
      "/staff/dashboard",
      "/staff/graduates/[id]",
      "/staff/counseling/[id]",
      "/staff/outreach",
      "/staff/selection/[programId]",
      "/staff/programs",
      "/staff/stats",
      "/staff/system",
    ])
      expect(routes, p).toContain(p);
  });
});

describe("화면의 링크·redirect 대상이 실제 경로다", () => {
  const routes = appRoutes();
  const found = codeTargets();

  it("코드에서 이동 대상을 찾는다 (검사가 비어 있지 않음)", () => {
    expect(found.length).toBeGreaterThan(20);
    expect(found.some((f) => f.path === "/login")).toBe(true);
  });

  it("존재하지 않는 경로로 가는 링크가 없다", () => {
    const broken = found
      .filter((f) => !matchesRoute(f.path, routes))
      .map((f) => `${f.file}:${f.line} → ${f.target}`);
    expect(broken).toEqual([]);
  });
});
