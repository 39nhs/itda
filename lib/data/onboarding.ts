import "server-only";

/**
 * 졸업생 시작 흐름(가입·체크인·홈)의 DB 읽기. 쓰기는 각 화면의 서버 액션이 RPC로 한다.
 *
 * - 요청한 사용자의 세션으로 읽으므로 RLS가 그대로 적용된다(본인 행만 보인다).
 * - `cookies()`를 읽으므로 이 함수를 부르는 컴포넌트는 `<Suspense>` 안에 둔다 (cacheComponents).
 * - Supabase가 설정되지 않은 환경(빌드·미리보기)에서는 로그인하지 않은 것으로 본다.
 */
import { getCurrentUser, type CurrentUser } from "@/lib/auth";
import { createServerSupabaseClient } from "@/lib/supabase/server";
import type { OnboardingSnapshot } from "@/lib/onboarding/signup-steps";
import type {
  GraduateProfile,
  PreviousCheckin,
} from "@/lib/onboarding/checkin-flow";
import type {
  ApplicationSummaryRow,
  HomeRecommendationRow,
  WishProgramRow,
} from "@/lib/onboarding/home";

export type GraduateRow = {
  user_id: string;
  dept: string | null;
  degree: string | null;
  grad_date: string | null;
  phone: string | null;
  consent_at: string | null;
  consent_optional: Record<string, boolean> | null;
  contact_prefs: Record<string, unknown> | null;
  status: string;
  approval_status: string;
  next_checkin_at: string | null;
};

const GRADUATE_COLUMNS =
  "user_id, dept, degree, grad_date, phone, consent_at, consent_optional, contact_prefs, status, approval_status, next_checkin_at";

type Supabase = Awaited<ReturnType<typeof createServerSupabaseClient>>;

async function readGraduate(
  supabase: Supabase,
  userId: string,
): Promise<GraduateRow | null> {
  const { data, error } = await supabase
    .from("graduates")
    .select(GRADUATE_COLUMNS)
    .eq("user_id", userId)
    .maybeSingle();
  if (error) throw new Error(`graduates 읽기 실패: ${error.message}`);
  return (data as GraduateRow | null) ?? null;
}

async function readLatestCheckin(
  supabase: Supabase,
  userId: string,
): Promise<(PreviousCheckin & { created_at: string }) | null> {
  const { data, error } = await supabase
    .from("checkins")
    .select(
      "status, desired_jobs, desired_region, desired_employment_type, stage, needs, mood, created_at",
    )
    .eq("graduate_id", userId)
    .order("created_at", { ascending: false })
    .limit(1)
    .maybeSingle();
  if (error) throw new Error(`checkins 읽기 실패: ${error.message}`);
  return (data as (PreviousCheckin & { created_at: string }) | null) ?? null;
}

export type OnboardingContext = {
  user: CurrentUser | null;
  graduate: GraduateRow | null;
  snapshot: OnboardingSnapshot;
};

/** 가입 단계 판단에 쓰는 지금 상태 (로그인·졸업생 정보·동의·연락 선호·체크인 여부) */
export async function getOnboardingContext(): Promise<OnboardingContext> {
  const user = await getCurrentUser();
  if (!user) {
    return {
      user: null,
      graduate: null,
      snapshot: {
        signedIn: false,
        role: null,
        graduate: null,
        hasCheckin: false,
      },
    };
  }
  if (user.role !== "graduate") {
    return {
      user,
      graduate: null,
      snapshot: {
        signedIn: true,
        role: user.role,
        graduate: null,
        hasCheckin: false,
      },
    };
  }
  const supabase = await createServerSupabaseClient();
  const graduate = await readGraduate(supabase, user.id);
  let hasCheckin = false;
  if (graduate) {
    const { count, error } = await supabase
      .from("checkins")
      .select("id", { count: "exact", head: true })
      .eq("graduate_id", user.id);
    if (error) throw new Error(`checkins 읽기 실패: ${error.message}`);
    hasCheckin = (count ?? 0) > 0;
  }
  return {
    user,
    graduate,
    snapshot: { signedIn: true, role: user.role, graduate, hasCheckin },
  };
}

export type CheckinContext = {
  graduate: GraduateProfile & { status: string; consent_at: string | null };
  previous: PreviousCheckin | null;
  draft: Record<string, unknown> | null;
  draftUpdatedAt: string | null;
};

/** 체크인 화면: 프로필(첫 회 확인용), 직전 체크인(매월 비교용), 임시 저장 */
export async function getCheckinContext(
  userId: string,
): Promise<CheckinContext | null> {
  const supabase = await createServerSupabaseClient();
  const [graduate, previous, draftRes] = await Promise.all([
    readGraduate(supabase, userId),
    readLatestCheckin(supabase, userId),
    supabase
      .from("checkin_drafts")
      .select("answers, updated_at")
      .eq("graduate_id", userId)
      .maybeSingle(),
  ]);
  if (!graduate) return null;
  if (draftRes.error)
    throw new Error(`checkin_drafts 읽기 실패: ${draftRes.error.message}`);
  const draftRow = draftRes.data as {
    answers: Record<string, unknown> | null;
    updated_at: string;
  } | null;
  return {
    graduate: {
      dept: graduate.dept,
      degree: graduate.degree,
      grad_date: graduate.grad_date,
      phone: graduate.phone,
      contact_prefs: graduate.contact_prefs,
      status: graduate.status,
      consent_at: graduate.consent_at,
    },
    previous: previous
      ? {
          status: previous.status,
          desired_jobs: previous.desired_jobs,
          desired_region: previous.desired_region,
          desired_employment_type: previous.desired_employment_type,
          stage: previous.stage,
          needs: previous.needs,
          mood: previous.mood,
        }
      : null,
    draft: draftRow?.answers ?? null,
    draftUpdatedAt: draftRow?.updated_at ?? null,
  };
}

export type HomeRecommendation = HomeRecommendationRow & {
  title: string;
  subtitle: string | null;
  /** 프로그램: 유형 코드, 채용공고: job_posting */
  kind: string;
  /** 프로그램 신청 마감 또는 공고 마감 */
  deadline: string | null;
  opensAt: string | null;
  /** 채용공고 원문 주소 */
  url: string | null;
};

export type HomeData = {
  graduate: GraduateRow;
  latestCheckin: {
    status: string;
    stage: string | null;
    created_at: string;
  } | null;
  recommendations: HomeRecommendation[];
  wishPrograms: WishProgramRow[];
  applications: ApplicationSummaryRow[];
};

type ProgramLite = {
  id: string;
  type: string;
  title: string;
  org_name: string | null;
  apply_opens_at: string;
  apply_closes_at: string;
  status: string | null;
};

type JobPostingLite = {
  id: string;
  company: string;
  title: string;
  deadline: string | null;
  source_url: string | null;
};

/** 홈: 추천 3개(home_rank), 관심 담은 프로그램, 진행 중인 신청, 다음 체크인 날짜. 졸업생 정보가 없으면 null */
export async function getHomeData(userId: string): Promise<HomeData | null> {
  const supabase = await createServerSupabaseClient();
  const [graduate, latest, recRes, wishRes, appRes] = await Promise.all([
    readGraduate(supabase, userId),
    readLatestCheckin(supabase, userId),
    supabase
      .from("recommendations")
      .select(
        "item_type, item_id, home_rank, reason, reason_source, dismissed_at",
      )
      .eq("graduate_id", userId)
      .not("home_rank", "is", null)
      .is("dismissed_at", null)
      .order("home_rank", { ascending: true })
      .limit(3),
    supabase
      .from("wishlists")
      .select(
        "program_id, programs(id, title, apply_opens_at, apply_closes_at, status)",
      )
      .eq("graduate_id", userId),
    supabase
      .from("applications")
      .select("id, status, confirm_due_at, waitlist_no, programs(title)")
      .eq("graduate_id", userId)
      .in("status", ["selected", "confirmed", "waitlisted", "submitted"]),
  ]);
  if (!graduate) return null;
  for (const res of [recRes, wishRes, appRes]) {
    if (res.error) throw new Error(`홈 데이터 읽기 실패: ${res.error.message}`);
  }

  const recs = (recRes.data ?? []) as HomeRecommendationRow[];
  const programIds = recs
    .filter((r) => r.item_type === "program")
    .map((r) => r.item_id);
  const postingIds = recs
    .filter((r) => r.item_type === "job_posting")
    .map((r) => r.item_id);
  const [progRes, postRes] = await Promise.all([
    programIds.length > 0
      ? supabase
          .from("programs")
          .select(
            "id, type, title, org_name, apply_opens_at, apply_closes_at, status",
          )
          .in("id", programIds)
      : Promise.resolve({ data: [] as ProgramLite[], error: null }),
    postingIds.length > 0
      ? supabase
          .from("job_postings")
          .select("id, company, title, deadline, source_url")
          .in("id", postingIds)
      : Promise.resolve({ data: [] as JobPostingLite[], error: null }),
  ]);
  if (progRes.error)
    throw new Error(`programs 읽기 실패: ${progRes.error.message}`);
  if (postRes.error)
    throw new Error(`job_postings 읽기 실패: ${postRes.error.message}`);
  const programs = new Map(
    ((progRes.data ?? []) as ProgramLite[]).map((p) => [p.id, p]),
  );
  const postings = new Map(
    ((postRes.data ?? []) as JobPostingLite[]).map((p) => [p.id, p]),
  );

  const recommendations: HomeRecommendation[] = [];
  for (const r of recs) {
    if (r.item_type === "program") {
      const p = programs.get(r.item_id);
      if (!p || p.status === "cancelled") continue;
      recommendations.push({
        ...r,
        title: p.title,
        subtitle: p.org_name,
        kind: p.type,
        deadline: p.apply_closes_at,
        opensAt: p.apply_opens_at,
        url: null,
      });
    } else if (r.item_type === "job_posting") {
      const j = postings.get(r.item_id);
      if (!j) continue;
      recommendations.push({
        ...r,
        title: j.title,
        subtitle: j.company,
        kind: "job_posting",
        deadline: j.deadline,
        opensAt: null,
        url: j.source_url,
      });
    }
  }

  // 관계 하나를 끼워 읽으면 PostgREST는 객체(또는 배열)로 돌려준다
  const one = <T>(v: T | T[] | null | undefined): T | null =>
    Array.isArray(v) ? (v[0] ?? null) : (v ?? null);

  const wishPrograms = (
    (wishRes.data ?? []) as {
      programs: WishProgramRow | WishProgramRow[] | null;
    }[]
  )
    .map((w) => one(w.programs))
    .filter((p): p is WishProgramRow => p !== null);

  const applications = (
    (appRes.data ?? []) as {
      id: string;
      status: string;
      confirm_due_at: string | null;
      waitlist_no: number | null;
      programs: { title: string } | { title: string }[] | null;
    }[]
  ).map((a) => ({
    id: a.id,
    status: a.status,
    confirm_due_at: a.confirm_due_at,
    waitlist_no: a.waitlist_no,
    program_title: one(a.programs)?.title ?? null,
  }));

  return {
    graduate,
    latestCheckin: latest
      ? {
          status: latest.status,
          stage: latest.stage,
          created_at: latest.created_at,
        }
      : null,
    recommendations,
    wishPrograms,
    applications,
  };
}

/** 졸업생 앱 화면 위 띠: 체크인을 한 번도 하지 않았는지 */
export async function hasNoCheckin(userId: string): Promise<boolean> {
  const supabase = await createServerSupabaseClient();
  const { count, error } = await supabase
    .from("checkins")
    .select("id", { count: "exact", head: true })
    .eq("graduate_id", userId);
  if (error) return false;
  return (count ?? 0) === 0;
}
