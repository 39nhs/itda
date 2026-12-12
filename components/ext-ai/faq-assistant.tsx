import Link from "next/link";
import { connection } from "next/server";
import { Suspense } from "react";
import { FAQ_QUESTION_MAX } from "@/lib/ai/faq-assistant";
import { getCurrentUser } from "@/lib/auth";
import { isFaqAssistantOn, loadAiExtQuota } from "@/lib/data/ext-ai";
import { t } from "@/lib/i18n";
import { FaqAssistantForm } from "./faq-assistant-form";

/**
 * 도움말 화면의 "자주 묻는 질문 도우미" 질문 칸 (확장 X13). 도움말 화면에 한 줄로 넣는다.
 * - 로그인하지 않았으면 로그인 안내만 보인다(도움말 자체는 누구나 본다).
 * - 기능 스위치 ai_faq_assistant가 꺼져 있으면 아무것도 그리지 않는다.
 */
export function FaqAssistant() {
  return (
    <Suspense fallback={null}>
      <Content />
    </Suspense>
  );
}

async function Content() {
  await connection();
  const user = await getCurrentUser();
  if (!user) {
    if (!(await isFaqAssistantOn())) return null;
    return (
      <Frame>
        <p className="text-sm text-muted-foreground">
          {t("graduate.ai.faq.loginRequired")}{" "}
          <Link
            href={`/login?next=${encodeURIComponent("/help")}`}
            className="font-medium text-primary underline-offset-4 hover:underline"
          >
            {t("graduate.ai.faq.loginLink")}
          </Link>
        </p>
      </Frame>
    );
  }
  const quota = await loadAiExtQuota("faq_assistant");
  if (!quota?.enabled) return null;
  return (
    <Frame>
      <FaqAssistantForm
        initialRemaining={quota.remaining}
        maxLength={FAQ_QUESTION_MAX}
      />
    </Frame>
  );
}

function Frame({ children }: { children: React.ReactNode }) {
  return (
    <section
      aria-labelledby="faq-assistant-title"
      className="flex flex-col gap-3 rounded-xl p-4 ring-1 ring-foreground/10"
    >
      <div className="flex flex-col gap-1">
        <h2 id="faq-assistant-title" className="text-base font-semibold">
          {t("graduate.ai.faq.title")}
        </h2>
        <p className="text-sm text-muted-foreground">
          {t("graduate.ai.faq.lead")}
        </p>
      </div>
      {children}
    </section>
  );
}
