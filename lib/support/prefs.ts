/**
 * 설정 화면의 알림 수신 묶음과 선택 동의 항목 (순수 함수, 서버·클라이언트 공용).
 *
 * - notification_prefs.type은 notifications.type과 같은 이름을 쓴다 (E17 claim_due_notifications가 type으로 찾는다).
 * - 화면에서는 비슷한 알림을 한 줄로 묶어 보여 주고, 저장할 때 묶음 안의 type을 모두 같은 값으로 쓴다.
 * - 여기 type 목록은 settings `notify.graduate_pref_types`(20261216003000)와 같아야 한다 (DB 테스트가 확인).
 * - 신청·선발·상담 예약처럼 본인이 한 행동에 따른 알림은 끌 수 없다 (설계서 알림 정책).
 */

export const PREF_GROUPS = [
  {
    id: "checkinReminder",
    types: ["checkin_reminder", "checkin_reminder_resend"],
    needsConsent: true,
  },
  {
    id: "recommendation",
    types: ["recommendation_digest"],
    needsConsent: true,
  },
  { id: "completion", types: ["program_completed"], needsConsent: true },
  {
    id: "interviewCheck",
    types: ["interview_result_check"],
    needsConsent: true,
  },
  { id: "applyOpenSoon", types: ["apply_open_soon"], needsConsent: false },
  {
    id: "counselingReminder",
    types: [
      "counseling_reminder_day_before",
      "counseling_reminder_hour_before",
    ],
    needsConsent: false,
  },
] as const;

export type PrefGroup = (typeof PREF_GROUPS)[number];
export type PrefGroupId = PrefGroup["id"];

/** 연락 중단 전체 스위치 (notification_prefs.type = 'all') */
export const CONTACT_STOP_TYPE = "all";

export const PREF_TYPES: readonly string[] = PREF_GROUPS.flatMap((g) => [
  ...g.types,
]);

export type PrefsMap = Record<string, boolean>;

/** notification_prefs 행 → { type: enabled }. 행이 없는 type은 켜진 것으로 본다(기본값). */
export function toPrefsMap(
  rows: readonly { type: string; enabled: boolean }[],
): PrefsMap {
  const map: PrefsMap = {};
  for (const r of rows) map[r.type] = r.enabled;
  return map;
}

/** 묶음이 켜져 있는가: 묶음 안의 type이 하나라도 꺼져 있으면 꺼진 것으로 보여 준다. */
export function isGroupEnabled(prefs: PrefsMap, group: PrefGroup): boolean {
  return group.types.every((type) => prefs[type] !== false);
}

/** 연락 중단 상태인가 ('all'이 꺼져 있음) */
export function isContactStopped(prefs: PrefsMap): boolean {
  return prefs[CONTACT_STOP_TYPE] === false;
}

/**
 * 화면에서 고른 묶음 값 → update_notification_prefs 인자.
 * 모르는 묶음 id는 무시하고, 넘기지 않은 묶음은 바꾸지 않는다.
 */
export function groupsToPrefs(
  values: Partial<Record<string, boolean>>,
): PrefsMap {
  const out: PrefsMap = {};
  for (const group of PREF_GROUPS) {
    const v = values[group.id];
    if (typeof v !== "boolean") continue;
    for (const type of group.types) out[type] = v;
  }
  return out;
}

/** graduates.consent_optional 항목 (save_consent가 받는 키, 20261214000400) */
export const CONSENT_KEYS = [
  "notifications",
  "counselor_contact",
  "mood_share",
  "dept_share",
] as const;
export type ConsentKey = (typeof CONSENT_KEYS)[number];
export type ConsentMap = Record<ConsentKey, boolean>;

/** consent_optional(jsonb) → 네 항목이 모두 있는 객체. 없거나 boolean이 아닌 값은 false(동의 안 함). */
export function normalizeConsent(raw: unknown): ConsentMap {
  const obj =
    raw && typeof raw === "object" && !Array.isArray(raw)
      ? (raw as Record<string, unknown>)
      : {};
  const out = {} as ConsentMap;
  for (const key of CONSENT_KEYS) out[key] = obj[key] === true;
  return out;
}
