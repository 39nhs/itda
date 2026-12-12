import "server-only";

/**
 * 학과 리포트 화면(/staff/reports, 교수·관리자)의 DB 읽기 (확장 X5).
 *
 * - 요청한 사용자의 세션으로 읽는다. 교수는 RLS로 매핑된 학과의 리포트·추천 요청만 보인다.
 * - cookies()를 읽으므로 이 함수를 쓰는 컴포넌트는 <Suspense> 안에 둔다 (cacheComponents).
 */
import type { CurrentUser } from "@/lib/auth";
import type {
  DeptReport,
  RecommendationRequest,
} from "@/lib/reports/dept-report";
import { pickReport } from "@/lib/reports/dept-report";
import { createServerSupabaseClient } from "@/lib/supabase/server";

export class DeptReportDataError extends Error {
  constructor(
    readonly code: string,
    readonly source: string,
  ) {
    super(`${source}: ${code}`);
    this.name = "DeptReportDataError";
  }
}

type PgResult<T> = { data: T | null; error: { message: string } | null };

function unwrap<T>(source: string, res: PgResult<T>): T {
  if (res.error) throw new DeptReportDataError(res.error.message, source);
  return res.data as T;
}

export type ProfessorRow = {
  user_id: string;
  name: string | null;
  email: string | null;
  is_active: boolean;
  depts: string[];
};

export type ReportsPageData = {
  isAdmin: boolean;
  /** 고를 수 있는 학과 (교수: 매핑된 학과, 관리자: 리포트가 있는 학과) */
  depts: string[];
  monthsByDept: Record<string, string[]>;
  dept: string | null;
  month: string | null;
  report: DeptReport | null;
  recommendations: RecommendationRequest[];
  professors: ProfessorRow[];
};

export async function getReportsPageData(
  user: CurrentUser,
  wanted: { dept?: string; month?: string },
): Promise<ReportsPageData> {
  const supabase = await createServerSupabaseClient();
  const isAdmin = user.role === "admin";

  const index = unwrap(
    "dept_reports",
    await supabase
      .from("dept_reports")
      .select("dept, month")
      .order("month", { ascending: false })
      .limit(2000),
  ) as { dept: string; month: string }[];
  const monthsByDept: Record<string, string[]> = {};
  for (const row of index) (monthsByDept[row.dept] ??= []).push(row.month);

  let depts: string[];
  if (isAdmin) {
    depts = Object.keys(monthsByDept).sort((a, b) => a.localeCompare(b, "ko"));
  } else {
    const mine = unwrap(
      "professor_departments",
      await supabase
        .from("professor_departments")
        .select("dept")
        .eq("professor_id", user.id),
    ) as { dept: string }[];
    depts = mine.map((r) => r.dept).sort((a, b) => a.localeCompare(b, "ko"));
  }

  const picked = pickReport(depts, monthsByDept, wanted);
  let report: DeptReport | null = null;
  if (picked.dept && picked.month) {
    report = unwrap(
      "get_dept_report",
      await supabase.rpc("get_dept_report", {
        p_dept: picked.dept,
        p_month: picked.month,
      }),
    ) as DeptReport | null;
  }

  const recommendations = unwrap(
    "job_recommendation_requests",
    await supabase
      .from("job_recommendation_requests")
      .select(
        "id, dept, company, title, tags, region, deadline, source_url, note, status, review_reason, reviewed_at, job_posting_id, created_at",
      )
      .order("created_at", { ascending: false })
      .limit(100),
  ) as RecommendationRequest[];

  const professors = isAdmin
    ? ((unwrap("list_professors", await supabase.rpc("list_professors")) as
        ProfessorRow[] | null) ?? [])
    : [];

  return {
    isAdmin,
    depts,
    monthsByDept,
    dept: picked.dept,
    month: picked.month,
    report,
    recommendations,
    professors,
  };
}
