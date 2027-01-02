/**
 * Resend 메일 발송기 (REST API를 fetch로 직접 부른다. 테스트는 fetch를 가짜로 바꾼다).
 *
 * - RESEND_API_KEY가 없으면 보내지 않고 { status: "skipped", reason: "no_api_key" }.
 * - APP_ENV가 production이 아니면(로컬·미리보기·staging) 실제 받는 사람 대신 NOTIFY_TEST_RECIPIENT(팀 주소)로만 보낸다.
 *   팀 주소가 없으면 보내지 않는다 (skipped, no_test_recipient). 계획서 "테스트 환경: 팀 주소로만".
 * - 예외를 던지지 않는다. 실패는 { status: "failed", permanent } 로 돌려준다.
 *   permanent = 받는 주소 문제(반송으로 기록, 재시도 안 함). 아니면 일시 실패(다음 회차에 재시도).
 * - Idempotency-Key로 알림 id를 보내, 같은 알림을 다시 보내도 Resend가 한 번만 발송한다(24시간).
 */

export const RESEND_ENDPOINT = "https://api.resend.com/emails";

export interface EmailMessage {
  to: string;
  subject: string;
  text: string;
  html: string;
  /** 알림 id 등. 같은 키로 다시 보내면 Resend가 중복 발송하지 않는다. */
  idempotencyKey?: string;
}

export type SendResult =
  | { status: "sent"; providerId: string | null }
  | { status: "skipped"; reason: string }
  | { status: "failed"; reason: string; permanent: boolean };

export interface EmailSender {
  send(message: EmailMessage): Promise<SendResult>;
}

export interface SenderConfig {
  apiKey?: string | null;
  from: string;
  /** local / preview / production. production이 아니면 testRecipient로만 보낸다. */
  appEnv: string;
  testRecipient?: string | null;
  timeoutMs?: number;
  fetch?: typeof fetch;
}

/** Resend가 테스트 발신 주소로 제공하는 주소. 발신 도메인(계획서 결정 항목)이 정해지면 NOTIFY_FROM으로 바꾼다. */
export const DEFAULT_FROM = "잇다 <onboarding@resend.dev>";

export function senderConfigFromEnv(
  env: Record<string, string | undefined> = process.env,
): SenderConfig {
  return {
    apiKey: env.RESEND_API_KEY?.trim() || null,
    from: env.NOTIFY_FROM?.trim() || DEFAULT_FROM,
    appEnv: env.APP_ENV?.trim() || "local",
    testRecipient: env.NOTIFY_TEST_RECIPIENT?.trim() || null,
  };
}

/** 발송 한도(초당·하루)에 걸렸는가. 알림 잘못이 아니므로 실패로 세지 않고 다음 회차에 다시 보낸다 */
export function isRateLimited(result: SendResult): boolean {
  return result.status === "failed" && result.reason.startsWith("http_429");
}

export function isProduction(appEnv: string): boolean {
  return appEnv === "production";
}

type ResendError = { name?: string; message?: string; statusCode?: number };

/** 받는 주소가 잘못돼 다시 보내도 소용없는 오류인지. Resend는 이때 422 validation_error와 `to` 관련 메시지를 준다. */
export function isRecipientError(status: number, err: ResendError): boolean {
  if (status !== 422 && status !== 400) return false;
  const msg = `${err.name ?? ""} ${err.message ?? ""}`;
  return /\bto\b|recipient|email address/i.test(msg);
}

export function createResendSender(config: SenderConfig): EmailSender {
  const doFetch = config.fetch ?? fetch;
  const timeoutMs = config.timeoutMs ?? 10_000;

  return {
    async send(message) {
      const apiKey = config.apiKey?.trim();
      if (!apiKey) return { status: "skipped", reason: "no_api_key" };

      let to = message.to;
      let subject = message.subject;
      if (!isProduction(config.appEnv)) {
        const test = config.testRecipient?.trim();
        if (!test) return { status: "skipped", reason: "no_test_recipient" };
        to = test;
        subject = `[테스트·${config.appEnv}] ${subject}`;
      }

      const headers: Record<string, string> = {
        Authorization: `Bearer ${apiKey}`,
        "Content-Type": "application/json",
      };
      if (message.idempotencyKey)
        headers["Idempotency-Key"] = message.idempotencyKey.slice(0, 256);

      let res: Response;
      try {
        res = await doFetch(RESEND_ENDPOINT, {
          method: "POST",
          headers,
          body: JSON.stringify({
            from: config.from,
            to: [to],
            subject,
            text: message.text,
            html: message.html,
          }),
          signal: AbortSignal.timeout(timeoutMs),
        });
      } catch (error) {
        const timedOut =
          error instanceof Error &&
          (error.name === "TimeoutError" || error.name === "AbortError");
        return {
          status: "failed",
          reason: timedOut ? "timeout" : "network_error",
          permanent: false,
        };
      }

      let body: unknown = null;
      try {
        body = await res.json();
      } catch {
        body = null;
      }

      if (res.ok) {
        const id =
          body && typeof body === "object" && "id" in body
            ? String((body as { id: unknown }).id)
            : null;
        return { status: "sent", providerId: id };
      }

      const err = (body && typeof body === "object" ? body : {}) as ResendError;
      const reason = `http_${res.status}${err.name ? `:${err.name}` : ""}`;
      return {
        status: "failed",
        reason,
        permanent: isRecipientError(res.status, err),
      };
    },
  };
}
