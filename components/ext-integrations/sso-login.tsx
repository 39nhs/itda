import { FormMessage } from "@/components/support/form-message";
import { Button } from "@/components/ui/button";
import { t } from "@/lib/i18n";
import { startSsoLoginAction } from "@/lib/integrations/actions";
import { isSsoLoginEnabled } from "@/lib/integrations/data";

/**
 * 로그인 화면의 학교 통합로그인 버튼 자리 (확장 X9).
 * 환경변수(SSO_PROVIDER_ID 또는 SSO_DOMAIN)와 기능 스위치 sso_login이 모두 있을 때만 보인다. 꺼져 있으면 아무것도 그리지 않는다.
 */
export async function SsoLogin({
  next,
  error,
}: {
  next: string | null;
  error: boolean;
}) {
  const enabled = await isSsoLoginEnabled();
  if (!enabled && !error) return null;
  return (
    <div className="flex flex-col gap-3">
      {error ? (
        <FormMessage tone="error">
          {t("graduate.integrations.sso.error")}
        </FormMessage>
      ) : null}
      {enabled ? (
        <>
          <div className="flex items-center gap-3 text-sm text-muted-foreground">
            <span className="h-px flex-1 bg-border" aria-hidden="true" />
            {t("graduate.integrations.sso.or")}
            <span className="h-px flex-1 bg-border" aria-hidden="true" />
          </div>
          <form action={startSsoLoginAction} className="flex flex-col gap-2">
            {next ? <input type="hidden" name="next" value={next} /> : null}
            <Button
              type="submit"
              variant="outline"
              size="lg"
              className="h-12 w-full"
            >
              {t("graduate.integrations.sso.button")}
            </Button>
            <p className="text-sm text-muted-foreground">
              {t("graduate.integrations.sso.note")}
            </p>
          </form>
        </>
      ) : null}
    </div>
  );
}
