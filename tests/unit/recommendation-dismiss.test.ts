import { beforeEach, describe, expect, it, vi } from "vitest";

const { rpc, revalidatePath, configured } = vi.hoisted(() => ({
  rpc: vi.fn(),
  revalidatePath: vi.fn(),
  configured: vi.fn(() => true),
}));
vi.mock("next/cache", () => ({ revalidatePath }));
vi.mock("@/lib/supabase/env", () => ({ isSupabaseConfigured: configured }));
vi.mock("@/lib/supabase/server", () => ({
  createServerSupabaseClient: async () => ({ rpc }),
}));

import { dismissRecommendationAction } from "@/app/(graduate)/(tabs)/home/actions";

const ID = "30000000-0000-4000-8000-000000000001";

describe('추천 "관심 없어요" (dismissRecommendationAction)', () => {
  beforeEach(() => {
    rpc.mockReset().mockResolvedValue({ data: {}, error: null });
    revalidatePath.mockReset();
    configured.mockReturnValue(true);
  });

  it("dismiss_recommendation을 부르고 홈을 새로 그린다", async () => {
    expect(await dismissRecommendationAction("program", ID)).toEqual({
      ok: true,
    });
    expect(rpc).toHaveBeenCalledWith("dismiss_recommendation", {
      p_item_type: "program",
      p_item_id: ID,
    });
    expect(revalidatePath).toHaveBeenCalledWith("/home");
  });

  it("종류나 id가 이상하면 DB를 부르지 않는다", async () => {
    for (const [type, id] of [
      ["users", ID],
      ["program", "1' or '1'='1"],
      ["job_posting", ""],
    ])
      expect(await dismissRecommendationAction(type, id)).toEqual({
        ok: false,
      });
    expect(rpc).not.toHaveBeenCalled();
  });

  it("DB가 거절하면 실패를 알리고 화면은 그대로 둔다", async () => {
    vi.spyOn(console, "error").mockImplementation(() => undefined);
    rpc.mockResolvedValue({ data: null, error: { message: "not_found" } });
    expect(await dismissRecommendationAction("program", ID)).toEqual({
      ok: false,
    });
    expect(revalidatePath).not.toHaveBeenCalled();
  });
});
