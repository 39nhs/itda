/**
 * 한국어 문구 묶음.
 * 기본 파일 `ko.json`에 영역별 파일(`ko/*.json`)을 깊게 합친다.
 * 영역별 파일을 나눈 이유: 여러 사람이 동시에 화면을 만들 때 한 파일에서 충돌하지 않게.
 * - 졸업생 화면 문구는 `graduate.<영역>.*`, 상담사·관리자 문구는 `staff.<영역>.*` 아래에 둔다.
 */
import base from "./ko.json";
import graduateOnboarding from "./ko/graduate-onboarding.json";
import graduatePrograms from "./ko/graduate-programs.json";
import graduateSupport from "./ko/graduate-support.json";
import staffCore from "./ko/staff-core.json";
import staffOps from "./ko/staff-ops.json";
import extSurveys from "./ko/ext-surveys.json";
import extReports from "./ko/ext-reports.json";
import extOps from "./ko/ext-ops.json";
import extExceptions from "./ko/ext-exceptions.json";
import extStudents from "./ko/ext-students.json";
import extDocuments from "./ko/ext-documents.json";
import extCommunity from "./ko/ext-community.json";
import extPartners from "./ko/ext-partners.json";
import extMentoring from "./ko/ext-mentoring.json";
import extAi from "./ko/ext-ai.json";
import extIntegrations from "./ko/ext-integrations.json";
import extI18nReport from "./ko/ext-i18n-report.json";

type Obj = Record<string, unknown>;

function isObj(v: unknown): v is Obj {
  return v !== null && typeof v === "object" && !Array.isArray(v);
}

function deepMerge(target: Obj, source: Obj): Obj {
  const out: Obj = { ...target };
  for (const [k, v] of Object.entries(source)) {
    out[k] = isObj(v) && isObj(out[k]) ? deepMerge(out[k] as Obj, v) : v;
  }
  return out;
}

const parts = [
  graduateOnboarding,
  graduatePrograms,
  graduateSupport,
  staffCore,
  staffOps,
  extSurveys,
  extReports,
  extOps,
  extExceptions,
  extStudents,
  extDocuments,
  extCommunity,
  extPartners,
  extMentoring,
  extAi,
  extIntegrations,
  extI18nReport,
] as Obj[];

export type KoMessages = typeof base &
  typeof graduateOnboarding &
  typeof graduatePrograms &
  typeof graduateSupport &
  typeof staffCore &
  typeof staffOps &
  typeof extSurveys &
  typeof extReports &
  typeof extOps &
  typeof extExceptions &
  typeof extStudents &
  typeof extDocuments &
  typeof extCommunity &
  typeof extPartners &
  typeof extMentoring &
  typeof extAi &
  typeof extIntegrations &
  typeof extI18nReport;

const ko = parts.reduce(
  (acc, p) => deepMerge(acc, p),
  base as Obj,
) as KoMessages;

export default ko;
