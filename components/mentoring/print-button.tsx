"use client";

import { Button } from "@/components/ui/button";

/** 인쇄 대화상자를 연다 (인쇄할 때는 숨김) */
export function PrintButton({ label }: { label: string }) {
  return (
    <Button
      type="button"
      size="lg"
      className="h-11 print:hidden"
      onClick={() => window.print()}
    >
      {label}
    </Button>
  );
}
