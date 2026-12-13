/**
 * 화상 링크 도우미 (설계서 "일정: 멘티 선택 → 화상 링크 자동 발급").
 *
 * 실제 화상 서비스와는 연동하지 않는다. 관리자가 settings `mentoring.video_link_template`에 링크 형식을 정하면
 * 멘티가 시간을 고를 때 DB(public.choose_mentor_slot → public.mentoring_fill_video_link)가 같은 규칙으로 링크를 만든다.
 * 나중에 화상 서비스 API로 회의를 만들게 되면 VideoLinkProvider를 구현해 서버에서 바꿔 끼운다.
 *
 * 형식 규칙 (DB와 같다, tests/db/ext-mentoring.test.ts가 비교):
 * - 앞뒤 빈칸을 지운 값이 `https://`로 시작하고 공백이 없으며 `{code}`가 있어야 한다. 아니면 링크를 만들지 않는다(null).
 * - `{code}`는 대화마다 새로 만든 값, `{session}`은 대화(mentor_sessions) id로 바꾼다.
 */

export interface VideoLinkProvider {
  /** 대화 하나의 화상 링크. 만들 수 없으면 null (팀이 따로 안내) */
  create(input: { sessionId: string; code: string }): Promise<string | null>;
}

const TEMPLATE_RE = /^https:\/\/\S+$/;

/** DB btrim과 같이 앞뒤 빈칸(스페이스)만 지운다 */
function trimSpaces(s: string): string {
  return s.replace(/^ +| +$/g, "");
}

export function isValidVideoLinkTemplate(template: string): boolean {
  const t = trimSpaces(template);
  return TEMPLATE_RE.test(t) && t.includes("{code}");
}

export function fillVideoLinkTemplate(
  template: string | null | undefined,
  code: string,
  sessionId: string,
): string | null {
  if (template === null || template === undefined) return null;
  if (!isValidVideoLinkTemplate(template)) return null;
  return trimSpaces(template)
    .replaceAll("{code}", code)
    .replaceAll("{session}", sessionId);
}

/** 설정된 형식으로 링크를 만드는 기본 구현 */
export function templateVideoLinkProvider(
  template: string | null,
): VideoLinkProvider {
  return {
    create: async ({ sessionId, code }) =>
      fillVideoLinkTemplate(template, code, sessionId),
  };
}
