/**
 * 그룹·동기부여 RPC 오류 → 졸업생 화면 문구. 서버 액션과 단위 테스트가 함께 쓴다.
 * DB 함수는 `raise exception '<코드>' using detail = ...` 모양이고, supabase-js에서는 message = 코드, details = DETAIL이다.
 */
import { t, type MessageKey } from "@/lib/i18n";
import { communityErrorCode } from "./index";

const FIELD_KEYS: Record<string, MessageKey> = {
  name: "graduate.community.errors.field.name",
  capacity: "graduate.community.errors.field.capacity",
  kind: "graduate.community.errors.field.kind",
  visibility: "graduate.community.errors.field.visibility",
  description: "graduate.community.errors.field.description",
  messenger_url: "graduate.community.errors.field.messenger_url",
  nickname: "graduate.community.errors.field.nickname",
  progress: "graduate.community.errors.field.progress",
  count: "graduate.community.errors.field.count",
  custom: "graduate.community.errors.field.custom",
  code: "graduate.community.errors.field.code",
};

function detailOf(error: unknown): string {
  if (!error || typeof error !== "object") return "";
  const d =
    (error as { details?: unknown }).details ??
    (error as { detail?: unknown }).detail;
  return typeof d === "string" ? d.trim() : "";
}

/** 오류를 문구로. goalMax는 "할 일 1~{max}개" 문구에 넣는다 */
export function communityErrorMessage(error: unknown, goalMax = 3): string {
  const code = communityErrorCode(error);
  const detail = detailOf(error);
  switch (code) {
    case "invalid_input": {
      const key = FIELD_KEYS[detail];
      return key
        ? t(key, { max: goalMax })
        : t("graduate.community.errors.invalid_input");
    }
    case "forbidden":
      return detail === "approval"
        ? t("graduate.community.errors.forbidden_approval")
        : t("graduate.community.errors.forbidden");
    case "group_limit":
      return t("graduate.community.errors.group_limit", {
        limit: /^\d+$/.test(detail) ? detail : "3",
      });
    case "unknown":
      return t("graduate.community.errors.unknown");
    default:
      return t(`graduate.community.errors.${code}`);
  }
}
