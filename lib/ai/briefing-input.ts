/**
 * 상담 전 브리핑 자료 모으기 (순수 함수). DB에서 읽은 행을 AI 입력과 화면 타임라인으로 바꾼다.
 * AI가 실패하면 화면은 같은 자료로 만든 타임라인만 보여 준다 (설계서 "실패 시: 타임라인만 표시").
 */
import {
  APPLICATION_STATUS,
  CHECKIN_NEED,
  CHECKIN_STAGE,
  CHECKIN_STATUS,
  JOB_CATEGORY,
} from "@/lib/codes";
import { kstDateKey } from "@/lib/datetime";
import type { BriefingPromptInput } from "./ext-prompts";

/** 최근 체크인 몇 회 (설계서 "최근 체크인 3회") */
export const BRIEFING_CHECKINS = 3;
/** 신청 이력 최대 건수 (임의 값) */
export const BRIEFING_APPLICATIONS_MAX = 10;
/** 첫 상담이면 최근 신청 몇 건 (임의 값) */
export const BRIEFING_FIRST_APPLICATIONS = 5;

export interface BriefingRows {
  /** 이 상담 이전에 마친 상담 (최신 1건) */
  lastSession: { scheduledAt: string; aiSummary: unknown } | null;
  /** 최신순 */
  checkins: {
    id: string;
    createdAt: string;
    status: string;
    stage: string | null;
    desiredJobs: string[];
    needs: string[];
  }[];
  /** 최신순 */
  applications: {
    id: string;
    appliedAt: string;
    status: string;
    programTitle: string;
  }[];
}

export type BriefingTimelineItem =
  | {
      kind: "checkin";
      key: string;
      at: string;
      status: string;
      stage: string | null;
    }
  | {
      kind: "application";
      key: string;
      at: string;
      program: string;
      status: string;
    };

export interface BriefingData {
  /** 지난 상담 시각 (UTC ISO). 첫 상담이면 null */
  since: string | null;
  lastSummary: {
    summary: string[];
    nextActions: string[];
    /** 상담사가 확인한 AI 요약이면 true ("AI가 작성" 표시) */
    aiGenerated: boolean;
  } | null;
  /** 화면 타임라인 (최신순) */
  timeline: BriefingTimelineItem[];
  prompt: BriefingPromptInput;
}

const strArr = (v: unknown): string[] =>
  Array.isArray(v)
    ? v.filter((x): x is string => typeof x === "string" && x.trim() !== "")
    : [];

function summaryOf(
  raw: unknown,
): { summary: string[]; nextActions: string[]; aiGenerated: boolean } | null {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return null;
  const o = raw as Record<string, unknown>;
  const summary = strArr(o.summary);
  const nextActions = strArr(o.next_actions);
  return summary.length + nextActions.length > 0
    ? { summary, nextActions, aiGenerated: o.ai_generated === true }
    : null;
}

export function buildBriefingData(rows: BriefingRows): BriefingData {
  const since = rows.lastSession?.scheduledAt ?? null;
  const sinceMs = since ? Date.parse(since) : null;
  const lastSummary = rows.lastSession
    ? summaryOf(rows.lastSession.aiSummary)
    : null;

  const checkins = [...rows.checkins]
    .sort((a, b) => Date.parse(b.createdAt) - Date.parse(a.createdAt))
    .slice(0, BRIEFING_CHECKINS);
  const applications = [...rows.applications]
    .sort((a, b) => Date.parse(b.appliedAt) - Date.parse(a.appliedAt))
    .filter((a) => sinceMs == null || Date.parse(a.appliedAt) >= sinceMs)
    .slice(
      0,
      sinceMs == null ? BRIEFING_FIRST_APPLICATIONS : BRIEFING_APPLICATIONS_MAX,
    );

  const label = <C extends string>(
    table: { label(code: string): string | undefined },
    code: C,
  ) => table.label(code) ?? code;

  const timeline: BriefingTimelineItem[] = [
    ...checkins.map((c): BriefingTimelineItem => ({
      kind: "checkin",
      key: `checkin:${c.id}`,
      at: c.createdAt,
      status: c.status,
      stage: c.stage,
    })),
    ...applications.map((a): BriefingTimelineItem => ({
      kind: "application",
      key: `application:${a.id}`,
      at: a.appliedAt,
      program: a.programTitle,
      status: a.status,
    })),
  ].sort((a, b) => Date.parse(b.at) - Date.parse(a.at));

  return {
    since,
    lastSummary,
    timeline,
    prompt: {
      lastCounseling: rows.lastSession
        ? {
            date: kstDateKey(rows.lastSession.scheduledAt),
            summary: lastSummary?.summary ?? [],
            nextActions: lastSummary?.nextActions ?? [],
          }
        : null,
      checkins: checkins.map((c) => ({
        date: kstDateKey(c.createdAt),
        status: label(CHECKIN_STATUS, c.status),
        stage: c.stage ? label(CHECKIN_STAGE, c.stage) : null,
        jobs: c.desiredJobs.map((j) => label(JOB_CATEGORY, j)),
        needs: c.needs.map((n) => label(CHECKIN_NEED, n)),
      })),
      applications: applications.map((a) => ({
        date: kstDateKey(a.appliedAt),
        program: a.programTitle || "-",
        status: label(APPLICATION_STATUS, a.status),
      })),
    },
  };
}
