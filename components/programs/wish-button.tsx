"use client";

import { Heart } from "lucide-react";
import { useOptimistic, useTransition } from "react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { toggleWishlistAction } from "@/lib/actions/programs";
import { errorMessage } from "@/lib/programs/errors";
import { useT } from "@/lib/i18n-client";

/**
 * 관심 담기 버튼 (toggle_wishlist). 누르면 바로 담긴 것처럼 보이고, 실패하면 되돌리며 이유를 알려 준다.
 * 담기 한도(10개)·자격 미달·담기 기간 판정은 서버가 하고, 화면은 미리 아는 경우 버튼을 막는다.
 */
export function WishButton({
  programId,
  title,
  wished,
  disabled,
  eligibilityReasons,
}: {
  programId: string;
  title: string;
  wished: boolean;
  /** 담기 기간이 아니거나 자격이 안 될 때 (담은 것을 빼는 것은 언제나 된다) */
  disabled?: boolean;
  eligibilityReasons?: string[];
}) {
  const t = useT();
  const [pending, startTransition] = useTransition();
  const [optimistic, setOptimistic] = useOptimistic(wished);

  const onClick = () => {
    if (pending) return;
    startTransition(async () => {
      setOptimistic(!optimistic);
      try {
        const result = await toggleWishlistAction(programId);
        if (result.ok) {
          toast.success(
            result.data.wished
              ? t("graduate.programs.wishlist.added")
              : t("graduate.programs.wishlist.removed"),
          );
        } else {
          toast.error(
            errorMessage(
              result.error,
              {
                action: "wishlist",
                eligibilityReasons,
              },
              t,
            ),
          );
        }
      } catch {
        toast.error(errorMessage({ code: "network", detail: null }, {}, t));
      }
    });
  };

  const label = optimistic
    ? t("graduate.programs.wishlist.removeLabel", { title })
    : t("graduate.programs.wishlist.addLabel", { title });

  return (
    <Button
      type="button"
      variant={optimistic ? "secondary" : "outline"}
      className="h-11 min-w-20 px-3"
      aria-pressed={optimistic}
      aria-label={label}
      title={label}
      disabled={pending || (!optimistic && disabled)}
      onClick={onClick}
    >
      <Heart
        aria-hidden
        className={optimistic ? "fill-current text-primary" : undefined}
      />
      {optimistic
        ? t("graduate.programs.wishlist.remove")
        : t("graduate.programs.wishlist.add")}
    </Button>
  );
}
