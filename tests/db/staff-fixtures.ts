import type { TestDb } from "./harness";

/** 상담사·관리자 백엔드(E10·E13·E16·E26) 테스트 도우미. 데이터는 모두 가상이다. */

// eslint-disable-next-line @typescript-eslint/no-explicit-any
export type Json = Record<string, any>;

/** 로그인한 사용자로 jsonb를 돌려주는 RPC를 부른다. 예: call(t, uid, "book_counseling($1, $2)", [slot, "phone"]) */
export async function call(
  t: TestDb,
  uid: string,
  expr: string,
  params: unknown[] = [],
): Promise<Json> {
  const [row] = await t.asUser<{ r: Json }>(
    uid,
    `select public.${expr} as r`,
    params,
  );
  return row.r;
}

/** 지금부터 hours시간 뒤에 시작하는 30분 슬롯을 만든다 */
export async function makeSlot(
  t: TestDb,
  counselorId: string,
  hours: number,
  channel: string | null = "phone",
): Promise<string> {
  const [{ id }] = await t.sql<{ id: string }>(
    `insert into public.counselor_slots (counselor_id, starts_at, ends_at, channel)
     values ($1, now() + make_interval(mins => $2), now() + make_interval(mins => $2 + 30), $3)
     returning id`,
    [counselorId, Math.round(hours * 60), channel],
  );
  return id;
}

export async function notificationsOf(t: TestDb, userId: string, type: string) {
  return t.sql<{
    target_id: string;
    payload: Json;
    status: string;
    scheduled_at: Date;
  }>(
    `select target_id, payload, status, scheduled_at from public.notifications
     where user_id = $1 and type = $2 order by created_at`,
    [userId, type],
  );
}
