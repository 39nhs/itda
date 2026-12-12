/**
 * 졸업생 활동 타임라인 (설계서 "졸업생 타임라인": 체크인, 연락, 상담, 프로그램 신청·참여, 취업을 시간순).
 * 테이블마다 읽은 행을 한 목록으로 합쳐 최신순으로 정렬한다. 순수 함수.
 */
import { toDate } from "@/lib/datetime";

export type TimelineKind =
  | "checkin"
  | "contact"
  | "counseling"
  | "application"
  | "participation"
  | "employment"
  | "crisis";

interface Base<K extends TimelineKind> {
  kind: K;
  /** 고유 키 (React key) */
  key: string;
  /** UTC ISO 시각 */
  at: string;
}

export type TimelineEntry =
  | (Base<"checkin"> & { status: string; stage: string | null })
  | (Base<"contact"> & { channel: string; result: string })
  | (Base<"counseling"> & {
      sessionId: string;
      status: string;
      channel: string | null;
      kind2: string | null;
      hasNote: boolean;
    })
  | (Base<"application"> & {
      programTitle: string;
      status: string;
    })
  | (Base<"participation"> & {
      programTitle: string;
      /** confirmed(확정) completed(수료) no_show(불참) */
      status: string;
    })
  | (Base<"employment"> & {
      company: string;
      jobTitle: string | null;
      /** reported(등록) verified(확인) rejected(반려) ended(퇴사) */
      event: "reported" | "verified" | "rejected" | "ended";
    })
  | (Base<"crisis"> & { sources: string[] });

export interface TimelineInput {
  checkins?: {
    id: string;
    created_at: string;
    status: string;
    stage: string | null;
  }[];
  contacts?: {
    id: string;
    created_at: string;
    channel: string;
    result: string;
  }[];
  sessions?: {
    id: string;
    scheduled_at: string | null;
    created_at: string;
    status: string;
    channel: string | null;
    kind: string | null;
    has_note: boolean;
  }[];
  applications?: {
    id: string;
    applied_at: string;
    status: string;
    program_title: string;
  }[];
  /** application_events 중 참여 관련 상태 변경 */
  applicationEvents?: {
    id: string;
    created_at: string;
    to_status: string;
    program_title: string;
  }[];
  employments?: {
    id: string;
    created_at: string;
    company: string;
    job_title: string | null;
    verified_at: string | null;
    rejected_at: string | null;
    end_date: string | null;
  }[];
  crisisSignals?: { id: string; created_at: string; sources: string[] }[];
}

/** 참여로 보여 줄 신청 상태 변경 */
export const PARTICIPATION_STATUSES = [
  "confirmed",
  "completed",
  "no_show",
] as const;

export function buildTimeline(input: TimelineInput): TimelineEntry[] {
  const out: TimelineEntry[] = [];
  for (const c of input.checkins ?? []) {
    out.push({
      kind: "checkin",
      key: `checkin:${c.id}`,
      at: c.created_at,
      status: c.status,
      stage: c.stage,
    });
  }
  for (const c of input.contacts ?? []) {
    out.push({
      kind: "contact",
      key: `contact:${c.id}`,
      at: c.created_at,
      channel: c.channel,
      result: c.result,
    });
  }
  for (const s of input.sessions ?? []) {
    out.push({
      kind: "counseling",
      key: `counseling:${s.id}`,
      at: s.scheduled_at ?? s.created_at,
      sessionId: s.id,
      status: s.status,
      channel: s.channel,
      kind2: s.kind,
      hasNote: s.has_note,
    });
  }
  for (const a of input.applications ?? []) {
    out.push({
      kind: "application",
      key: `application:${a.id}`,
      at: a.applied_at,
      programTitle: a.program_title,
      status: a.status,
    });
  }
  for (const e of input.applicationEvents ?? []) {
    if (!(PARTICIPATION_STATUSES as readonly string[]).includes(e.to_status))
      continue;
    out.push({
      kind: "participation",
      key: `participation:${e.id}`,
      at: e.created_at,
      programTitle: e.program_title,
      status: e.to_status,
    });
  }
  for (const e of input.employments ?? []) {
    const base = { company: e.company, jobTitle: e.job_title };
    out.push({
      kind: "employment",
      key: `employment:${e.id}:reported`,
      at: e.created_at,
      event: "reported",
      ...base,
    });
    if (e.verified_at) {
      out.push({
        kind: "employment",
        key: `employment:${e.id}:verified`,
        at: e.verified_at,
        event: "verified",
        ...base,
      });
    }
    if (e.rejected_at) {
      out.push({
        kind: "employment",
        key: `employment:${e.id}:rejected`,
        at: e.rejected_at,
        event: "rejected",
        ...base,
      });
    }
    if (e.end_date) {
      // 퇴사일은 날짜만 있으므로 한국 시간 그날 0시로 본다
      out.push({
        kind: "employment",
        key: `employment:${e.id}:ended`,
        at: `${e.end_date}T00:00:00+09:00`,
        event: "ended",
        ...base,
      });
    }
  }
  for (const s of input.crisisSignals ?? []) {
    out.push({
      kind: "crisis",
      key: `crisis:${s.id}`,
      at: s.created_at,
      sources: s.sources,
    });
  }

  const time = (e: TimelineEntry) => {
    try {
      return toDate(e.at).getTime();
    } catch {
      return 0;
    }
  };
  return out.sort((a, b) => time(b) - time(a) || a.key.localeCompare(b.key));
}
