import { StaffOpsDataError } from "@/lib/data/staff-ops";
import { t } from "@/lib/i18n";
import { rpcErrorMessage } from "@/lib/staff-ops/errors";
import { OpsNotice } from "./ui";

/** 데이터 읽기 오류를 안내 문구로 (권한 없음 등은 RPC 오류 문구 표를 쓴다) */
export function LoadError({ error }: { error: unknown }) {
  const message =
    error instanceof StaffOpsDataError
      ? error.code === "unknown" || !/^[a-z_]+$/.test(error.code)
        ? t("staff.ops.common.loadFailed")
        : rpcErrorMessage({ message: error.code })
      : t("staff.ops.common.loadFailed");
  return <OpsNotice tone="error">{message}</OpsNotice>;
}
