import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createTestDb, type TestDb } from "./harness";
import { errorOf, makeGraduate, makeStaff } from "./graduate-helpers";
import { apply, newProgram } from "./apply-fixtures";
import { call, makeSlot, notificationsOf } from "./staff-fixtures";

/**
 * X6 서류 첨삭 · 모의면접 (설계서 "이력서·자기소개서 관리와 첨삭", "모의면접"). 모두 가상 데이터.
 * 한도(이력서 3개, 문항 2,000자, AI 점검 하루 5회, 첨삭 동시 1건·월 3건, AI 면접 하루 3회, 상담사 모의면접 월 2회),
 * 권한(본인·담당 상담사·관리자), 멱등(같은 id 다시 보내기)을 칸마다 확인한다.
 */

let t: TestDb;
let admin: string;
let counselor: string;
let otherCounselor: string;

const DAY = 86_400_000;
const kstDate = (ms: number) =>
  new Date(ms + 9 * 3_600_000).toISOString().slice(0, 10);
const inDays = (n: number) => kstDate(Date.now() + n * DAY);

let uuidSeq = 0;
/** 테스트용 고정 모양 uuid (화면은 crypto.randomUUID로 만든다) */
function uid(): string {
  uuidSeq += 1;
  const tail = String(uuidSeq).padStart(12, "0");
  return `00000000-0000-4000-8000-${tail}`;
}

const resumeData = (over: Record<string, unknown> = {}) => ({
  title: "마케팅 지원용",
  job_tag: "marketing",
  content: {
    basic: { name: "테스트 졸업생", email: "grad@example.test" },
    summary: "가상의 자기 소개 문장",
    education: [{ school: "가상대학교", major: "가상학과" }],
  },
  ...over,
});

async function saveResume(
  who: string,
  id: string,
  data: Record<string, unknown> = resumeData(),
  expected: number | null = null,
) {
  return call(t, who, "save_resume($1, $2::jsonb, $3)", [
    id,
    JSON.stringify(data),
    expected,
  ]);
}

async function saveEssay(who: string, id: string, answer = "가상 답변") {
  return call(t, who, "save_essay($1, $2::jsonb)", [
    id,
    JSON.stringify({
      company: "가상 회사",
      question_type: "motivation",
      question: "지원 동기를 적어 주세요",
      answer,
    }),
  ]);
}

async function requestReview(
  who: string,
  id: string,
  docType: "resume" | "essay",
  docId: string,
  due = inDays(7),
) {
  return call(t, who, "request_review($1, $2, $3, $4::date, $5)", [
    id,
    docType,
    docId,
    due,
    "가상 요청 메모",
  ]);
}

beforeAll(async () => {
  t = await createTestDb();
  admin = await makeStaff(t, "admin", "서류 관리자");
  counselor = await makeStaff(t, "counselor", "서류 상담사");
  otherCounselor = await makeStaff(t, "counselor", "다른 상담사");
});
afterAll(() => t.close());

// ═════════════ 이력서 ═════════════

describe("save_resume / delete_resume", () => {
  it("같은 id로 다시 보내면 같은 행이고, 내용이 같으면 버전을 올리지 않는다(멱등)", async () => {
    const g = await makeGraduate(t);
    const id = uid();
    const a = await saveResume(g, id);
    const b = await saveResume(g, id);
    expect(a.id).toBe(id);
    expect(b.version).toBe(1);
    const c = await saveResume(g, id, resumeData({ title: "기획 지원용" }));
    expect(c).toMatchObject({ id, title: "기획 지원용", version: 2 });
    const [{ n }] = await t.sql<{ n: number }>(
      `select count(*)::int n from public.resumes where graduate_id = $1`,
      [g],
    );
    expect(n).toBe(1);
  });

  it("최대 3개 (settings documents.resume_max_versions). 4번째는 resume_limit", async () => {
    const g = await makeGraduate(t);
    for (let i = 0; i < 3; i += 1) await saveResume(g, uid());
    const err = await errorOf(saveResume(g, uid()));
    expect(err).toMatchObject({ message: "resume_limit", detail: "3" });
    // 하나 지우면 다시 만들 수 있다. 같은 id를 다시 지워도 오류가 없다(멱등)
    const [{ id }] = await t.sql<{ id: string }>(
      `select id from public.resumes where graduate_id = $1 limit 1`,
      [g],
    );
    expect((await call(t, g, "delete_resume($1)", [id])).deleted).toBe(true);
    expect((await call(t, g, "delete_resume($1)", [id])).deleted).toBe(false);
    await saveResume(g, uid());
  });

  it("다른 탭에서 먼저 고쳤으면 version_conflict", async () => {
    const g = await makeGraduate(t);
    const id = uid();
    await saveResume(g, id);
    await saveResume(g, id, resumeData({ title: "두 번째" }), 1);
    const err = await errorOf(
      saveResume(g, id, resumeData({ title: "세 번째" }), 1),
    );
    expect(err).toMatchObject({ message: "version_conflict", detail: "2" });
  });

  it("직무 코드·제목·HTML을 검사한다", async () => {
    const g = await makeGraduate(t);
    expect(
      (await errorOf(saveResume(g, uid(), resumeData({ job_tag: "nope" }))))
        .detail,
    ).toBe("job_tag");
    expect(
      (await errorOf(saveResume(g, uid(), resumeData({ title: "" })))).detail,
    ).toBe("title");
    expect(
      (
        await errorOf(
          saveResume(
            g,
            uid(),
            resumeData({ content: { summary: "<script>x</script>" } }),
          ),
        )
      ).detail,
    ).toBe("content");
  });

  it("남의 이력서 id로 보내면 not_found, 상담사는 만들 수 없다", async () => {
    const g1 = await makeGraduate(t);
    const g2 = await makeGraduate(t);
    const id = uid();
    await saveResume(g1, id);
    expect((await errorOf(saveResume(g2, id))).message).toBe("not_found");
    expect((await errorOf(saveResume(counselor, uid()))).message).toBe(
      "forbidden",
    );
  });

  it("읽기: 본인·담당 상담사·관리자만 (다른 졸업생·다른 상담사·익명은 못 읽음)", async () => {
    const g = await makeGraduate(t, { counselorId: counselor });
    const other = await makeGraduate(t);
    const id = uid();
    await saveResume(g, id);
    const sel = `select id from public.resumes where id = $1`;
    expect(await t.asUser(g, sel, [id])).toHaveLength(1);
    expect(await t.asUser(counselor, sel, [id])).toHaveLength(1);
    expect(await t.asUser(admin, sel, [id])).toHaveLength(1);
    expect(await t.asUser(other, sel, [id])).toHaveLength(0);
    expect(await t.asUser(otherCounselor, sel, [id])).toHaveLength(0);
    expect((await errorOf(t.asAnon(sel, [id]))).message).toMatch(
      /permission denied/,
    );
  });

  it("졸업생은 표를 직접 고칠 수 없다 (RPC로만)", async () => {
    const g = await makeGraduate(t);
    const id = uid();
    await saveResume(g, id);
    expect(
      (
        await errorOf(
          t.asUser(g, `update public.resumes set title = 'x' where id = $1`, [
            id,
          ]),
        )
      ).message,
    ).toMatch(/permission denied/);
  });
});

describe("이력서 PDF (proofs 버킷 <uid>/resumes/)", () => {
  it("본인 폴더에 올린 PDF만 붙이고, 담당 상담사는 읽고 다른 상담사는 못 읽는다", async () => {
    const g = await makeGraduate(t, { counselorId: counselor });
    const id = uid();
    await saveResume(g, id);
    const path = `${g}/resumes/${uid()}.pdf`;
    // 아직 올리지 않은 파일
    expect(
      (await errorOf(call(t, g, "set_resume_file($1, $2)", [id, path]))).detail,
    ).toBe("file_missing");
    await t.asUser(
      g,
      `insert into storage.objects (bucket_id, name, owner) values ('proofs', $1, $2)`,
      [path, g],
    );
    const row = await call(t, g, "set_resume_file($1, $2)", [id, path]);
    expect(row.file_path).toBe(path);
    // 다른 사람 폴더·다른 확장자는 거절
    const other = await makeGraduate(t);
    expect(
      (
        await errorOf(
          call(t, g, "set_resume_file($1, $2)", [
            id,
            `${other}/resumes/${uid()}.pdf`,
          ]),
        )
      ).detail,
    ).toBe("file_path");
    const see = async (who: string) =>
      (
        await t.asUser(
          who,
          `select 1 from storage.objects where bucket_id = 'proofs' and name = $1`,
          [path],
        )
      ).length === 1;
    expect(await see(g)).toBe(true);
    expect(await see(counselor)).toBe(true);
    expect(await see(otherCounselor)).toBe(false);
    expect(await see(other)).toBe(false);
  });
});

// ═════════════ 자기소개서 ═════════════

describe("save_essay", () => {
  it("문항당 2,000자까지 (settings documents.essay_answer_max_chars)", async () => {
    const g = await makeGraduate(t);
    await saveEssay(g, uid(), "가".repeat(2000));
    const err = await errorOf(saveEssay(g, uid(), "가".repeat(2001)));
    expect(err).toMatchObject({
      message: "invalid_input",
      detail: "answer_too_long",
    });
  });

  it("같은 id는 같은 행(멱등), 남의 것은 not_found", async () => {
    const g = await makeGraduate(t);
    const other = await makeGraduate(t);
    const id = uid();
    await saveEssay(g, id, "첫 답변");
    const again = await saveEssay(g, id, "첫 답변");
    expect(again.version).toBe(1);
    expect((await saveEssay(g, id, "고친 답변")).version).toBe(2);
    expect((await errorOf(saveEssay(other, id))).message).toBe("not_found");
  });
});

// ═════════════ AI 1차 점검 한도 ═════════════

describe("begin_ai_use / finish_ai_use (AI 1차 점검 하루 5회)", () => {
  it("5번까지 미리 기록하고 6번째는 daily_limit. 보내지 않은 호출은 돌려준다", async () => {
    const g = await makeGraduate(t);
    const calls: string[] = [];
    for (let i = 0; i < 5; i += 1) {
      const r = await call(t, g, "begin_ai_use('document_check')");
      expect(r.remaining).toBe(4 - i);
      calls.push(r.call_id);
    }
    expect(
      await errorOf(call(t, g, "begin_ai_use('document_check')")),
    ).toMatchObject({ message: "daily_limit", detail: "5" });

    // 키가 없어 보내지 않았으면(sent=false) 기록을 지워 한 번을 돌려준다
    const refund = await call(t, g, "finish_ai_use($1, 0, 0, false)", [
      calls[0],
    ]);
    expect(refund.kept).toBe(false);
    const next = await call(t, g, "begin_ai_use('document_check')");
    expect(next.remaining).toBe(0);

    // 보냈으면 토큰 수만 남긴다 (본문 칸은 없다)
    await call(t, g, "finish_ai_use($1, 120, 30, true)", [calls[1]]);
    const [row] = await t.sql<{ tokens_in: number; purpose: string }>(
      `select tokens_in, purpose from public.ai_calls where id = $1`,
      [calls[1]],
    );
    expect(row).toEqual({ tokens_in: 120, purpose: "document_check" });
    const overview = await call(t, g, "documents_overview()");
    expect(overview).toMatchObject({ ai_check_limit: 5, ai_check_used: 5 });
  });

  it("다른 사람의 호출 기록은 고치거나 지울 수 없다", async () => {
    const g1 = await makeGraduate(t);
    const g2 = await makeGraduate(t);
    const r = await call(t, g1, "begin_ai_use('document_check')");
    const res = await call(t, g2, "finish_ai_use($1, 0, 0, false)", [
      r.call_id,
    ]);
    expect(res.kept).toBe(false);
    const [{ n }] = await t.sql<{ n: number }>(
      `select count(*)::int n from public.ai_calls where id = $1`,
      [r.call_id],
    );
    expect(n).toBe(1);
  });

  it("상담사는 졸업생 한도를 쓸 수 없고, 정해진 용도만 받는다. 기능 스위치를 끄면 feature_disabled", async () => {
    const g = await makeGraduate(t);
    expect(
      (await errorOf(call(t, counselor, "begin_ai_use('document_check')")))
        .message,
    ).toBe("forbidden");
    expect(
      (await errorOf(call(t, g, "begin_ai_use('note_summary')"))).message,
    ).toBe("invalid_input");
    await t.sql(
      `update public.feature_flags set enabled = false where name = 'documents_ai'`,
    );
    expect(
      (await errorOf(call(t, g, "begin_ai_use('document_check')"))).message,
    ).toBe("feature_disabled");
    await t.sql(
      `update public.feature_flags set enabled = true where name = 'documents_ai'`,
    );
  });
});

// ═════════════ 첨삭 신청·회신 ═════════════

describe("request_review / cancel_review (동시 1건, 월 3건)", () => {
  it("같은 id로 다시 보내면 처음 신청을 돌려준다(멱등). 사본을 남긴다", async () => {
    const g = await makeGraduate(t);
    const rid = uid();
    await saveResume(g, rid);
    const id = uid();
    const a = await requestReview(g, id, "resume", rid);
    const b = await requestReview(g, id, "resume", rid);
    expect(b.id).toBe(a.id);
    expect(a.status).toBe("pending");
    expect(a.snapshot).toMatchObject({
      kind: "resume",
      title: "마케팅 지원용",
    });
    // 신청 뒤 이력서를 고쳐도 사본은 그대로
    await saveResume(g, rid, resumeData({ title: "바뀐 제목" }));
    const [row] = await t.sql<{ title: string }>(
      `select snapshot ->> 'title' as title from public.review_requests where id = $1`,
      [id],
    );
    expect(row.title).toBe("마케팅 지원용");
  });

  it("진행 중인 신청이 있으면 review_open_exists, 취소하면 다시 신청할 수 있다", async () => {
    const g = await makeGraduate(t);
    const eid = uid();
    await saveEssay(g, eid);
    const first = uid();
    await requestReview(g, first, "essay", eid);
    expect(await errorOf(requestReview(g, uid(), "essay", eid))).toMatchObject({
      message: "review_open_exists",
      detail: "1",
    });
    const c = await call(t, g, "cancel_review($1)", [first]);
    expect(c.status).toBe("cancelled");
    // 취소를 다시 보내도 같은 결과(멱등)
    expect((await call(t, g, "cancel_review($1)", [first])).status).toBe(
      "cancelled",
    );
    await requestReview(g, uid(), "essay", eid);
  });

  it("한 달 3건 (배정 전 취소는 세지 않음, 회신받은 것은 셈). 4번째는 review_monthly_limit", async () => {
    const g = await makeGraduate(t, { counselorId: counselor });
    const eid = uid();
    await saveEssay(g, eid);
    for (let i = 0; i < 3; i += 1) {
      const id = uid();
      await requestReview(g, id, "essay", eid);
      await call(t, counselor, "reply_review($1, $2::jsonb)", [
        id,
        JSON.stringify({ summary: "가상 총평", comments: [] }),
      ]);
    }
    expect(await errorOf(requestReview(g, uid(), "essay", eid))).toMatchObject({
      message: "review_monthly_limit",
      detail: "3",
    });
    const o = await call(t, g, "documents_overview()");
    expect(o).toMatchObject({ review_month_count: 3, review_monthly_limit: 3 });
  });

  it("마감일은 오늘부터 60일 안, 빈 답변은 신청할 수 없다, 남의 문서는 not_found", async () => {
    const g = await makeGraduate(t);
    const other = await makeGraduate(t);
    const eid = uid();
    await saveEssay(g, eid);
    expect(
      (await errorOf(requestReview(g, uid(), "essay", eid, inDays(-1)))).detail,
    ).toBe("due_date");
    expect(
      (await errorOf(requestReview(g, uid(), "essay", eid, inDays(61)))).detail,
    ).toBe("due_date");
    const empty = uid();
    await saveEssay(g, empty, "   ");
    expect(
      (await errorOf(requestReview(g, uid(), "essay", empty))).detail,
    ).toBe("empty_answer");
    expect(
      (await errorOf(requestReview(other, uid(), "essay", eid))).message,
    ).toBe("not_found");
  });
});

describe("첨삭 대기열·배정·회신 (상담사)", () => {
  it("담당 상담사에게 review_requested 알림, 대기열은 마감일 가까운 순", async () => {
    const g1 = await makeGraduate(t, { counselorId: otherCounselor });
    const g2 = await makeGraduate(t, { counselorId: otherCounselor });
    const e1 = uid();
    const e2 = uid();
    await saveEssay(g1, e1);
    await saveEssay(g2, e2);
    const late = uid();
    const soon = uid();
    await requestReview(g1, late, "essay", e1, inDays(20));
    await requestReview(g2, soon, "essay", e2, inDays(3));
    const queue = (await call(
      t,
      otherCounselor,
      "review_queue('open')",
    )) as unknown as Array<{ id: string; can_claim: boolean }>;
    const ids = queue.map((r) => r.id);
    expect(ids.indexOf(soon)).toBeLessThan(ids.indexOf(late));
    expect(queue.find((r) => r.id === soon)?.can_claim).toBe(true);
    // 담당이 아닌 상담사 대기열에는 없다. 관리자는 모두 본다
    const notMine = (await call(
      t,
      counselor,
      "review_queue('open')",
    )) as unknown as Array<{ id: string }>;
    expect(notMine.map((r) => r.id)).not.toContain(soon);
    const all = (await call(
      t,
      admin,
      "review_queue('open')",
    )) as unknown as Array<{ id: string }>;
    expect(all.map((r) => r.id)).toEqual(expect.arrayContaining([soon, late]));
    expect(
      await notificationsOf(t, otherCounselor, "review_requested"),
    ).toEqual(
      expect.arrayContaining([expect.objectContaining({ target_id: soon })]),
    );
    // 졸업생은 대기열을 못 본다
    expect((await errorOf(call(t, g1, "review_queue('open')"))).message).toBe(
      "forbidden",
    );
  });

  it("담당 상담사가 맡고(멱등), 회신하면 졸업생에게 review_replied 알림. 다시 회신해도 그대로", async () => {
    const g = await makeGraduate(t, { counselorId: counselor });
    const eid = uid();
    await saveEssay(g, eid, "첫 문단\n\n둘째 문단");
    const id = uid();
    await requestReview(g, id, "essay", eid);
    expect(
      (await errorOf(call(t, otherCounselor, "claim_review($1)", [id])))
        .message,
    ).toBe("not_found");
    const c1 = await call(t, counselor, "claim_review($1)", [id]);
    const c2 = await call(t, counselor, "claim_review($1)", [id]);
    expect(c1).toMatchObject({ status: "assigned", counselor_id: counselor });
    expect(c2.assigned_at).toBe(c1.assigned_at);

    const reply = {
      summary: "전체적으로 가상의 총평입니다.",
      comments: [
        { paragraph: 0, comment: "첫 문단 코멘트" },
        { paragraph: 1, comment: "  " }, // 빈 코멘트는 버린다
      ],
    };
    const r1 = await call(t, counselor, "reply_review($1, $2::jsonb)", [
      id,
      JSON.stringify(reply),
    ]);
    expect(r1.status).toBe("replied");
    expect(r1.reply).toEqual({
      summary: reply.summary,
      comments: [{ paragraph: 0, comment: "첫 문단 코멘트" }],
    });
    const r2 = await call(t, counselor, "reply_review($1, $2::jsonb)", [
      id,
      JSON.stringify({ summary: "다른 총평", comments: [] }),
    ]);
    expect(r2.replied_at).toBe(r1.replied_at);
    expect(r2.reply.summary).toBe(reply.summary);
    const sent = await notificationsOf(t, g, "review_replied");
    expect(sent).toHaveLength(1);
    expect(sent[0].payload).toMatchObject({ review_id: id, doc_type: "essay" });
    // 회신 뒤에는 취소할 수 없다
    expect((await errorOf(call(t, g, "cancel_review($1)", [id]))).message).toBe(
      "invalid_state",
    );
  });

  it("회신 형식 검사: 총평 필수, 문단 번호 0~199, HTML 금지", async () => {
    const g = await makeGraduate(t, { counselorId: counselor });
    const eid = uid();
    await saveEssay(g, eid);
    const id = uid();
    await requestReview(g, id, "essay", eid);
    const bad = async (reply: unknown) =>
      (
        await errorOf(
          call(t, counselor, "reply_review($1, $2::jsonb)", [
            id,
            JSON.stringify(reply),
          ]),
        )
      ).detail;
    expect(await bad({ summary: "", comments: [] })).toBe("summary");
    expect(
      await bad({
        summary: "총평",
        comments: [{ paragraph: 200, comment: "x" }],
      }),
    ).toBe("comments");
    expect(await bad({ summary: "<b>총평</b>", comments: [] })).toBe("summary");
  });

  it("관리자가 다른 상담사에게 맡기면 그 상담사가 회신한다. 상담사가 아니면 invalid_input", async () => {
    const g = await makeGraduate(t);
    const eid = uid();
    await saveEssay(g, eid);
    const id = uid();
    await requestReview(g, id, "essay", eid);
    expect(
      (
        await errorOf(
          call(t, counselor, "assign_review($1, $2)", [id, counselor]),
        )
      ).message,
    ).toBe("forbidden");
    expect(
      (await errorOf(call(t, admin, "assign_review($1, $2)", [id, g]))).detail,
    ).toBe("counselor");
    const a = await call(t, admin, "assign_review($1, $2)", [id, counselor]);
    expect(a).toMatchObject({ status: "assigned", counselor_id: counselor });
    expect(await notificationsOf(t, counselor, "review_assigned")).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ target_id: `${id}:${counselor}` }),
      ]),
    );
    // 맡은 상담사는 담당이 아니어도 볼 수 있다
    const d = await call(t, counselor, "review_detail($1)", [id]);
    expect(d).toMatchObject({ can_reply: true });
    // 배정을 풀면 대기로 돌아간다
    const back = await call(t, admin, "assign_review($1, null)", [id]);
    expect(back).toMatchObject({ status: "pending", counselor_id: null });
    expect(
      (await errorOf(call(t, counselor, "review_detail($1)", [id]))).message,
    ).toBe("not_found");
  });
});

describe("review_deadline_check (마감 2일 전 미배정 → 관리자 알림)", () => {
  it("대기 중이고 마감이 2일 안이면 한 번만 알린다. 배정된 것은 알리지 않는다", async () => {
    const g1 = await makeGraduate(t);
    const g2 = await makeGraduate(t, { counselorId: counselor });
    const g3 = await makeGraduate(t);
    const [e1, e2, e3] = [uid(), uid(), uid()];
    await saveEssay(g1, e1);
    await saveEssay(g2, e2);
    await saveEssay(g3, e3);
    const near = uid();
    const assigned = uid();
    const far = uid();
    await requestReview(g1, near, "essay", e1, inDays(2));
    await requestReview(g2, assigned, "essay", e2, inDays(1));
    await call(t, counselor, "claim_review($1)", [assigned]);
    await requestReview(g3, far, "essay", e3, inDays(10));

    const [{ n }] = await t.asService<{ n: number }>(
      `select public.review_deadline_check(now()) as n`,
    );
    expect(n).toBeGreaterThanOrEqual(1);
    const alerts = await notificationsOf(t, admin, "review_unassigned");
    const targets = alerts.map((a) => a.target_id);
    expect(targets).toContain(`review_unassigned:${near}`);
    expect(targets).not.toContain(`review_unassigned:${assigned}`);
    expect(targets).not.toContain(`review_unassigned:${far}`);
    const [{ n: again }] = await t.asService<{ n: number }>(
      `select public.review_deadline_check(now()) as n`,
    );
    expect(again).toBe(0);
    // 화면 사용자는 부를 수 없다
    expect(
      (
        await errorOf(
          t.asUser(admin, `select public.review_deadline_check(now())`),
        )
      ).message,
    ).toMatch(/permission denied/);
  });
});

// ═════════════ 신청서 첨부 ═════════════

describe("서류형 프로그램 신청서 첨부 (attach_resume, applications 트리거)", () => {
  it("서류형이면 이력서를 붙여야 신청된다. 붙이면 신청 순간 내용으로 사본을 맞춘다", async () => {
    const g = await makeGraduate(t);
    const p = await newProgram(t, { selection: "selective" });
    expect(
      (
        await errorOf(
          call(t, counselor, "set_program_resume_required($1, true)", [p]),
        )
      ).message,
    ).toBe("forbidden");
    await call(t, admin, "set_program_resume_required($1, true)", [p]);
    expect((await errorOf(apply(t, g, p))).message).toBe("resume_required");

    const rid = uid();
    await saveResume(g, rid);
    const a1 = await call(t, g, "attach_resume($1, $2)", [p, rid]);
    const a2 = await call(t, g, "attach_resume($1, $2)", [p, rid]);
    expect(a2).toEqual(a1);
    await saveResume(g, rid, resumeData({ title: "신청 직전 제목" }));
    const res = await apply(t, g, p);
    expect(res.status).toBe("submitted");
    const [att] = await t.sql<{ title: string }>(
      `select snapshot ->> 'title' as title from public.application_resumes where graduate_id = $1 and program_id = $2`,
      [g, p],
    );
    expect(att.title).toBe("신청 직전 제목");
  });

  it("서류형이 아니면 첨부 없이 신청된다. 남의 이력서는 붙일 수 없다", async () => {
    const g = await makeGraduate(t);
    const other = await makeGraduate(t);
    const p = await newProgram(t, { selection: "first_come" });
    expect((await apply(t, g, p)).status).toBeTruthy();
    const rid = uid();
    await saveResume(other, rid);
    expect(
      (await errorOf(call(t, g, "attach_resume($1, $2)", [p, rid]))).message,
    ).toBe("not_found");
  });

  it("신청 마감 뒤에는 바꿀 수 없다 (closed)", async () => {
    const g = await makeGraduate(t);
    const p = await newProgram(t, {
      selection: "selective",
      opens: "-2 days",
      closes: "-1 hour",
    });
    const rid = uid();
    await saveResume(g, rid);
    expect(
      (await errorOf(call(t, g, "attach_resume($1, $2)", [p, rid]))).message,
    ).toBe("closed");
  });
});

// ═════════════ 질문 은행 ═════════════

describe("질문 은행 (공통 30, 직무별 10)", () => {
  it("시드: 공통 30문항, 직무 대분류 12개마다 10문항", async () => {
    const rows = await t.sql<{ category: string; n: number }>(
      `select category, count(*)::int n from public.interview_questions group by category order by category`,
    );
    const by = Object.fromEntries(rows.map((r) => [r.category, r.n]));
    expect(by.common).toBe(30);
    for (const code of [
      "office",
      "planning",
      "marketing",
      "sales",
      "it",
      "design",
      "production",
      "research",
      "education",
      "healthcare",
      "media",
      "public_service",
    ]) {
      expect(by[code]).toBe(10);
    }
  });

  it("관리자만 고치고, 같은 id는 같은 행(멱등). 모르는 직무는 invalid_input", async () => {
    const id = uid();
    const save = (who: string, text: string, active = true) =>
      call(t, who, "upsert_interview_question($1, 'it', $2, $3, 99)", [
        id,
        text,
        active,
      ]);
    await save(admin, "가상 질문입니다. 설명해 주세요.");
    await save(admin, "가상 질문입니다. 설명해 주세요.");
    const [{ n }] = await t.sql<{ n: number }>(
      `select count(*)::int n from public.interview_questions where id = $1`,
      [id],
    );
    expect(n).toBe(1);
    expect(
      (await errorOf(save(counselor, "상담사가 바꾸려는 질문"))).message,
    ).toBe("forbidden");
    expect(
      (
        await errorOf(
          call(
            t,
            admin,
            "upsert_interview_question($1, 'nope', '가상 질문 문장', true, 0)",
            [uid()],
          ),
        )
      ).detail,
    ).toBe("category");
    // 끈 질문은 졸업생에게 보이지 않는다
    await save(admin, "가상 질문입니다. 설명해 주세요.", false);
    const g = await makeGraduate(t);
    expect(
      await t.asUser(
        g,
        `select id from public.interview_questions where id = $1`,
        [id],
      ),
    ).toHaveLength(0);
  });
});

// ═════════════ AI 텍스트 모의면접 ═════════════

describe("AI 텍스트 모의면접", () => {
  it("질문 5개 (공통 3 + 직무 2), 같은 id는 같은 면접(멱등), 하루 3회", async () => {
    const g = await makeGraduate(t);
    const id = uid();
    const a = await call(t, g, "start_mock_interview($1, 'it', 'startup')", [
      id,
    ]);
    const b = await call(t, g, "start_mock_interview($1, 'it', 'startup')", [
      id,
    ]);
    expect(b.questions).toEqual(a.questions);
    const qs = a.questions as Array<{ category: string }>;
    expect(qs).toHaveLength(5);
    expect(qs.filter((q) => q.category === "common")).toHaveLength(3);
    expect(qs.filter((q) => q.category === "it")).toHaveLength(2);
    await call(t, g, "start_mock_interview($1, null, 'any')", [uid()]);
    await call(t, g, "start_mock_interview($1, 'sales', 'large')", [uid()]);
    expect(
      await errorOf(
        call(t, g, "start_mock_interview($1, 'it', 'any')", [uid()]),
      ),
    ).toMatchObject({ message: "daily_limit", detail: "3" });
    const o = await call(t, g, "interview_overview()");
    expect(o).toMatchObject({ today_count: 3, daily_limit: 3 });
  });

  it("답변 저장·제출 → 피드백 호출 시작 → 같은 호출 id로만 저장 → 그 뒤에는 고칠 수 없다", async () => {
    const g = await makeGraduate(t);
    const id = uid();
    await call(t, g, "start_mock_interview($1, 'marketing', 'any')", [id]);
    expect(
      (
        await errorOf(
          call(t, g, "save_mock_interview_answers($1, $2::jsonb, false)", [
            id,
            JSON.stringify(["하나"]),
          ]),
        )
      ).detail,
    ).toBe("answers");
    expect(
      (await errorOf(call(t, g, "begin_interview_feedback($1)", [id]))).message,
    ).toBe("not_submitted");
    const answers = ["답 하나", "답 둘", "", "답 넷", "답 다섯"];
    const s = await call(
      t,
      g,
      "save_mock_interview_answers($1, $2::jsonb, true)",
      [id, JSON.stringify(answers)],
    );
    expect(s.status).toBe("submitted");

    const f1 = await call(t, g, "begin_interview_feedback($1)", [id]);
    expect(f1).toMatchObject({ attempts: 1, max_attempts: 2 });
    const feedback = {
      items: [{ question: 0, structure: "가상 피드백", fixes: ["하나", "둘"] }],
      model: "fake",
    };
    expect(
      (
        await errorOf(
          call(t, g, "save_mock_interview_feedback($1, $2, $3::jsonb)", [
            id,
            uid(),
            JSON.stringify(feedback),
          ]),
        )
      ).message,
    ).toBe("invalid_state");
    // 고칠 점은 최대 3개
    expect(
      (
        await errorOf(
          call(t, g, "save_mock_interview_feedback($1, $2, $3::jsonb)", [
            id,
            f1.call_id,
            JSON.stringify({
              items: [{ question: 0, fixes: ["1", "2", "3", "4"] }],
            }),
          ]),
        )
      ).detail,
    ).toBe("feedback");
    const saved = await call(
      t,
      g,
      "save_mock_interview_feedback($1, $2, $3::jsonb)",
      [id, f1.call_id, JSON.stringify(feedback)],
    );
    expect(saved.status).toBe("feedback_ready");
    // 다시 보내도 그대로(멱등)
    const again = await call(
      t,
      g,
      "save_mock_interview_feedback($1, $2, $3::jsonb)",
      [id, f1.call_id, JSON.stringify({ items: [] })],
    );
    expect(again.feedback).toEqual(feedback);
    expect(
      (
        await errorOf(
          call(t, g, "save_mock_interview_answers($1, $2::jsonb, false)", [
            id,
            JSON.stringify(answers),
          ]),
        )
      ).message,
    ).toBe("invalid_state");
  });

  it("피드백 호출은 면접 하나에 2번까지 (실패 대비)", async () => {
    const g = await makeGraduate(t);
    const id = uid();
    await call(t, g, "start_mock_interview($1, null, 'any')", [id]);
    await call(t, g, "save_mock_interview_answers($1, $2::jsonb, true)", [
      id,
      JSON.stringify(["가", "나", "다", "라", "마"]),
    ]);
    // 보내지 못한 호출(키 없음 등)은 횟수를 돌려준다
    const notSent = await call(t, g, "begin_interview_feedback($1)", [id]);
    await call(t, g, "finish_ai_use($1, 0, 0, false)", [notSent.call_id]);
    await call(t, g, "begin_interview_feedback($1)", [id]);
    const second = await call(t, g, "begin_interview_feedback($1)", [id]);
    expect(second.attempts).toBe(2);
    expect(
      await errorOf(call(t, g, "begin_interview_feedback($1)", [id])),
    ).toMatchObject({ message: "feedback_attempts", detail: "2" });
  });

  it("본인만 읽는다. 공유하면 담당 상담사만 (다른 상담사·관리자는 아님)", async () => {
    const g = await makeGraduate(t, { counselorId: counselor });
    const id = uid();
    await call(t, g, "start_mock_interview($1, null, 'any')", [id]);
    const sel = `select id from public.mock_interviews where id = $1`;
    expect(await t.asUser(g, sel, [id])).toHaveLength(1);
    expect(await t.asUser(counselor, sel, [id])).toHaveLength(0);
    await call(t, g, "share_mock_interview($1, true)", [id]);
    expect(await t.asUser(counselor, sel, [id])).toHaveLength(1);
    expect(await t.asUser(otherCounselor, sel, [id])).toHaveLength(0);
    expect(await t.asUser(admin, sel, [id])).toHaveLength(0);
    const shared = (await call(
      t,
      counselor,
      "shared_mock_interviews()",
    )) as unknown as Array<{ id: string }>;
    expect(shared.map((s) => s.id)).toContain(id);
    await call(t, g, "share_mock_interview($1, false)", [id]);
    expect(await t.asUser(counselor, sel, [id])).toHaveLength(0);
    const other = await makeGraduate(t);
    expect(
      (await errorOf(call(t, other, "share_mock_interview($1, true)", [id])))
        .message,
    ).toBe("not_found");
  });
});

// ═════════════ 상담사 모의면접 ═════════════

describe("상담사 모의면접 (상담 예약 모의면접 유형, 월 2회, 평가표)", () => {
  it("같은 달 3번째 모의면접 예약은 invalid_state(mock_interview_limit). 취소한 것은 세지 않는다", async () => {
    const c = await makeStaff(t, "counselor", "모의면접 상담사");
    const g = await makeGraduate(t, { counselorId: c });
    // 같은 한국 달 안에 들도록 가까운 시각의 슬롯 3개
    const s1 = await makeSlot(t, c, 3);
    const s2 = await makeSlot(t, c, 4);
    const s3 = await makeSlot(t, c, 5);
    const b1 = await call(
      t,
      g,
      "book_counseling($1, 'phone', '가상 회사 영업직 면접', 'mock_interview')",
      [s1],
    );
    await call(t, g, "book_counseling($1, 'phone', null, 'mock_interview')", [
      s2,
    ]);
    // 테스트가 달 마지막 날 밤에 돌면 시각이 다음 달로 넘어갈 수 있어 같은 달로 맞춘다
    await t.sql(
      `update public.counseling_sessions set scheduled_at = (select scheduled_at from public.counseling_sessions where id = $1)
       where graduate_id = $2`,
      [b1.session_id, g],
    );
    const err = await errorOf(
      call(t, g, "book_counseling($1, 'phone', null, 'mock_interview')", [s3]),
    );
    expect(err).toMatchObject({
      message: "invalid_state",
      detail: "mock_interview_limit",
    });
    // 진로 상담은 그대로 된다
    const career = await call(
      t,
      g,
      "book_counseling($1, 'phone', null, 'career')",
      [s3],
    );
    expect(career.status).toBe("booked");
    const o = await call(t, g, "interview_overview()");
    expect(o).toMatchObject({
      counselor_month_count: 2,
      counselor_monthly_limit: 2,
    });
  });

  it("평가표(태도·내용·전달 1~5점, 코멘트)를 상담 기록에 저장. 모의면접 유형만, 담당 상담사만", async () => {
    const c = await makeStaff(t, "counselor", "평가 상담사");
    const g = await makeGraduate(t, { counselorId: c });
    const slot = await makeSlot(t, c, 6);
    const b = await call(
      t,
      g,
      "book_counseling($1, 'phone', null, 'mock_interview')",
      [slot],
    );
    const save = (who: string, a: number, cn: number, d: number) =>
      call(t, who, "save_mock_interview_eval($1, $2, $3, $4, $5)", [
        b.session_id,
        a,
        cn,
        d,
        "가상 코멘트",
      ]);
    const r = await save(c, 4, 3, 5);
    expect(r.interview_eval).toMatchObject({
      attitude: 4,
      content: 3,
      delivery: 5,
      comment: "가상 코멘트",
    });
    const again = await save(c, 4, 3, 5);
    expect(again.interview_eval.saved_at).toBe(r.interview_eval.saved_at);
    expect((await errorOf(save(c, 6, 3, 5))).detail).toBe("score");
    expect((await errorOf(save(otherCounselor, 4, 3, 5))).message).toBe(
      "not_found",
    );
    expect((await errorOf(save(g, 4, 3, 5))).message).toBe("forbidden");
    const o = await call(t, g, "interview_overview()");
    expect(o.counselor_sessions[0].eval).toMatchObject({ attitude: 4 });

    const s2 = await makeSlot(t, c, 7);
    const career = await call(
      t,
      g,
      "book_counseling($1, 'phone', null, 'career')",
      [s2],
    );
    expect(
      (
        await errorOf(
          call(t, c, "save_mock_interview_eval($1, 3, 3, 3, null)", [
            career.session_id,
          ]),
        )
      ).message,
    ).toBe("invalid_state");
  });
});
