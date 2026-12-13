import { connection } from "next/server";
import { getRuleNumbers } from "@/lib/data/support";
import { getT } from "@/lib/i18n-server";
import { buildFaqItems, FAQ_IDS, type FaqId } from "@/lib/support/faq";
import { FaqPopoverButton } from "./faq-popover-client";

/** 신청 화면에 기본으로 보여 줄 문항 */
export const APPLY_FAQ_IDS: readonly FaqId[] = [
  "ratio",
  "selectionTypes",
  "selectiveLimit",
  "selected",
  "waitlist",
  "cancel",
];

/**
 * 신청 화면 등의 물음표 버튼 (설계서 "졸업생 FAQ": 도움말 페이지와 신청 화면의 물음표 버튼).
 * 숫자(48시간, 3개, 3일)는 규칙 설정값에서 읽어 넣는다.
 *
 * 요청마다 설정값을 읽으므로 `<Suspense>` 안에 둔다:
 *   <Suspense fallback={null}><FaqPopover ids={["ratio", "selectionTypes"]} /></Suspense>
 */
export async function FaqPopover({
  ids = APPLY_FAQ_IDS,
  label,
}: {
  ids?: readonly FaqId[];
  label?: string;
}) {
  await connection();
  const t = await getT();
  const rules = await getRuleNumbers();
  const items = buildFaqItems(
    rules,
    ids.filter((id) => FAQ_IDS.includes(id)),
    t,
  );
  return <FaqPopoverButton items={items} label={label} />;
}
