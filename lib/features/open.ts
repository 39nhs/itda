import "server-only";
import { cache } from "react";
import { isSupabaseConfigured } from "@/lib/supabase/env";
import { createServerSupabaseClient } from "@/lib/supabase/server";
import { MENU_FEATURES, toMenuFeatures, type MenuFeature } from "./menu";

/**
 * 켜진 메뉴 기능. 한 요청에서 한 번만 읽는다. 읽지 못하면 예외를 던진다.
 * Supabase가 설정되지 않은 미리보기에서는 전부 켜진 것으로 본다.
 * `cookies()`를 읽으므로 `<Suspense>` 안에서 부른다.
 */
export const getOpenFeatures = cache(async (): Promise<MenuFeature[]> => {
  if (!isSupabaseConfigured()) return [...MENU_FEATURES];
  const supabase = await createServerSupabaseClient();
  const { data, error } = await supabase.rpc("open_menu_features");
  if (error) throw new Error(error.message);
  return toMenuFeatures(data);
});

/** 메뉴용: 읽지 못하면 스위치가 있는 항목을 숨긴다. */
export async function getMenuFeatures(): Promise<MenuFeature[]> {
  try {
    return await getOpenFeatures();
  } catch {
    return [];
  }
}
