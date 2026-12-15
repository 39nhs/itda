import type { MessageKey } from "@/lib/i18n";
import type { DeleteAccountResult } from "./delete-account";

/** 탈퇴 실패 → 화면 문구. 실패는 아무것도 지우지 못한 경우뿐이다(파기 뒤의 정리는 예약 작업이 맡는다). */
export function withdrawErrorKey(
  r: Extract<DeleteAccountResult, { ok: false }>,
): MessageKey {
  if (r.code === "rate_limited")
    return "graduate.support.settings.withdraw.errors.tooMany";
  if (r.code === "not_authenticated")
    return "graduate.support.errors.not_authenticated";
  if (r.code === "forbidden") return "graduate.support.errors.forbidden";
  return "graduate.support.settings.withdraw.errors.failed";
}
