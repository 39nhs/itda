import type { Metadata } from "next";
import { connection } from "next/server";
import { Suspense } from "react";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import {
  KstTime,
  OpsLoading,
  OpsNotice,
  OpsPageHeader,
  OpsSection,
  TableWrap,
} from "@/components/staff-ops/ui";
import { requireRole } from "@/lib/auth";
import {
  loadAccessReview,
  type AccessReview,
} from "@/lib/security/access-review";
import { ACCESS_REVIEW_COPY as C } from "@/lib/security/preprod-copy";
import { asRpcClient } from "@/lib/security/rpc";
import { createServerSupabaseClient } from "@/lib/supabase/server";
import { isSupabaseConfigured } from "@/lib/supabase/env";

export const metadata: Metadata = { title: C.title };

/** 분기 권한 점검 (관리자). 분기 첫날 관리자 알림 access_review_due가 이 화면을 가리킨다. */
export default function AccessReviewPage() {
  return (
    <section aria-labelledby="page-title" className="flex flex-col gap-6">
      <OpsPageHeader title={C.title} description={C.intro} />
      <Suspense fallback={<OpsLoading />}>
        <AccessReviewContent />
      </Suspense>
    </section>
  );
}

async function AccessReviewContent() {
  await connection();
  if (!isSupabaseConfigured()) return <OpsNotice>{C.loadError}</OpsNotice>;
  await requireRole(["admin"], "/staff/system/access-review");
  let review: AccessReview;
  try {
    review = await loadAccessReview(
      asRpcClient(await createServerSupabaseClient()),
    );
  } catch {
    return <OpsNotice tone="error">{C.loadError}</OpsNotice>;
  }
  return (
    <>
      <p className="text-sm text-muted-foreground">
        {C.generatedAt}: <KstTime value={review.generated_at} />
      </p>
      <OpsSection id="deactivated" title={C.deactivatedTitle}>
        {review.deactivated_with_access.length === 0 ? (
          <OpsNotice>{C.none}</OpsNotice>
        ) : (
          <TableWrap>
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>{C.cols.name}</TableHead>
                  <TableHead>{C.cols.email}</TableHead>
                  <TableHead>{C.cols.role}</TableHead>
                  <TableHead className="text-right">
                    {C.cols.assigned}
                  </TableHead>
                  <TableHead className="text-right">
                    {C.cols.programs}
                  </TableHead>
                  <TableHead className="text-right">
                    {C.cols.departments}
                  </TableHead>
                  <TableHead className="text-right">{C.cols.tasks}</TableHead>
                  <TableHead className="text-right">
                    {C.cols.sessions}
                  </TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {review.deactivated_with_access.map((r) => (
                  <TableRow key={r.user_id}>
                    <TableCell>{r.name ?? "-"}</TableCell>
                    <TableCell>{r.email ?? "-"}</TableCell>
                    <TableCell>{C.roles[r.role] ?? r.role}</TableCell>
                    <TableCell className="text-right">
                      {r.assigned_graduates}
                    </TableCell>
                    <TableCell className="text-right">
                      {r.operated_programs}
                    </TableCell>
                    <TableCell className="text-right">
                      {r.default_departments}
                    </TableCell>
                    <TableCell className="text-right">{r.open_tasks}</TableCell>
                    <TableCell className="text-right">
                      {r.upcoming_sessions}
                    </TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </TableWrap>
        )}
      </OpsSection>
      <OpsSection id="inactive" title={C.inactiveTitle(review.inactive_days)}>
        {review.inactive_staff.length === 0 ? (
          <OpsNotice>{C.none}</OpsNotice>
        ) : (
          <TableWrap>
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>{C.cols.name}</TableHead>
                  <TableHead>{C.cols.email}</TableHead>
                  <TableHead>{C.cols.role}</TableHead>
                  <TableHead>{C.cols.lastSignIn}</TableHead>
                  <TableHead className="text-right">
                    {C.cols.assigned}
                  </TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {review.inactive_staff.map((r) => (
                  <TableRow key={r.user_id}>
                    <TableCell>{r.name ?? "-"}</TableCell>
                    <TableCell>{r.email ?? "-"}</TableCell>
                    <TableCell>{C.roles[r.role] ?? r.role}</TableCell>
                    <TableCell>
                      {r.last_sign_in_at ? (
                        <KstTime value={r.last_sign_in_at} />
                      ) : (
                        C.never
                      )}
                    </TableCell>
                    <TableCell className="text-right">
                      {r.assigned_graduates}
                    </TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </TableWrap>
        )}
      </OpsSection>
    </>
  );
}
