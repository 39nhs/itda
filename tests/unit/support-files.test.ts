import { describe, expect, it } from "vitest";
import {
  PROOF_MAX_BYTES,
  isOwnProofPath,
  proofContentType,
  proofPath,
  validateProofFile,
} from "@/lib/support/files";

const uid = "0b5c1a52-7c1e-4f57-9f3e-2b9a3f0d1c11";
const file = (name: string, size: number, type: string) => ({
  name,
  size,
  type,
});

describe("증빙 파일 검사 (PDF·이미지, 10MB 이하)", () => {
  it("PDF와 이미지는 통과한다", () => {
    expect(
      validateProofFile(file("재직증명서.pdf", 1000, "application/pdf")),
    ).toBeNull();
    expect(validateProofFile(file("a.JPG", 1000, "image/jpeg"))).toBeNull();
    expect(
      validateProofFile(file("a.png", PROOF_MAX_BYTES, "image/png")),
    ).toBeNull();
  });

  it("브라우저가 형식을 비워 보내면 확장자로 판단한다 (HEIC)", () => {
    expect(proofContentType(file("photo.heic", 10, ""))).toBe("image/heic");
    expect(validateProofFile(file("photo.heic", 10, ""))).toBeNull();
  });

  it("다른 형식, 확장자와 형식이 맞지 않는 파일은 type", () => {
    expect(validateProofFile(file("a.docx", 10, "application/msword"))).toBe(
      "type",
    );
    expect(validateProofFile(file("a.pdf", 10, "text/html"))).toBe("type");
    expect(validateProofFile(file("noext", 10, "application/pdf"))).toBe(
      "type",
    );
  });

  it("10MB를 넘거나 빈 파일이면 막는다", () => {
    expect(
      validateProofFile(file("a.pdf", PROOF_MAX_BYTES + 1, "application/pdf")),
    ).toBe("size");
    expect(validateProofFile(file("a.pdf", 0, "application/pdf"))).toBe(
      "empty",
    );
  });
});

describe("증빙 파일 경로 (<본인 uid>/employment/<id>.<확장자>)", () => {
  it("원래 파일 이름을 넣지 않고 본인 폴더 아래 경로를 만든다", () => {
    expect(proofPath(uid, "홍길동 재직증명서.PDF", "f1e2-abc")).toBe(
      `${uid}/employment/f1e2-abc.pdf`,
    );
    expect(() => proofPath("not-a-uuid", "a.pdf", "x")).toThrow();
    expect(() => proofPath(uid, "a.exe", "x")).toThrow();
  });

  it("서버 액션은 본인 폴더의 증빙 경로만 받는다", () => {
    expect(isOwnProofPath(`${uid}/employment/f1e2-abc.pdf`, uid)).toBe(true);
    expect(isOwnProofPath(`${uid}/employment/../x.pdf`, uid)).toBe(false);
    expect(isOwnProofPath(`other/employment/a.pdf`, uid)).toBe(false);
    expect(isOwnProofPath(`${uid}/appeal/a.pdf`, uid)).toBe(false);
    expect(isOwnProofPath(`${uid}/employment/a.exe`, uid)).toBe(false);
  });
});
