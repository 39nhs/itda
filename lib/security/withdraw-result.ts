import type { MessageKey } from "@/lib/i18n";
import type { DeleteAccountResult } from "./delete-account";

/**
 * 탈퇴 실패 → 화면 문구. 개인 정보 파기(rpc)까지 끝났는데 파일·로그인 계정 정리가 남은 경우는
 * 다시 누르면 이어서 하므로 따로 안내한다.
 */
export function withdrawErrorKey(
  r: Extract<DeleteAccountResult, { ok: false }>,
): MessageKey {
  if (r.step !== "rpc")
    return "graduate.support.settings.withdraw.errors.partial";
  if (r.code === "rate_limited")
    return "graduate.support.settings.withdraw.errors.tooMany";
  if (r.code === "not_authenticated")
    return "graduate.support.errors.not_authenticated";
  if (r.code === "forbidden") return "graduate.support.errors.forbidden";
  return "graduate.support.settings.withdraw.errors.failed";
}
