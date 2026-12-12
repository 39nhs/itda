"use server";
/**
 * 시스템 메뉴 서버 액션 (화면은 E19 화면 작업에서 붙인다).
 * rerunJob: 관리자가 예약 작업을 다시 실행한다. 관리자 확인은 사용자 세션으로, 실행은 service role로 한다.
 */
import { createJobDeps } from "@/lib/jobs/deps";
import { rerunJobAsAdmin, type RerunResult } from "@/lib/jobs/rerun";
import { runJob } from "@/lib/jobs/run";
import { createServerSupabaseClient } from "@/lib/supabase/server";

export async function rerunJob(jobName: string): Promise<RerunResult> {
  const supabase = await createServerSupabaseClient();
  return rerunJobAsAdmin(jobName, {
    currentUserId: async () => {
      const { data } = await supabase.auth.getUser();
      return data.user?.id ?? null;
    },
    isAdmin: async () => {
      const { data, error } = await supabase.rpc("is_admin");
      return !error && data === true;
    },
    audit: async (action, target) => {
      const { error } = await supabase.rpc("log_audit", {
        p_action: action,
        p_target_id: target,
      });
      if (error) throw new Error(error.message);
    },
    run: (name, options) => runJob(name, createJobDeps(), options),
  });
}
