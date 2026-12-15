import { describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));

import {
  containsPii,
  findPii,
  previewPseudonymization,
  pseudonymize,
  restore,
} from "./pseudonymize";

// 모든 이름·번호는 가상 값이다.
describe("pseudonymize", () => {
  it("전화번호·이메일·학번을 자리표시자로, 졸업생 이름을 '졸업생'으로 바꾼다", () => {
    const note =
      "김가상 졸업생(학번 20191234)과 통화. 연락처 010-1234-5678, 메일 kim.gasang@example.com. 가상 씨는 다음 주 면접.";
    const { masked, mapping, counts } = pseudonymize(note, {
      graduateName: "김가상",
    });

    expect(masked).not.toContain("김가상");
    expect(masked).not.toContain("가상 씨");
    expect(masked).not.toContain("010-1234-5678");
    expect(masked).not.toContain("kim.gasang@example.com");
    expect(masked).not.toContain("20191234");
    expect(masked).toContain("[전화1]");
    expect(masked).toContain("[이메일1]");
    expect(masked).toContain("[학번1]");
    expect(masked).toContain("졸업생");
    expect(counts).toMatchObject({ phone: 1, email: 1, studentId: 1, name: 2 });
    expect(mapping.get("[전화1]")).toBe("010-1234-5678");
  });

  it("다양한 전화번호 형식을 잡는다", () => {
    const formats = [
      "01012345678",
      "010 1234 5678",
      "010.1234.5678",
      "+82-10-1234-5678",
      "+82 10 1234 5678",
      "02-123-4567",
      "031-1234-5678",
      "070-1234-5678",
      "011-123-4567",
    ];
    for (const phone of formats) {
      const { masked } = pseudonymize(`번호는 ${phone} 입니다`);
      expect(masked, phone).toBe("번호는 [전화1] 입니다");
    }
  });

  it("같은 값은 같은 자리표시자를 쓰고, 다른 값은 번호를 올린다", () => {
    const { masked } = pseudonymize(
      "010-1111-2222, 010-3333-4444, 다시 010-1111-2222",
    );
    expect(masked).toBe("[전화1], [전화2], 다시 [전화1]");
  });

  it("라벨이 붙은 학번과 호출자가 넘긴 학번 형식을 잡는다", () => {
    const { masked } = pseudonymize(
      "학번: A2019-0042 / 학번은 1234567, 옛 학번 X-99-001",
      {
        studentIds: ["X-99-001"],
      },
    );
    expect(masked).not.toMatch(/A2019-0042|1234567|X-99-001/);
  });

  it("주민등록번호를 지운다", () => {
    const { masked } = pseudonymize("주민번호 990101-1234567 받음");
    expect(masked).toBe("주민번호 [주민번호1] 받음");
  });

  it("이름만 쓴 일반 낱말은 호칭이 없으면 바꾸지 않는다", () => {
    const { masked } = pseudonymize(
      "박지원 졸업생에게 취업 지원 프로그램 안내. 지원 씨도 동의함.",
      {
        graduateName: "박지원",
      },
    );
    expect(masked).toBe(
      "졸업생 졸업생에게 취업 지원 프로그램 안내. 졸업생 씨도 동의함.",
    );
  });

  it.each([
    ["이솔", "이 솔 님 통화", "졸업생 님 통화"],
    ["이솔", "솔 씨 통화", "졸업생 씨 통화"],
    ["남궁민수", "남궁 민수 님 통화", "졸업생 님 통화"],
    ["남궁민수", "민수 씨 통화", "졸업생 씨 통화"],
    ["김하늘", "김 하 늘 통화", "졸업생 통화"],
  ])(
    "%s: 띄어 쓴 이름과 성 없이 부른 이름도 가린다 (%s)",
    (name, text, want) => {
      expect(pseudonymize(text, { graduateName: name }).masked).toBe(want);
      // 가리지 못했다면 보내기 전 검사가 막는다
      expect(findPii(text, { graduateName: name }).length).toBeGreaterThan(0);
    },
  );

  it("한 글자 이름은 다른 낱말의 끝 글자와 헷갈리지 않는다", () => {
    expect(
      pseudonymize("사진 님께 전달", { graduateName: "이진" }).masked,
    ).toBe("사진 님께 전달");
  });

  it("다른 사람 이름을 넘기면 '다른 사람'으로 바꾼다", () => {
    const { masked } = pseudonymize("어머니 이보호 님과 함께 옴", {
      extraNames: ["이보호"],
    });
    expect(masked).toBe("어머니 다른 사람 님과 함께 옴");
  });

  it("restore는 자리표시자를 원문으로 되돌리고 모르는 것은 남긴다", () => {
    const { mapping } = pseudonymize("010-1234-5678");
    expect(restore("[전화1]로 연락, [전화9]는 모름", mapping)).toBe(
      "010-1234-5678로 연락, [전화9]는 모름",
    );
  });
});

describe("findPii / containsPii", () => {
  it("가명화 결과에는 개인정보가 없다", () => {
    const opts = { graduateName: "최예시", studentIds: ["2020123456"] };
    const note = "최예시(2020123456) 010-9876-5432 choi@example.ac.kr";
    expect(
      findPii(note, opts)
        .map((f) => f.type)
        .sort(),
    ).toEqual(["email", "name", "phone", "studentId", "studentId"]);
    expect(containsPii(pseudonymize(note, opts).masked, opts)).toBe(false);
  });
});

describe("previewPseudonymization", () => {
  it("가명화 결과와 남은 사람·회사명 후보를 보여 준다", () => {
    const preview = previewPseudonymization(
      "정테스 졸업생이 가나전자 박담당 과장님과 통화함. ㈜다라소프트 서류 합격, 마바은행에서 연락 옴. 선생님 말씀 전달.",
      { graduateName: "정테스" },
    );
    expect(preview.masked.startsWith("졸업생 졸업생이")).toBe(true);
    expect(preview.personCandidates).toEqual(["박담당"]);
    expect(preview.companyCandidates).toEqual(
      expect.arrayContaining(["가나전자", "마바은행", "다라소프트"]),
    );
    expect(preview.safeToSend).toBe(true);
  });
});
