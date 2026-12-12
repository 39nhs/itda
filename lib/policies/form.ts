/**
 * 관리자 외부 지원사업 폼 → upsert_policy 인자. 칸 검사는 DB(upsert_policy)가 다시 한다.
 * 여기서는 모양을 맞추고, 화면에서 바로 알려 줄 칸 오류를 고른다.
 */
import {
  MAX_POLICY_QUESTIONS,
  isGuideMode,
  isPolicyRegion,
  type GuideMode,
  type PolicyQuestion,
  type PolicyRegion,
} from "./index";

export type PolicyFormInput = {
  get(name: string): string;
  getAll(name: string): string[];
};

export type PolicyPayload = {
  id: string | null;
  name: string;
  agency: string;
  guide_mode: GuideMode;
  regions: PolicyRegion[];
  questions: PolicyQuestion[];
  details: string | null;
  last_checked_at: string;
  official_url: string;
  active: boolean;
};

export type PolicyFormField =
  | "id"
  | "name"
  | "agency"
  | "guide_mode"
  | "regions"
  | "questions"
  | "details"
  | "last_checked_at"
  | "official_url";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const DATE = /^\d{4}-\d{2}-\d{2}$/;
const URL_RE = /^https?:\/\/\S+$/;

/** FormData를 PolicyFormInput으로 */
export function formInput(form: FormData): PolicyFormInput {
  return {
    get: (name) => {
      const v = form.get(name);
      return typeof v === "string" ? v.trim() : "";
    },
    getAll: (name) =>
      form
        .getAll(name)
        .filter((v): v is string => typeof v === "string")
        .map((v) => v.trim()),
  };
}

export function parsePolicyForm(
  input: PolicyFormInput,
  today: string,
): { ok: true; data: PolicyPayload } | { ok: false; field: PolicyFormField } {
  const id = input.get("id");
  if (id && !UUID.test(id)) return { ok: false, field: "id" };
  const name = input.get("name");
  if (name.length < 1 || name.length > 100) return { ok: false, field: "name" };
  const agency = input.get("agency");
  if (agency.length < 1 || agency.length > 100)
    return { ok: false, field: "agency" };
  const mode = input.get("guide_mode");
  if (!isGuideMode(mode)) return { ok: false, field: "guide_mode" };
  const regionValues = input.getAll("regions").filter((r) => r !== "");
  if (!regionValues.every(isPolicyRegion))
    return { ok: false, field: "regions" };
  const regions = [...new Set(regionValues)] as PolicyRegion[];

  const questions: PolicyQuestion[] = [];
  for (let i = 0; i < MAX_POLICY_QUESTIONS; i += 1) {
    const text = input.get(`question_text_${i}`);
    if (!text) continue;
    const expect = input.get(`question_expect_${i}`) || "yes";
    if (text.length > 200 || (expect !== "yes" && expect !== "no"))
      return { ok: false, field: "questions" };
    questions.push({ text, expect });
  }

  const details = input.get("details");
  if (details.length > 2000) return { ok: false, field: "details" };
  const checked = input.get("last_checked_at");
  if (
    !DATE.test(checked) ||
    Number.isNaN(Date.parse(checked)) ||
    checked > today
  )
    return { ok: false, field: "last_checked_at" };
  const url = input.get("official_url");
  if (!URL_RE.test(url) || url.length > 500)
    return { ok: false, field: "official_url" };

  return {
    ok: true,
    data: {
      id: id || null,
      name,
      agency,
      guide_mode: mode,
      regions,
      questions,
      details: details || null,
      last_checked_at: checked,
      official_url: url,
      // 체크 상자 앞에 hidden "false"를 둔다: 끄면 ["false"], 켜면 ["false", "true"], 칸이 없으면 켜짐
      active: (() => {
        const v = input.getAll("active");
        return v.length === 0 || v.includes("true");
      })(),
    },
  };
}
