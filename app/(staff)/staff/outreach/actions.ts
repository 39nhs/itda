"use server";

import { refresh } from "next/cache";
import { t } from "@/lib/i18n";
import type { ActionState } from "@/lib/staff-core/action-state";
import {
  isOutreachTemplateKey,
  parseOutreachFilter,
  type OutreachFilter,
} from "@/lib/staff-core/outreach";
import { callRpc, errorState, isUuid } from "@/lib/staff-core/rpc";

export interface OutreachPreview {
  filter: OutreachFilter;
  total: number;
  recipientCount: number;
  recipients: { id: string; name: string | null }[];
  excluded: {
    closed: number;
    contact_refused: number;
    no_consent: number;
    no_email: number;
  };
}

type PreviewRow = {
  total: number;
  recipient_count: number;
  recipients: { graduate_id: string; name: string | null }[];
  excluded: OutreachPreview["excluded"];
};

/** 대상 확인 (preview_bulk_message): 담당 졸업생 중 필터에 맞는 사람과 제외 사유 */
export async function previewOutreachAction(input: {
  statuses: string[];
  levels: string[];
  noResponseDays: string;
}): Promise<ActionState<OutreachPreview>> {
  const filter = parseOutreachFilter(input);
  const r = await callRpc<PreviewRow>("preview_bulk_message", {
    p_filter: filter,
  });
  if (!r.ok) return errorState(r.error);
  const d = r.data;
  return {
    status: "ok",
    message: t("staff.core.outreach.preview.title", {
      total: d.total,
      count: d.recipient_count,
    }),
    data: {
      filter,
      total: d.total,
      recipientCount: d.recipient_count,
      recipients: (d.recipients ?? []).map((x) => ({
        id: x.graduate_id,
        name: x.name,
      })),
      excluded: d.excluded,
    },
  };
}

/**
 * 일괄 연락 보내기 (send_bulk_message): 알림 예약(type bulk_message). batchId가 같으면 다시 보내도
 * 새로 예약하지 않는다(멱등). 야간 금지·하루 한도·연락 중단은 발송기가 다시 확인한다.
 */
export async function sendOutreachAction(input: {
  filter: OutreachFilter;
  template: string;
  subject: string;
  body: string;
  batchId: string;
}): Promise<ActionState<{ recipientCount: number; duplicate: boolean }>> {
  const filter = parseOutreachFilter({
    statuses: input.filter.statuses,
    levels: input.filter.levels,
    noResponseDays:
      input.filter.no_response_days === null
        ? ""
        : String(input.filter.no_response_days),
  });
  if (!isOutreachTemplateKey(input.template) || !isUuid(input.batchId)) {
    return errorState({ code: "invalid_input", detail: "template" });
  }
  const r = await callRpc<{ recipient_count: number; duplicate: boolean }>(
    "send_bulk_message",
    {
      p_filter: filter,
      p_template: {
        key: input.template,
        subject: input.subject.trim(),
        body: input.body.trim(),
      },
      p_batch_id: input.batchId,
    },
  );
  if (!r.ok) return errorState(r.error);
  refresh();
  return {
    status: "ok",
    message: r.data.duplicate
      ? t("staff.core.outreach.send.duplicate")
      : t("staff.core.outreach.send.sent", { count: r.data.recipient_count }),
    data: {
      recipientCount: r.data.recipient_count,
      duplicate: r.data.duplicate,
    },
  };
}
