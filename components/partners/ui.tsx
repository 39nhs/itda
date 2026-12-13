/**
 * 기업 포털·관리자 파트너 화면 공용 표시 조각 (서버·클라이언트 어디서나).
 */
import { OpsNotice } from "@/components/staff-ops/ui";
import { Badge } from "@/components/ui/badge";
import { formatKstDateTime } from "@/lib/datetime";
import { t } from "@/lib/i18n";
import type { PostingStatus, PostingSummary } from "@/lib/partners";
import { PartnerDataError } from "@/lib/partners/data";
import {
  partnerErrorMessage,
  staffPartnerErrorMessage,
} from "@/lib/partners/errors";

const STATUS_VARIANT: Record<
  PostingStatus,
  "default" | "secondary" | "outline" | "destructive"
> = {
  pending: "secondary",
  changes_requested: "destructive",
  approved: "default",
  withdrawn: "outline",
};

export function PostingStatusBadge({ status }: { status: PostingStatus }) {
  return (
    <Badge variant={STATUS_VARIANT[status]}>
      {t(`partner.status.${status}`)}
    </Badge>
  );
}

/** 데이터 읽기 오류 안내 (기업 화면은 partner.errors, 관리자 화면은 staff.partners.errors) */
export function PartnerLoadError({
  error,
  staff = false,
}: {
  error: unknown;
  staff?: boolean;
}) {
  const message =
    error instanceof PartnerDataError
      ? staff
        ? staffPartnerErrorMessage({ message: error.code })
        : partnerErrorMessage({ message: error.code })
      : t("partner.common.loadFailed");
  return <OpsNotice tone="error">{message}</OpsNotice>;
}

/** "직무 (마감 12월 31일 (목) 18:00)" — 공고 고르기 목록용 */
export function postingOptionLabel(p: PostingSummary): string {
  return t("partner.common.postingLabel", {
    title: p.job_title,
    deadline: formatKstDateTime(p.deadline),
  });
}
