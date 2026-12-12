"use client";

import { CircleQuestionMark } from "lucide-react";
import Link from "next/link";
import { Button } from "@/components/ui/button";
import {
  Popover,
  PopoverContent,
  PopoverTrigger,
} from "@/components/ui/popover";
import { useT } from "@/lib/i18n-client";
import type { FaqItem } from "@/lib/support/faq";

/** 물음표 버튼 + 자주 묻는 질문 몇 개. 문항은 서버(FaqPopover)가 설정값을 넣어 만든다. */
export function FaqPopoverButton({
  items,
  label: labelProp,
}: {
  items: FaqItem[];
  label?: string;
}) {
  const t = useT();
  const label = labelProp ?? t("graduate.support.help.popoverLabel");
  return (
    <Popover>
      <PopoverTrigger asChild>
        <Button
          type="button"
          variant="ghost"
          size="icon"
          className="size-11"
          aria-label={label}
          title={label}
        >
          <CircleQuestionMark aria-hidden className="size-5" />
        </Button>
      </PopoverTrigger>
      <PopoverContent align="end" className="w-80">
        <p className="mb-2 font-semibold">{label}</p>
        <dl className="flex max-h-[60dvh] flex-col gap-3 overflow-y-auto">
          {items.map((item) => (
            <div key={item.id}>
              <dt className="font-medium">{item.question}</dt>
              <dd className="mt-1 text-muted-foreground">{item.answer}</dd>
            </div>
          ))}
        </dl>
        <Link
          href="/help"
          className="mt-3 inline-block text-primary underline-offset-4 hover:underline"
        >
          {t("graduate.support.help.popoverMore")}
        </Link>
      </PopoverContent>
    </Popover>
  );
}
