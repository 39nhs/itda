/**
 * 접속 대기열 통행증 (X14). 대기 화면에서 차례가 된 졸업생에게 주는 쿠키이고, proxy가 /apply 진입 때 확인한다.
 *
 * 모양: `<user id>.<만료 시각 ms>.<HMAC-SHA256 base64url>`. 사용자 id를 묶어 다른 사람에게 넘겨도 쓰지 못한다.
 * 비밀 값: QUEUE_PASS_SECRET (없으면 CRON_SECRET). 둘 다 없으면 개발 환경에서만 고정 값을 쓰고,
 * 운영에서는 통행증을 만들지 못한다 → proxy는 대기열을 건너뛴다(모두 막히는 것보다 낫다고 봄, 임의 판단).
 * Web Crypto만 써서 proxy와 서버 액션 어디서나 돈다.
 */

export const QUEUE_PASS_COOKIE = "itda_queue_pass";

const DEV_SECRET = "itda-dev-queue-pass";

export function queuePassSecret(
  env: Record<string, string | undefined> = process.env,
): string | null {
  const s = env.QUEUE_PASS_SECRET?.trim() || env.CRON_SECRET?.trim();
  if (s) return s;
  return env.NODE_ENV === "production" ? null : DEV_SECRET;
}

function toBase64Url(bytes: ArrayBuffer): string {
  let bin = "";
  for (const b of new Uint8Array(bytes)) bin += String.fromCharCode(b);
  return btoa(bin).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

async function hmac(secret: string, message: string): Promise<string> {
  const enc = new TextEncoder();
  const key = await crypto.subtle.importKey(
    "raw",
    enc.encode(secret),
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["sign"],
  );
  return toBase64Url(
    await crypto.subtle.sign("HMAC", key, enc.encode(message)),
  );
}

/** 통행증 만들기 */
export async function signQueuePass(
  userId: string,
  expiresAtMs: number,
  secret: string,
): Promise<string> {
  const body = `${userId}.${Math.floor(expiresAtMs)}`;
  return `${body}.${await hmac(secret, `queue-pass:${body}`)}`;
}

/** 같은 길이 문자열 비교 (시간 차로 서명을 알아내지 못하게) */
function safeEqual(a: string, b: string): boolean {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i += 1)
    diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return diff === 0;
}

/** 이 사용자의 아직 유효한 통행증인가 */
export async function verifyQueuePass(
  token: string | null | undefined,
  userId: string | null | undefined,
  nowMs: number,
  secret: string,
): Promise<boolean> {
  if (!token || !userId) return false;
  const parts = token.split(".");
  if (parts.length !== 3) return false;
  const [uid, exp, sig] = parts;
  if (uid !== userId || !/^\d+$/.test(exp) || Number(exp) <= nowMs)
    return false;
  return safeEqual(sig, await hmac(secret, `queue-pass:${uid}.${exp}`));
}
