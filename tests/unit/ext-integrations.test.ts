import {
  mkdtemp,
  readFile,
  readdir,
  rm,
  utimes,
  writeFile,
  mkdir,
} from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import type { JobDb } from "@/lib/jobs/db";
import {
  academicSourceFromEnv,
  createCsvFolderSource,
  syncAcademicRoster,
  type AcademicRosterSource,
} from "@/lib/integrations/academic";
import { INTEGRATION_JOBS } from "@/lib/integrations/jobs";
import {
  alimtalkOptionState,
  notifyChannelErrorMessage,
  parseMyNotifyChannel,
} from "@/lib/integrations/notify-channel";
import {
  ssoConfigFromEnv,
  ssoRedirectTo,
  ssoSignInParams,
} from "@/lib/integrations/sso";
import { integrationEnvStatus } from "@/lib/integrations/status";
import {
  FAKE_POSTINGS,
  canonicalSourceUrl,
  collectWork24Postings,
  createFakeJobPostingSource,
  createWork24ApiSource,
  dedupeBySourceUrl,
  normalizeDeadline,
  normalizePosting,
  normalizeRegion,
  normalizeTags,
  work24SourceFromEnv,
  type ExternalJobPosting,
} from "@/lib/integrations/work24";

/** 외부 연동 자리 (X2·X9·X10) 단위 테스트. 모두 가상 데이터. */

function fakeDb(
  handlers: Record<string, (args?: Record<string, unknown>) => unknown>,
) {
  const calls: { fn: string; args?: Record<string, unknown> }[] = [];
  const db: JobDb = {
    async rpc<T>(fn: string, args?: Record<string, unknown>) {
      calls.push({ fn, args });
      const h = handlers[fn];
      if (!h) throw new Error(`unexpected rpc ${fn}`);
      return (await h(args)) as T;
    },
    async insert() {},
  };
  return { db, calls };
}

const switches =
  (over: Record<string, boolean> = {}) =>
  () => ({
    kakao_alimtalk: false,
    sso_login: false,
    academic_roster_sync: false,
    work24_jobs: false,
    ...over,
  });

// ─────────────── X2 설정 화면 ───────────────

describe("알림 받는 방법 (설정 화면)", () => {
  it("RPC 결과를 안전하게 읽는다", () => {
    expect(parseMyNotifyChannel(null)).toEqual({
      channel: "email",
      alimtalkAvailable: false,
      hasPhone: false,
    });
    expect(
      parseMyNotifyChannel({
        channel: "alimtalk",
        alimtalk_available: true,
        has_phone: true,
      }),
    ).toEqual({ channel: "alimtalk", alimtalkAvailable: true, hasPhone: true });
  });

  it("스위치가 꺼져 있으면 '준비 중', 켜져 있으면 번호가 있을 때만 고를 수 있다", () => {
    const base = { channel: "email" as const, hasPhone: true };
    expect(alimtalkOptionState({ ...base, alimtalkAvailable: false })).toBe(
      "coming_soon",
    );
    expect(
      alimtalkOptionState({
        ...base,
        alimtalkAvailable: true,
        hasPhone: false,
      }),
    ).toBe("phone_needed");
    expect(alimtalkOptionState({ ...base, alimtalkAvailable: true })).toBe(
      "selectable",
    );
  });

  it("오류 코드를 문구로 바꾸고, 모르는 코드는 일반 문구", () => {
    expect(notifyChannelErrorMessage("feature_disabled")).toContain("준비 중");
    expect(notifyChannelErrorMessage("phone_required")).toContain("휴대전화");
    expect(notifyChannelErrorMessage("boom")).toBe(
      notifyChannelErrorMessage(null),
    );
  });
});

// ─────────────── X9 SSO ───────────────

describe("SSO 설정", () => {
  it("환경변수가 없으면 꺼짐, 공급자 id가 도메인보다 먼저", () => {
    expect(ssoConfigFromEnv({})).toBeNull();
    expect(ssoConfigFromEnv({ SSO_DOMAIN: "not a domain" })).toBeNull();
    expect(ssoConfigFromEnv({ SSO_DOMAIN: "Example.TEST" })).toEqual({
      kind: "domain",
      domain: "example.test",
    });
    expect(
      ssoConfigFromEnv({ SSO_DOMAIN: "example.test", SSO_PROVIDER_ID: "p-1" }),
    ).toEqual({ kind: "provider", providerId: "p-1" });
  });

  it("signInWithSSO 인자와 콜백 주소", () => {
    const redirectTo = ssoRedirectTo("https://itda.example.test/", "/home");
    expect(redirectTo).toBe(
      "https://itda.example.test/auth/confirm?next=%2Fhome",
    );
    expect(ssoRedirectTo("https://itda.example.test", null)).toBe(
      "https://itda.example.test/auth/confirm",
    );
    expect(
      ssoSignInParams({ kind: "domain", domain: "example.test" }, redirectTo),
    ).toEqual({ domain: "example.test", options: { redirectTo } });
  });
});

// ─────────────── X9 학사 명단 ───────────────

const ROSTER_CSV = [
  "학번,이름,생년월일,학과,학위,졸업일,이메일",
  "t0000001,가상 졸업생1,2001.03.04,가상학과,학사,2027.02.20,g1@example.test",
  "T0000002,가상 졸업생2,20010506,가상학과,학사,2027-02-20,",
].join("\n");

describe("학사 명단: CSV 폴더 감시 예시 구현", () => {
  let dir: string;
  const old = Date.now() - 10 * 60_000;

  beforeEach(async () => {
    dir = await mkdtemp(join(tmpdir(), "itda-roster-"));
    await mkdir(join(dir, "inbox"), { recursive: true });
  });
  afterEach(() => rm(dir, { recursive: true, force: true }));

  async function drop(name: string, body: string, mtimeMs = old) {
    const p = join(dir, "inbox", name);
    await writeFile(p, body, "utf8");
    await utimes(p, mtimeMs / 1000, mtimeMs / 1000);
  }

  it("다 쓴 CSV만 읽고, 쓰는 중(최근 수정)인 파일과 CSV가 아닌 파일은 건너뛴다", async () => {
    await drop("2027-1.csv", ROSTER_CSV);
    await drop("writing.csv", ROSTER_CSV, Date.now());
    await drop("memo.txt", "x");
    const source = createCsvFolderSource({ dir });
    const { batches, invalid } = await source.pull();
    expect(invalid).toEqual([]);
    expect(batches.map((b) => b.id)).toEqual(["2027-1.csv"]);
    expect(batches[0].rows[0]).toMatchObject({
      student_no: "T0000001",
      birth: "2001-03-04",
      grad_date: "2027-02-20",
    });
    expect(batches[0].lines).toEqual([2, 3]);
  });

  it("머리글이 빠진 파일은 묶음 오류로 돌려준다", async () => {
    await drop("bad.csv", "이름,학과\n가상,가상학과");
    const { batches, invalid } = await createCsvFolderSource({ dir }).pull();
    expect(batches).toEqual([]);
    expect(invalid).toEqual([{ id: "bad.csv", error: "missing_columns" }]);
  });

  it("작업: 스위치가 꺼져 있으면 아무것도 하지 않는다", async () => {
    await drop("2027-1.csv", ROSTER_CSV);
    const { db, calls } = fakeDb({ integration_switches: switches() });
    const r = await syncAcademicRoster({
      db,
      source: createCsvFolderSource({ dir }),
    });
    expect(r).toEqual({ processed: 0, detail: { skipped: "switch_off" } });
    expect(calls.map((c) => c.fn)).toEqual(["integration_switches"]);
    expect(await readdir(join(dir, "inbox"))).toEqual(["2027-1.csv"]);
  });

  it("작업: import_roster_rows로 넣고, 파일을 done으로 옮기며 결과(개인정보 없이)를 남긴다", async () => {
    await drop("2027-1.csv", ROSTER_CSV);
    await drop("bad.csv", "이름\n가상");
    const { db, calls } = fakeDb({
      integration_switches: switches({ academic_roster_sync: true }),
      import_roster_rows: () => ({
        inserted: 1,
        updated: 0,
        errors: [{ row: 2, student_no: "T0000002", code: "invalid_email" }],
      }),
    });
    const r = await syncAcademicRoster({
      db,
      source: createCsvFolderSource({ dir }),
    });
    expect(r.processed).toBe(2);
    expect(r.error).toBe("failed_batches: 1");
    const args = calls.find((c) => c.fn === "import_roster_rows")?.args;
    expect((args?.p_rows as unknown[]).length).toBe(2);
    expect(await readdir(join(dir, "inbox"))).toEqual([]);
    expect((await readdir(join(dir, "done"))).sort()).toEqual([
      "2027-1.csv",
      "2027-1.csv.result.json",
    ]);
    const result = JSON.parse(
      await readFile(join(dir, "done", "2027-1.csv.result.json"), "utf8"),
    );
    // DB 행 번호 2 → 원본 3번째 줄. 학번·이름은 남기지 않는다
    expect(result).toEqual({
      inserted: 1,
      updated: 0,
      errors: [{ row: 3, code: "invalid_email" }],
    });
    expect((await readdir(join(dir, "failed"))).sort()).toEqual([
      "bad.csv",
      "bad.csv.result.json",
    ]);
  });

  it("작업: DB 오류인 묶음은 failed로 보내고 나머지는 계속한다", async () => {
    const acks: string[] = [];
    const source: AcademicRosterSource = {
      kind: "fake",
      async pull() {
        return {
          batches: [
            { id: "a", rows: [], lines: [] },
            { id: "b", rows: [], lines: [] },
          ],
          invalid: [],
        };
      },
      async ack(id, outcome) {
        acks.push(`${id}:${outcome.ok ? "ok" : "fail"}`);
      },
    };
    let n = 0;
    const { db } = fakeDb({
      integration_switches: switches({ academic_roster_sync: true }),
      import_roster_rows: () => {
        n += 1;
        if (n === 1) throw new Error("forbidden");
        return { inserted: 0, updated: 0, errors: [] };
      },
    });
    const r = await syncAcademicRoster({ db, source });
    expect(acks).toEqual(["a:fail", "b:ok"]);
    expect(r.error).toBe("failed_batches: 1");
  });

  it("환경변수가 없으면 수신 방식이 없다", () => {
    expect(academicSourceFromEnv({})).toBeNull();
    expect(
      academicSourceFromEnv({ ACADEMIC_ROSTER_SOURCE: "csv_folder" }),
    ).toBeNull();
    expect(
      academicSourceFromEnv({
        ACADEMIC_ROSTER_SOURCE: "csv_folder",
        ACADEMIC_ROSTER_DIR: "/tmp/x",
      })?.kind,
    ).toBe("csv_folder");
  });
});

// ─────────────── X10 고용24 ───────────────

const ext = (over: Partial<ExternalJobPosting> = {}): ExternalJobPosting => ({
  sourceUrl: "https://example.test/work24/1",
  company: " 가상   회사 ",
  title: "가상 개발자",
  regionText: "대구광역시 북구",
  deadlineText: "2027-01-31",
  jobKeywords: ["소프트웨어 개발"],
  ...over,
});

describe("고용24 정규화", () => {
  it("지역 원문 → 지역 코드", () => {
    expect(normalizeRegion("대구광역시 북구")).toBe("daegu_gyeongbuk");
    expect(normalizeRegion("경상북도 구미시")).toBe("daegu_gyeongbuk");
    expect(normalizeRegion("서울특별시 강남구")).toBe("capital");
    expect(normalizeRegion("경기 성남시")).toBe("capital");
    expect(normalizeRegion("부산광역시")).toBe("other");
    expect(normalizeRegion("재택근무")).toBe("online");
    expect(normalizeRegion("서울", true)).toBe("online");
    expect(normalizeRegion("")).toBeNull();
  });

  it("마감 원문 → 그날 23:59:59 한국 시간(UTC 저장), 상시는 null, 못 읽으면 undefined", () => {
    expect(normalizeDeadline("2027-01-31")).toBe("2027-01-31T14:59:59.000Z");
    expect(normalizeDeadline("2027.1.31")).toBe("2027-01-31T14:59:59.000Z");
    expect(normalizeDeadline("20270131")).toBe("2027-01-31T14:59:59.000Z");
    expect(normalizeDeadline("채용시까지")).toBeNull();
    expect(normalizeDeadline("상시채용")).toBeNull();
    expect(normalizeDeadline(null)).toBeNull();
    expect(normalizeDeadline("2027-02-30")).toBeUndefined();
    expect(normalizeDeadline("다음 달")).toBeUndefined();
  });

  it("키워드 → 직무 대분류 코드", () => {
    expect(normalizeTags(["소프트웨어 개발", "웹"])).toEqual(["it"]);
    expect(normalizeTags(["마케팅", "광고 기획"]).sort()).toEqual([
      "marketing",
      "planning",
    ]);
    expect(normalizeTags(["무엇인지 모름"])).toEqual([]);
  });

  it("주소 정리: http(s)만, #뒤 조각 제거", () => {
    expect(canonicalSourceUrl(" https://Example.test/a?b=1#top ")).toBe(
      "https://example.test/a?b=1",
    );
    expect(canonicalSourceUrl("ftp://example.test/a")).toBeNull();
    expect(canonicalSourceUrl("not a url")).toBeNull();
  });

  it("공고 하나 → job_postings 행", () => {
    expect(normalizePosting(ext())).toEqual({
      ok: true,
      row: {
        company: "가상 회사",
        title: "가상 개발자",
        tags: ["it"],
        region: "daegu_gyeongbuk",
        deadline: "2027-01-31T14:59:59.000Z",
        source_url: "https://example.test/work24/1",
      },
    });
    expect(normalizePosting(ext({ sourceUrl: "" }))).toEqual({
      ok: false,
      reason: "invalid_source_url",
    });
    expect(normalizePosting(ext({ company: " " }))).toEqual({
      ok: false,
      reason: "invalid_company",
    });
    expect(normalizePosting(ext({ deadlineText: "곧" }))).toEqual({
      ok: false,
      reason: "invalid_deadline",
    });
    const long = normalizePosting(ext({ title: "가".repeat(300) }));
    expect(long.ok && long.row.title.length).toBe(200);
  });

  it("같은 회차 안의 중복 주소는 처음 것만 남긴다", () => {
    const rows = [
      { source_url: "https://example.test/1", n: 1 },
      { source_url: "https://example.test/2", n: 2 },
      { source_url: "https://example.test/1", n: 3 },
    ];
    expect(dedupeBySourceUrl(rows)).toEqual({
      rows: [rows[0], rows[1]],
      duplicates: 1,
    });
  });
});

describe("고용24 수집 작업", () => {
  it("스위치가 꺼져 있으면 가져오지 않는다", async () => {
    const { db, calls } = fakeDb({ integration_switches: switches() });
    const r = await collectWork24Postings({
      db,
      source: createFakeJobPostingSource(),
    });
    expect(r.detail).toEqual({ skipped: "switch_off" });
    expect(calls.map((c) => c.fn)).toEqual(["integration_switches"]);
  });

  it("수집기가 없으면 설정 필요로 끝낸다", async () => {
    const { db } = fakeDb({
      integration_switches: switches({ work24_jobs: true }),
    });
    const r = await collectWork24Postings({ db, source: null });
    expect(r.error).toBe("not_configured: WORK24_SOURCE");
  });

  it("정규화·중복 제거 뒤 upsert_external_job_postings로 넣는다", async () => {
    const { db, calls } = fakeDb({
      integration_switches: switches({ work24_jobs: true }),
      upsert_external_job_postings: () => ({
        inserted: 2,
        updated: 0,
        unchanged: 0,
        errors: [],
      }),
    });
    const source = createFakeJobPostingSource([
      ...FAKE_POSTINGS.slice(0, 2),
      { ...FAKE_POSTINGS[0], sourceUrl: `${FAKE_POSTINGS[0].sourceUrl}#dup` },
      { ...FAKE_POSTINGS[1], sourceUrl: "mailto:x@example.test" },
    ]);
    const r = await collectWork24Postings({ db, source });
    const args = calls.find(
      (c) => c.fn === "upsert_external_job_postings",
    )?.args;
    expect(args?.p_source).toBe("work24");
    expect(
      (args?.p_rows as { source_url: string }[]).map((x) => x.source_url),
    ).toEqual([
      "https://example.test/work24/fake-1",
      "https://example.test/work24/fake-2",
    ]);
    expect(r).toMatchObject({
      processed: 4,
      detail: {
        source: "fake",
        fetched: 4,
        rejected: { invalid_source_url: 1 },
        duplicates: 1,
        inserted: 2,
      },
    });
  });

  it("실제 API 수집기 자리는 명세 확인 전까지 요청을 만들지 않고 실패한다", async () => {
    await expect(
      createWork24ApiSource({ apiKey: "k" }).fetchPostings({ limit: 1 }),
    ).rejects.toThrow(/not_implemented/);
  });

  it("환경변수: 없으면 꺼짐, 가짜는 production에서 쓰지 않음, api는 키가 있어야 함", () => {
    expect(work24SourceFromEnv({})).toBeNull();
    expect(work24SourceFromEnv({ WORK24_SOURCE: "fake" })?.kind).toBe("fake");
    expect(
      work24SourceFromEnv({ WORK24_SOURCE: "fake", APP_ENV: "production" }),
    ).toBeNull();
    expect(work24SourceFromEnv({ WORK24_SOURCE: "api" })).toBeNull();
    expect(
      work24SourceFromEnv({ WORK24_SOURCE: "api", WORK24_API_KEY: "k" })?.kind,
    ).toBe("api");
  });
});

// ─────────────── 연동 상태 화면·예약 작업 ───────────────

describe("연동 상태", () => {
  it("환경변수가 없으면 모두 '없음'이고 키 값은 돌려주지 않는다", () => {
    const s = integrationEnvStatus({});
    expect(s.map((x) => [x.id, x.envReady, x.adapter])).toEqual([
      ["alimtalk", false, "none"],
      ["sso", false, "none"],
      ["academic", false, "none"],
      ["work24", false, "none"],
    ]);
    const withKeys = integrationEnvStatus({
      ALIMTALK_PROVIDER: "vendor",
      ALIMTALK_API_KEY: "secret-value",
      ALIMTALK_SENDER_KEY: "sender-value",
      APP_ENV: "production",
      WORK24_SOURCE: "api",
      WORK24_API_KEY: "secret-value",
    });
    expect(JSON.stringify(withKeys)).not.toContain("secret-value");
    expect(withKeys.find((x) => x.id === "alimtalk")?.adapter).toBe("stub");
    expect(withKeys.find((x) => x.id === "work24")?.adapter).toBe("stub");
  });

  it("예약 작업 표: server 작업, UTC 일정, 스위치가 꺼져 있으면 아무것도 하지 않는다", async () => {
    expect(INTEGRATION_JOBS.collect_work24_postings).toMatchObject({
      kind: "server",
      cronUtc: "0 21 * * *",
    });
    expect(INTEGRATION_JOBS.sync_academic_roster).toMatchObject({
      kind: "server",
      cronUtc: "30 17 * * *",
    });
    const { db } = fakeDb({ integration_switches: switches() });
    for (const job of Object.values(INTEGRATION_JOBS)) {
      expect((await job.run({ db })).detail).toEqual({ skipped: "switch_off" });
    }
  });
});
