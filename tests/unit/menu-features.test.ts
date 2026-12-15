import { existsSync, readFileSync } from "node:fs";
import { describe, expect, it, vi } from "vitest";

vi.mock("next/navigation", () => ({ usePathname: () => "/staff/dashboard" }));

import { staffNavItemsFor } from "@/components/layout/staff-sidebar-nav";
import {
  MENU_FEATURES,
  toMenuFeatures,
  visibleItems,
} from "@/lib/features/menu";

const hrefs = (items: { href: string }[]) => items.map((i) => i.href);

describe("메뉴 기능 스위치", () => {
  it("꺼진 기능은 관리자 메뉴에 없다", () => {
    const closed = hrefs(staffNavItemsFor("admin", []));
    for (const href of [
      "/staff/groups",
      "/staff/mentoring",
      "/staff/partners",
      "/staff/integrations",
      "/staff/outcome-report",
    ])
      expect(closed).not.toContain(href);
    expect(closed).toContain("/staff/dashboard");
    expect(closed).toContain("/staff/system");
  });

  it("켜면 그 역할에게만 보인다", () => {
    expect(hrefs(staffNavItemsFor("admin", ["partners"]))).toContain(
      "/staff/partners",
    );
    expect(hrefs(staffNavItemsFor("counselor", ["partners"]))).not.toContain(
      "/staff/partners",
    );
  });

  it("스위치가 없는 항목은 늘 보인다", () => {
    const items = [{ id: 1 }, { id: 2, feature: "mentoring" as const }];
    expect(visibleItems(items, [])).toEqual([{ id: 1 }]);
    expect(visibleItems(items, ["mentoring"])).toHaveLength(2);
  });

  it("모르는 값은 버린다", () => {
    expect(toMenuFeatures(["partners", "x"])).toEqual(["partners"]);
    expect(toMenuFeatures(null)).toEqual([]);
  });

  it.each([
    ["(graduate)/(tabs)/groups", "study_groups"],
    ["(graduate)/(tabs)/mentoring", "mentoring"],
    ["(graduate)/(flow)/mentoring", "mentoring"],
    ["(staff)/staff/groups", "study_groups"],
    ["(staff)/staff/mentoring", "mentoring"],
    ["(staff)/staff/partners", "partners"],
    ["(staff)/staff/integrations", "integrations_page"],
    ["(staff)/staff/outcome-report", "outcome_report"],
    ["(partner)/partner", "partners"],
  ])("app/%s 는 %s 스위치로 감싸져 있다", (dir, feature) => {
    const file = `app/${dir}/layout.tsx`;
    expect(existsSync(file)).toBe(true);
    expect(readFileSync(file, "utf8")).toContain(`feature="${feature}"`);
    expect(MENU_FEATURES).toContain(feature);
  });
});
