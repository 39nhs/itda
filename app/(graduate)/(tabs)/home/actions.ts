"use server";

/**
 * 홈 서버 액션: 추천 카드 노출·클릭 기록 (track_recommendation → recommendations.viewed_at·clicked_at,
 * 이벤트 recommendation_viewed / recommendation_clicked). 기록이 실패해도 화면은 그대로 둔다.
 */
import { isSupabaseConfigured } from "@/lib/supabase/env";
import { createServerSupabaseClient } from "@/lib/supabase/server";

const UUID_RE =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export async function trackRecommendationAction(
  itemType: string,
  itemId: string,
  action: "viewed" | "clicked",
): Promise<void> {
  if (itemType !== "program" && itemType !== "job_posting") return;
  if (!UUID_RE.test(itemId)) return;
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
