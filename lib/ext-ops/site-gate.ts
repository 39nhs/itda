/**
 * 점검 모드·접속 대기열 문지기 (X14). proxy가 요청마다 부른다.
 *
 * - 상태는 RPC site_status()로 읽고, 인스턴스마다 STATUS_TTL_MS 동안 기억한다(요청마다 DB를 부르지 않게).
 *   읽기에 실패하면 "꺼짐"으로 본다: 점검 확인 때문에 서비스 전체가 막히지 않게 (임의 판단).
 * - 관리자는 언제나 통과한다. 로그인·인증 콜백·API·점검 안내 화면은 막지 않는다(관리자가 로그인해야 하므로).
 * - 점검 범위 all: 그 밖의 모든 화면 → /maintenance. apply: 신청 화면(/apply)과 대기 화면(/queue) → /maintenance.
 * - 대기열이 켜져 있으면 통행증 없이 /apply에 들어온 로그인 사용자를 /queue로 보낸다.
 */
import { NextResponse, type NextRequest } from "next/server";
import {
  QUEUE_PASS_COOKIE,
  queuePassSecret,
  verifyQueuePass,
} from "./queue-pass";

export type MaintenanceScope = "off" | "apply" | "all";

export type SiteStatus = {
  maintenance: {
    scope: MaintenanceScope;
    message: string;
    endsAt: string | null;
  };
  queue: { enabled: boolean; pollSeconds: number; passMinutes: number };
};

export const SITE_STATUS_OFF: SiteStatus = {
  maintenance: { scope: "off", message: "", endsAt: null },
  queue: { enabled: false, pollSeconds: 10, passMinutes: 20 },
};

export const MAINTENANCE_PATH = "/maintenance";
export const QUEUE_PATH = "/queue";
/** 상태 기억 시간 (임의 값). 점검을 켜고 끈 뒤 이 시간 안에 모든 서버에 반영된다 */
export const STATUS_TTL_MS = 15_000;

function num(v: unknown, fallback: number): number {
  return typeof v === "number" && Number.isFinite(v) ? v : fallback;
}

/** RPC 결과(jsonb)를 안전하게 읽는다 */
export function parseSiteStatus(raw: unknown): SiteStatus {
  if (!raw || typeof raw !== "object") return SITE_STATUS_OFF;
  const r = raw as {
    maintenance?: { scope?: unknown; message?: unknown; ends_at?: unknown };
    queue?: {
      enabled?: unknown;
      poll_seconds?: unknown;
      pass_minutes?: unknown;
    };
  };
  const scope = r.maintenance?.scope;
  return {
    maintenance: {
      scope: scope === "apply" || scope === "all" ? scope : "off",
      message:
        typeof r.maintenance?.message === "string" ? r.maintenance.message : "",
      endsAt:
        typeof r.maintenance?.ends_at === "string"
          ? r.maintenance.ends_at
          : null,
    },
    queue: {
      enabled: r.queue?.enabled === true,
      pollSeconds: num(r.queue?.poll_seconds, 10),
      passMinutes: num(r.queue?.pass_minutes, 20),
    },
  };
}

export function isApplyPath(pathname: string): boolean {
  return pathname === "/apply" || pathname.startsWith("/apply/");
}

/** 점검 중에도 열어 두는 경로 */
export function isAlwaysOpenPath(pathname: string): boolean {
  return (
    pathname === MAINTENANCE_PATH ||
    pathname === "/login" ||
    pathname.startsWith("/login/") ||
    pathname.startsWith("/auth/") ||
    pathname.startsWith("/api/")
  );
}

export type GateDecision =
  { action: "pass" } | { action: "redirect"; to: string };

/** 순수 판정. role이 null이면 역할을 모르는 것(로그인 안 함 포함). */
export function decideGate(input: {
  pathname: string;
  status: SiteStatus;
  role: string | null;
  signedIn: boolean;
  hasPass: boolean;
  /** 통행증을 만들 수 없는 환경이면 대기열을 건너뛴다 */
  queueUsable?: boolean;
}): GateDecision {
  const { pathname, status, role } = input;
  if (role === "admin" || isAlwaysOpenPath(pathname)) return { action: "pass" };
  const scope = status.maintenance.scope;
  if (scope === "all") return { action: "redirect", to: MAINTENANCE_PATH };
  if (scope === "apply" && (isApplyPath(pathname) || pathname === QUEUE_PATH))
    return { action: "redirect", to: MAINTENANCE_PATH };
  if (
    status.queue.enabled &&
    (input.queueUsable ?? true) &&
    input.signedIn &&
    isApplyPath(pathname) &&
    !input.hasPass
  )
    return { action: "redirect", to: QUEUE_PATH };
  return { action: "pass" };
}

// ─────────────── proxy 연결 ───────────────

type RpcClient = {
  rpc: (fn: string) => PromiseLike<{ data: unknown; error: unknown }>;
  from: (table: string) => unknown;
};

let cache: { at: number; value: SiteStatus } | null = null;

/** 테스트용: 기억한 상태 지우기 */
export function resetSiteStatusCache() {
  cache = null;
}

export async function getSiteStatusCached(
  client: RpcClient,
  now = Date.now(),
): Promise<SiteStatus> {
  if (cache && now - cache.at < STATUS_TTL_MS) return cache.value;
  let value = SITE_STATUS_OFF;
  try {
    const { data, error } = await client.rpc("site_status");
    if (!error) value = parseSiteStatus(data);
  } catch {
    value = SITE_STATUS_OFF;
  }
  cache = { at: now, value };
  return value;
}

async function readRole(
  client: RpcClient,
  uid: string,
): Promise<string | null> {
  try {
    const query = client.from("users") as {
      select: (c: string) => {
        eq: (
          col: string,
          v: string,
        ) => {
          maybeSingle: () => PromiseLike<{ data: { role?: unknown } | null }>;
        };
      };
    };
    const { data } = await query.select("role").eq("id", uid).maybeSingle();
    return typeof data?.role === "string" ? data.role : null;
  } catch {
    return null;
  }
}

/**
 * proxy에서 부른다. 막아야 하면 보낼 응답(redirect)을, 아니면 null.
 * claims는 로그인했을 때의 JWT 클레임(sub, user_role).
 */
export async function siteGate(
  request: NextRequest,
  client: RpcClient,
  claims: { sub?: unknown; user_role?: unknown } | null,
): Promise<NextResponse | null> {
  const pathname = request.nextUrl.pathname;
  if (isAlwaysOpenPath(pathname)) return null;
  const status = await getSiteStatusCached(client);
  if (status.maintenance.scope === "off" && !status.queue.enabled) return null;

  const uid = typeof claims?.sub === "string" ? claims.sub : null;
  let role = typeof claims?.user_role === "string" ? claims.user_role : null;
  const secret = queuePassSecret();
  const needsPass = status.queue.enabled && isApplyPath(pathname) && !!uid;
  const hasPass =
    needsPass && secret
      ? await verifyQueuePass(
          request.cookies.get(QUEUE_PASS_COOKIE)?.value,
          uid,
          Date.now(),
          secret,
        )
      : false;
  const input = {
    pathname,
    status,
    signedIn: !!uid,
    hasPass,
    queueUsable: secret !== null,
  };
  let decision = decideGate({ ...input, role });
  if (decision.action === "redirect" && !role && uid) {
    // 액세스 토큰 훅이 꺼져 역할 클레임이 없을 때만 DB에서 읽는다 (관리자 통과 확인)
    role = await readRole(client, uid);
    decision = decideGate({ ...input, role });
  }
  if (decision.action === "pass") return null;
  const url = request.nextUrl.clone();
  url.pathname = decision.to;
  url.search = "";
  return NextResponse.redirect(url);
}
