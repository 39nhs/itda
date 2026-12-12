import { describe, expect, it, vi } from "vitest";
vi.mock("server-only", () => ({}));
import { proofPath } from "@/lib/support/files";
import {
  createEvidenceSignedUrlWith,
  EVIDENCE_SIGNED_URL_SECONDS,
  evidenceOwner,
  evidencePath,
  PROOF_BUCKET,
  type StorageLike,
} from "./evidence";

const UID = "0a1b2c3d-4e5f-4a6b-8c7d-9e0f1a2b3c4d";
const FID = "11111111-2222-4333-8444-555555555555";

describe("증빙 경로", () => {
  it("취업 증빙은 lib/support/files.ts proofPath와 같은 모양", () => {
    expect(evidencePath(UID, "employment", "PDF", FID)).toBe(
      proofPath(UID, "a.pdf", FID),
    );
  });
  it("이의 증빙은 appeals 폴더", () => {
    expect(evidencePath(UID, "appeals", ".jpg", FID)).toBe(
      `${UID}/appeals/${FID}.jpg`,
    );
    expect(evidencePath(UID, "appeals", "png")).toMatch(
      new RegExp(`^${UID}/appeals/[0-9a-f-]{36}\\.png$`),
    );
  });
  it("허용하지 않는 확장자·이상한 id는 거절", () => {
    expect(() => evidencePath(UID, "employment", "exe", FID)).toThrow(
      "invalid_evidence_path",
    );
    expect(() => evidencePath(UID, "employment", "pdf", "../x")).toThrow(
      "invalid_evidence_path",
    );
    expect(() => evidencePath("not-a-uid", "employment", "pdf", FID)).toThrow(
      "invalid_evidence_path",
    );
  });
  it("evidenceOwner: 경로 첫 폴더의 uid (DB proof_owner와 같은 규칙)", () => {
    expect(evidenceOwner(`${UID}/employment/${FID}.pdf`)).toBe(UID);
    expect(evidenceOwner(`${UID}/appeals/abc-1.heic`)).toBe(UID);
    expect(evidenceOwner(`${UID}/misc/${FID}.pdf`)).toBeNull();
    expect(evidenceOwner(`${UID}/employment/../${FID}.pdf`)).toBeNull();
    expect(evidenceOwner(`https://x/${UID}/employment/${FID}.pdf`)).toBeNull();
  });
});

describe("10분 서명 URL", () => {
  function fakeStorage(result: {
    data: { signedUrl: string } | null;
    error: { message: string } | null;
  }) {
    const calls: unknown[] = [];
    const storage: StorageLike = {
      from: (bucket) => ({
        createSignedUrl: async (path, expiresIn, opts) => {
          calls.push({ bucket, path, expiresIn, opts });
          return result;
        },
      }),
    };
    return { storage, calls };
  }

  it("proofs 버킷에서 600초, 내려받기로 만든다", async () => {
    const { storage, calls } = fakeStorage({
      data: { signedUrl: "https://s/x?token=1" },
      error: null,
    });
    const p = `${UID}/employment/${FID}.pdf`;
    expect(await createEvidenceSignedUrlWith(storage, p)).toBe(
      "https://s/x?token=1",
    );
    expect(calls).toEqual([
      {
        bucket: PROOF_BUCKET,
        path: p,
        expiresIn: 600,
        opts: { download: true },
      },
    ]);
    expect(EVIDENCE_SIGNED_URL_SECONDS).toBe(600);
  });

  it("권한이 없으면(정책에 막혀 오류) null", async () => {
    const { storage } = fakeStorage({
      data: null,
      error: { message: "Object not found" },
    });
    expect(
      await createEvidenceSignedUrlWith(
        storage,
        `${UID}/employment/${FID}.pdf`,
      ),
    ).toBeNull();
  });

  it("경로가 비었거나 형식이 틀리면 Storage에 묻지 않고 null", async () => {
    const { storage, calls } = fakeStorage({
      data: { signedUrl: "x" },
      error: null,
    });
    expect(await createEvidenceSignedUrlWith(storage, null)).toBeNull();
    expect(
      await createEvidenceSignedUrlWith(storage, "../../secret.pdf"),
    ).toBeNull();
    expect(calls).toEqual([]);
  });
});
