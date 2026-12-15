import "server-only";
import type { AiPurpose } from "./client";

/**
 * 어떤 모델로 보낼지 환경변수에서 고른다 ("잇다 기능 정리와 로컬 AI 설계" 로컬 AI 구조).
 *
 * AI_PROVIDER
 *   claude : Claude API (비워 두면 이것. 키가 없으면 AI 없이 대체 결과)
 *   local  : Ollama 같은 OpenAI 호환 서버 (LOCAL_AI_BASE_URL, LOCAL_AI_MODEL)
 *   mock   : 저장해 둔 예시 결과 (lib/ai/mock.ts). APP_ENV가 local이나 preview일 때만 쓴다
 *   off    : AI를 부르지 않는다. 모르는 값도 off로 본다
 */
export type AiProvider = "claude" | "local" | "mock" | "off";

type Env = Record<string, string | undefined>;

const MOCK_ENVS = ["local", "preview"];

export const DEFAULT_LOCAL_BASE_URL = "http://127.0.0.1:11434/v1";
/** 로컬 모델의 기본 시간 제한 (임의 값). 실제 장비에서 재고 AI_TIMEOUT_MS로 맞춘다 */
export const DEFAULT_LOCAL_TIMEOUT_MS = 120_000;

export function resolveProvider(env: Env = process.env): AiProvider {
  const value = env.AI_PROVIDER?.trim().toLowerCase() ?? "";
  if (value === "" || value === "claude") return "claude";
  if (value === "local") return "local";
  // 예시가 실제 사용자에게 나가지 않게, 시연 환경이라고 적어 둔 곳에서만 켠다 (비어 있으면 끈다)
  if (value === "mock")
    return MOCK_ENVS.includes(env.APP_ENV?.trim().toLowerCase() ?? "")
      ? "mock"
      : "off";
  return "off";
}

export interface LocalAiConfig {
  baseUrl: string;
  model: string;
  apiKey: string | null;
}

/**
 * 로컬 모델 설정. 모델 이름이 없으면 null.
 * LOCAL_AI_MODEL_<용도>가 있으면 그 용도만 다른 모델로 보낸다 (예: LOCAL_AI_MODEL_NOTE_SUMMARY = 학습한 14B).
 */
export function localConfigFromEnv(
  purpose: AiPurpose,
  env: Env = process.env,
): LocalAiConfig | null {
  const model =
    env[`LOCAL_AI_MODEL_${purpose.toUpperCase()}`]?.trim() ||
    env.LOCAL_AI_MODEL?.trim();
  if (!model) return null;
  return {
    baseUrl: (env.LOCAL_AI_BASE_URL?.trim() || DEFAULT_LOCAL_BASE_URL).replace(
      /\/+$/,
      "",
    ),
    model,
    apiKey: env.LOCAL_AI_API_KEY?.trim() || null,
  };
}

/** AI_TIMEOUT_MS. 1초~10분 밖이거나 숫자가 아니면 fallback */
export function resolveTimeoutMs(
  fallback: number,
  env: Env = process.env,
): number {
  const n = Number(env.AI_TIMEOUT_MS?.trim() || Number.NaN);
  return Number.isInteger(n) && n >= 1_000 && n <= 600_000 ? n : fallback;
}
