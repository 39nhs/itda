/**
 * 영어 문구 묶음 (외국인 유학생 졸업생 화면, 확장 X13).
 * `ko.ts`와 같은 구조다: 기본 파일 `en.json`에 영역별 파일(`en/*.json`)을 깊게 합친다.
 *
 * - 졸업생에게 보이는 키(`graduate.*`, `common.*`, `auth.*`)만 옮긴다. `staff.*`는 한국어 그대로 둔다.
 * - 영어에 없는 키는 `lib/i18n.ts`가 한국어로 대체한다. 그래서 새 한국어 키를 더할 때 영어를 같이
 *   더하지 않아도 화면이 깨지지 않는다. 빠진 키는 `pnpm i18n:check`로 본다.
 * - 새 영역 파일 `ko/<이름>.json`을 만들면 여기에도 같은 이름의 `en/<이름>.json`을 더한다(비어 있어도 된다).
 */
import base from "./en.json";
import graduateOnboarding from "./en/graduate-onboarding.json";
import graduatePrograms from "./en/graduate-programs.json";
import graduateSupport from "./en/graduate-support.json";
import extSurveys from "./en/ext-surveys.json";
import extReports from "./en/ext-reports.json";
import extOps from "./en/ext-ops.json";
import extExceptions from "./en/ext-exceptions.json";
import extStudents from "./en/ext-students.json";
import extDocuments from "./en/ext-documents.json";
import extCommunity from "./en/ext-community.json";
import extPartners from "./en/ext-partners.json";
import extMentoring from "./en/ext-mentoring.json";
import extAi from "./en/ext-ai.json";
import extIntegrations from "./en/ext-integrations.json";
import extI18nReport from "./en/ext-i18n-report.json";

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

/** 한국어보다 키가 적을 수 있는 문구 나무. 키 모양 검사는 단위 테스트(tests/unit/i18n-en.test.ts)가 한다. */
export type EnMessages = Obj;

const en = parts.reduce((acc, p) => deepMerge(acc, p), base as Obj);

export default en;
