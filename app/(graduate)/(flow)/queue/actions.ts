"use server";

/**
 * 접속 대기열 (X14). 대기 화면이 poll_seconds마다 부른다.
 * 차례가 되면 통행증 쿠키를 주고, proxy가 /apply 진입 때 확인한다 (lib/ext-ops/site-gate.ts).
 */
import { cookies } from "next/headers";
import { getCurrentUser } from "@/lib/auth";
import {
  QUEUE_PASS_COOKIE,
  queuePassSecret,
  signQueuePass,
} from "@/lib/ext-ops/queue-pass";
import { createServerSupabaseClient } from "@/lib/supabase/server";

export type QueuePoll =
  | {
      ok: true;
      admitted: boolean;
      ahead: number;
      waitSeconds: number;
      pollSeconds: number;
    }
  | { ok: false; pollSeconds: number };

export async function pollQueueAction(): Promise<QueuePoll> {
  const user = await getCurrentUser();
  if (!user || !user.isActive) return { ok: false, pollSeconds: 10 };
  const supabase = await createServerSupabaseClient();
  const { data, error } = await supabase.rpc("queue_poll");
  if (error || !data) return { ok: false, pollSeconds: 10 };
  const r = data as {
    enabled: boolean;
    admitted: boolean;
    ahead: number;
    wait_seconds: number;
    poll_seconds: number;
    pass_minutes: number;
  };
  if (r.enabled && r.admitted) {
    const secret = queuePassSecret();
    if (secret) {
      const expires = Date.now() + r.pass_minutes * 60_000;
      (await cookies()).set(
        QUEUE_PASS_COOKIE,
        await signQueuePass(user.id, expires, secret),
        {
          httpOnly: true,
          secure: process.env.NODE_ENV === "production",
          sameSite: "lax",
          path: "/",
          maxAge: r.pass_minutes * 60,
        },
      );
    }
  }
  return {
    ok: true,
    admitted: r.admitted,
    ahead: r.ahead,
    waitSeconds: r.wait_seconds,
    pollSeconds: r.poll_seconds,
  };
}
