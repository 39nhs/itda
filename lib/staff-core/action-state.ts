/**
 * 상담사 화면 서버 액션의 결과 모양 (useActionState용). 클라이언트·서버 공용.
 */
export type ActionState<T = undefined> =
  | { status: "idle" }
  | { status: "ok"; message: string; data?: T }
  | { status: "error"; message: string };

export const IDLE: ActionState<never> = { status: "idle" };
