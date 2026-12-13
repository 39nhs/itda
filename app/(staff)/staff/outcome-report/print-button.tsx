"use client";

import { Printer } from "lucide-react";
import { Button } from "@/components/ui/button";

/** 브라우저 인쇄 대화상자를 연다 (PDF로 저장도 여기서). 인쇄물에는 보이지 않는다 */
export function PrintButton({ label }: { label: string }) {
  return (
    <Button
      type="button"
      variant="outline"
      className="print:hidden"
      onClick={() => window.print()}
    >
      <Printer aria-hidden className="size-4" />
      {label}
    </Button>
  );
}
