import type { MessageKey } from "@/lib/i18n";

export type NavItem = {
  href: string;
  labelKey: MessageKey;
  /** 이 경로들 아래에 있을 때도 활성으로 표시한다 (상세 화면 등). */
  activePrefixes?: string[];
};

/** 현재 경로가 메뉴 항목에 속하는지. */
export function isNavItemActive(pathname: string, item: NavItem): boolean {
  const prefixes = [item.href, ...(item.activePrefixes ?? [])];
  return prefixes.some((p) => pathname === p || pathname.startsWith(`${p}/`));
}
