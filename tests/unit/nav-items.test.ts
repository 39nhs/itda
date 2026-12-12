import { describe, expect, it } from "vitest";
import { isNavItemActive } from "@/components/layout/nav-items";

describe("메뉴 활성 표시", () => {
  const programs = {
    href: "/programs",
    labelKey: "graduate.nav.programs" as const,
    activePrefixes: ["/apply"],
  };

  it("같은 경로와 하위 경로에서 활성", () => {
    expect(isNavItemActive("/programs", programs)).toBe(true);
    expect(isNavItemActive("/programs/abc", programs)).toBe(true);
    expect(isNavItemActive("/apply", programs)).toBe(true);
  });

  it("이름만 비슷한 경로에서는 활성이 아님", () => {
    expect(isNavItemActive("/programsx", programs)).toBe(false);
    expect(isNavItemActive("/home", programs)).toBe(false);
  });
});
