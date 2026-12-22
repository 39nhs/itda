"use server";

/**
 * 홈 서버 액션: 추천 카드 노출·클릭 기록 (track_recommendation → recommendations.viewed_at·clicked_at,
 * 이벤트 recommendation_viewed / recommendation_clicked). 기록이 실패해도 화면은 그대로 둔다.
 * 추천 "관심 없어요"는 dismiss_recommendation (그 추천을 빼고 같은 유형 점수를 낮춘 뒤 다시 고른다).
 */
import { revalidatePath } from "next/cache";
import { isSupabaseConfigured } from "@/lib/supabase/env";
import { createServerSupabaseClient } from "@/lib/supabase/server";

const UUID_RE =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** 화면에서 온 추천 종류·id가 맞는 모양인가 */
function isRecommendationRef(itemType: unknown, itemId: unknown): boolean {
  return (
    (itemType === "program" || itemType === "job_posting") &&
    typeof itemId === "string" &&
    UUID_RE.test(itemId)
  );
}

/** "관심 없어요". 같은 요청을 두 번 보내도 결과가 같다 (RPC가 처음 시각을 지킨다). */
export async function dismissRecommendationAction(
  itemType: string,
  itemId: string,
): Promise<{ ok: boolean }> {
  if (!isRecommendationRef(itemType, itemId)) return { ok: false };
  if (!isSupabaseConfigured()) return { ok: false };
  const supabase = await createServerSupabaseClient();
  const { error } = await supabase.rpc("dismiss_recommendation", {
    p_item_type: itemType,
    p_item_id: itemId,
  });
  if (error) {
    console.error("[home] dismiss_recommendation 실패", error.message);
    return { ok: false };
  }
  revalidatePath("/home");
  return { ok: true };
}

export async function trackRecommendationAction(
  itemType: string,
  itemId: string,
  action: "viewed" | "clicked",
): Promise<void> {
  if (!isRecommendationRef(itemType, itemId)) return;
  if (action !== "viewed" && action !== "clicked") return;
  if (!isSupabaseConfigured()) return;
  const supabase = await createServerSupabaseClient();
  try {
    await supabase.rpc("track_recommendation", {
      p_item_type: itemType,
      p_item_id: itemId,
      p_action: action,
    });
  } catch {
    // 무시: 효과 측정 기록이 사용자 흐름을 막지 않게
  }
}
