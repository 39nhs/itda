import type { Metadata } from "next";
import { randomUUID } from "node:crypto";
import { Suspense } from "react";
import { QuestionForm } from "@/components/documents/question-form";
import { LoadError } from "@/components/staff-ops/load-error";
import {
  OpsLoading,
  OpsNotice,
  OpsPageHeader,
  OpsSection,
  TabLinks,
} from "@/components/staff-ops/ui";
import { requireRole } from "@/lib/auth";
import { JOB_CATEGORY } from "@/lib/codes";
import { listQuestionBank, type BankQuestion } from "@/lib/data/documents";
import { t } from "@/lib/i18n";

const title = t("staff.documents.bank.title");

export const metadata: Metadata = { title };

/**
 * 모의면접 질문 은행 (관리자, 확장 X6, 설계서 "질문 은행은 공통 30문항, 직무별 10문항씩으로 시작").
 * 직무 분류는 맞춤 추천의 직무 태그(직무 대분류 12개)와 같다. 끈 질문은 새 면접에 나오지 않는다.
 * ?category=common|<직무 코드>
 */
export default function Page({
  searchParams,
}: PageProps<"/staff/interview-bank">) {
  return (
    <div className="flex flex-col gap-6">
      <OpsPageHeader
        title={title}
        description={t("staff.documents.bank.description")}
      />
      <Suspense fallback={<OpsLoading />}>
        <BankContent searchParams={searchParams} />
      </Suspense>
    </div>
  );
}

async function BankContent({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  await requireRole(["admin"], "/staff/interview-bank");
  const sp = await searchParams;
  const raw = Array.isArray(sp.category) ? sp.category[0] : sp.category;
  const category = raw && JOB_CATEGORY.isCode(raw) ? raw : "common";

  let all: BankQuestion[];
  try {
    all = await listQuestionBank();
  } catch (error) {
    return <LoadError error={error} />;
  }
  const count = (c: string) =>
    all.filter((q) => q.category === c && q.active).length;
  const items = [
    {
      value: "common",
      href: "/staff/interview-bank",
      label: t("staff.documents.bank.categoryCount", {
        name: t("staff.documents.bank.common"),
        count: count("common"),
      }),
    },
    ...JOB_CATEGORY.options.map((o) => ({
      value: o.value,
      href: `/staff/interview-bank?category=${o.value}`,
      label: t("staff.documents.bank.categoryCount", {
        name: o.label,
        count: count(o.value),
      }),
    })),
  ];
  const rows = all.filter((q) => q.category === category);
  const nextSort = rows.reduce((m, q) => Math.max(m, q.sort), 0) + 1;

  return (
    <>
      <TabLinks
        label={t("staff.documents.bank.categories")}
        current={category}
        items={items}
        size="sm"
      />
      <OpsSection
        id="bank-new"
        title={t("staff.documents.bank.newTitle")}
        description={t("staff.documents.bank.newLead")}
      >
        <QuestionForm
          key={`new-${rows.length}`}
          id={randomUUID()}
          category={category}
          text=""
          active
          sort={nextSort}
          isNew
        />
      </OpsSection>
      <OpsSection
        id="bank-list"
        title={t("staff.documents.bank.listTitle", { count: rows.length })}
      >
        {rows.length === 0 ? (
          <OpsNotice>{t("staff.documents.bank.empty")}</OpsNotice>
        ) : (
          <ul className="flex flex-col gap-2">
            {rows.map((q) => (
              <li key={q.id}>
                <QuestionForm
                  id={q.id}
                  category={q.category}
                  text={q.text}
                  active={q.active}
                  sort={q.sort}
                  isNew={false}
                />
              </li>
            ))}
          </ul>
        )}
      </OpsSection>
    </>
  );
}
