"use server";

import { redirect } from "next/navigation";
import { isSupabaseConfigured } from "@/lib/supabase/env";
import { createServerSupabaseClient } from "@/lib/supabase/server";

/** 이 기기에서만 로그아웃하고 로그인 화면으로 보낸다. 이미 로그아웃했어도 결과가 같다. */
export async function signOutHere(): Promise<void> {
  if (isSupabaseConfigured()) {
    const supabase = await createServerSupabaseClient();
    await supabase.auth.signOut({ scope: "local" });
  }
  redirect("/login");
}
