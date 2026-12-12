/**
 * 서버 오류 모으기 (설계서 "시스템 유지보수 기능 > 오류 알림": 서버 오류를 오류 추적 도구로 모으고,
 * 같은 오류가 10분 안에 5번 넘게 나면 운영 담당에게 메일).
 *
 * - SENTRY_DSN이 있으면 Sentry로 보낸다(알림 규칙은 Sentry에서: docs/security.md "오류 알림").
 *   `@sentry/nextjs`를 넣지 않고 Sentry 수신 API(envelope)에 fetch로 한 건씩 보낸다 — 이유는 PR 설명.
 * - 없으면(또는 Sentry 전송이 실패하면) DB error_events에 기록한다(record_error_event, service role).
 *   DB 함수가 같은 오류(fingerprint)를 10분 창으로 세어 5번을 넘으면 운영 담당 알림(ops_error_alert)을 예약한다.
 * - 개인정보를 남기지 않도록 메시지에서 이메일·전화번호·uuid·긴 숫자를 지운다. 요청 본문·쿠키·머리는 보내지 않는다.
 * - 이 모듈의 함수는 절대 던지지 않는다(오류 보고가 원래 요청을 망치면 안 된다).
 *
 * 순수 함수 + 의존성 주입. 서버 연결은 lib/ops/report-server-error.ts, 진입점은 instrumentation.ts(onRequestError).
 */
import type { RpcClient } from "@/lib/security/rpc";

export type ErrorContext = {
  /** 어디서 났나. 예: "render /staff/system", "action", "route /api/cron/[job]" */
  source: string;
  /** 요청 경로 (쿼리는 빼고 쓴다) */
  path?: string;
  method?: string;
  /** Next.js digest 등 */
  digest?: string;
};

export type NormalizedError = {
  name: string;
  message: string;
  source: string;
  path: string | null;
  stack: string | null;
};

export type ReportDeps = {
  sentryDsn?: string | null;
  environment?: string | null;
  release?: string | null;
  fetch?: typeof fetch;
  /** service role RPC 클라이언트를 만든다 (DB 기록용). 없으면 DB 기록을 건너뛴다 */
  rpc?: () => RpcClient | null;
  /** 콘솔 대신 쓸 기록기 (테스트) */
  log?: (message: string) => void;
  now?: () => Date;
};

export type ReportResult = {
  via: "sentry" | "internal" | "skipped" | "failed";
  fingerprint?: string;
  alerted?: boolean;
};

const UUID = /[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/gi;
const EMAIL = /[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}/gi;
const PHONE = /(?:\+?82[-\s]?)?0\d{1,2}[-\s.]?\d{3,4}[-\s.]?\d{4}/g;
const LONG_NUMBER = /\d{4,}/g;
const HEX_ID = /\b[0-9a-f]{16,}\b/gi;

/** 메시지·경로에서 개인정보가 될 만한 값을 자리표시자로 바꾼다. 같은 종류의 오류가 같은 문자열이 되게 한다. */
export function scrubText(text: string, max = 500): string {
  return text
    .replace(EMAIL, "<email>")
    .replace(UUID, "<uuid>")
    .replace(PHONE, "<phone>")
    .replace(HEX_ID, "<hex>")
    .replace(LONG_NUMBER, "<n>")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, max);
}

/** Next.js가 흐름 제어로 던지는 것(redirect, notFound, 동적 렌더링 신호)은 오류가 아니다 */
export function isControlFlowError(err: unknown): boolean {
  const digest =
    err && typeof err === "object" && "digest" in err
      ? String((err as { digest: unknown }).digest)
      : "";
  const message = err instanceof Error ? err.message : "";
  return [
    "NEXT_REDIRECT",
    "NEXT_NOT_FOUND",
    "NEXT_HTTP_ERROR_FALLBACK",
    "DYNAMIC_SERVER_USAGE",
    "BAILOUT_TO_CLIENT_SIDE_RENDERING",
    "NEXT_PRERENDER_INTERRUPTED",
    "HANGING_PROMISE_REJECTION",
  ].some((k) => digest.startsWith(k) || message.startsWith(k));
}

export function normalizeError(
  err: unknown,
  ctx: ErrorContext,
): NormalizedError {
  const e = err instanceof Error ? err : null;
  const raw =
    e?.message ??
    (typeof err === "string"
      ? err
      : (() => {
          try {
            return JSON.stringify(err) ?? String(err);
          } catch {
            return String(err);
          }
        })());
  const path = ctx.path ? scrubText(ctx.path.split(/[?#]/, 1)[0], 200) : null;
  return {
    name: (e?.name || "Error").slice(0, 100),
    message: scrubText(raw || "(no message)"),
    source: scrubText(ctx.source || "server", 200) || "server",
    path,
    stack: e?.stack ? scrubText(e.stack, 4000) : null,
  };
}

async function sha256Hex(text: string): Promise<string> {
  const buf = await crypto.subtle.digest(
    "SHA-256",
    new TextEncoder().encode(text),
  );
  return Array.from(new Uint8Array(buf), (b) =>
    b.toString(16).padStart(2, "0"),
  ).join("");
}

/** 같은 오류 = 같은 (이름, 정리한 메시지, 발생 위치). 32자리 hex */
export async function errorFingerprint(n: NormalizedError): Promise<string> {
  return (await sha256Hex(`${n.name}\n${n.message}\n${n.source}`)).slice(0, 32);
}

export type SentryDsn = { endpoint: string; publicKey: string; dsn: string };

/** https://<공개 키>@<호스트>[/<경로>]/<프로젝트 id> → envelope 수신 주소. 형식이 틀리면 null */
export function parseSentryDsn(
  dsn: string | null | undefined,
): SentryDsn | null {
  if (!dsn) return null;
  try {
    const u = new URL(dsn);
    if (u.protocol !== "https:" && u.protocol !== "http:") return null;
    const publicKey = decodeURIComponent(u.username);
    const parts = u.pathname.split("/").filter(Boolean);
    const projectId = parts.pop();
    if (!publicKey || !projectId || !/^\d+$/.test(projectId)) return null;
    const prefix = parts.length ? `/${parts.join("/")}` : "";
    return {
      endpoint: `${u.protocol}//${u.host}${prefix}/api/${projectId}/envelope/`,
      publicKey,
      dsn,
    };
  } catch {
    return null;
  }
}

/** Sentry envelope 본문 (머리 줄, 항목 머리 줄, 이벤트 JSON) */
export function buildSentryEnvelope(
  n: NormalizedError,
  meta: {
    eventId: string;
    fingerprint: string;
    dsn: string;
    timestamp: Date;
    environment?: string | null;
    release?: string | null;
    method?: string;
  },
): string {
  const event = {
    event_id: meta.eventId,
    timestamp: meta.timestamp.getTime() / 1000,
    platform: "node",
    level: "error",
    logger: "itda.server",
    environment: meta.environment || undefined,
    release: meta.release || undefined,
    fingerprint: [meta.fingerprint],
    tags: { source: n.source, ...(meta.method ? { method: meta.method } : {}) },
    transaction: n.path ?? undefined,
    exception: { values: [{ type: n.name, value: n.message }] },
    extra: n.stack ? { stack: n.stack } : undefined,
  };
  const header = {
    event_id: meta.eventId,
    sent_at: meta.timestamp.toISOString(),
    dsn: meta.dsn,
  };
  const payload = JSON.stringify(event);
  return `${JSON.stringify(header)}\n${JSON.stringify({ type: "event", content_type: "application/json" })}\n${payload}\n`;
}

function newEventId(): string {
  return crypto.randomUUID().replace(/-/g, "");
}

async function sendToSentry(
  dsn: SentryDsn,
  n: NormalizedError,
  fingerprint: string,
  ctx: ErrorContext,
  deps: ReportDeps,
): Promise<boolean> {
  const doFetch = deps.fetch ?? fetch;
  const body = buildSentryEnvelope(n, {
    eventId: newEventId(),
    fingerprint,
    dsn: dsn.dsn,
    timestamp: deps.now?.() ?? new Date(),
    environment: deps.environment,
    release: deps.release,
    method: ctx.method,
  });
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 3000);
  try {
    const res = await doFetch(dsn.endpoint, {
      method: "POST",
      headers: {
        "content-type": "application/x-sentry-envelope",
        "x-sentry-auth": `Sentry sentry_version=7, sentry_key=${dsn.publicKey}, sentry_client=itda-server/1.0`,
      },
      body,
      signal: controller.signal,
    });
    return res.ok;
  } catch {
    return false;
  } finally {
    clearTimeout(timer);
  }
}

/** 서버 오류 한 건 보고. 던지지 않는다. */
export async function reportServerError(
  err: unknown,
  ctx: ErrorContext,
  deps: ReportDeps = {},
): Promise<ReportResult> {
  const log = deps.log ?? ((m: string) => console.error(m));
  try {
    if (isControlFlowError(err)) return { via: "skipped" };
    const n = normalizeError(err, ctx);
    const fingerprint = await errorFingerprint(n);

    const dsn = parseSentryDsn(deps.sentryDsn);
    if (dsn && (await sendToSentry(dsn, n, fingerprint, ctx, deps))) {
      return { via: "sentry", fingerprint };
    }

    const client = deps.rpc?.() ?? null;
    if (!client) return { via: "skipped", fingerprint };
    const { data, error } = await client.rpc("record_error_event", {
      p_fingerprint: fingerprint,
      p_source: n.source,
      p_message: n.message,
      p_detail: {
        name: n.name,
        path: n.path,
        method: ctx.method ?? null,
        digest: ctx.digest ?? null,
        environment: deps.environment ?? null,
      },
    });
    if (error) {
      log(`[error-report] record_error_event 실패: ${error.message}`);
      return { via: "failed", fingerprint };
    }
    const alerted =
      !!data && typeof data === "object" && "alerted" in data
        ? (data as { alerted: unknown }).alerted === true
        : false;
    return { via: "internal", fingerprint, alerted };
  } catch (e) {
    log(
      `[error-report] 보고 실패: ${e instanceof Error ? e.message : String(e)}`,
    );
    return { via: "failed" };
  }
}
