/** 목업이 돌려준 결과의 모델 이름. 화면은 이 이름이면 "예시"라고 적는다. 브라우저 코드에서도 쓴다. */
export const EXAMPLE_MODEL = "itda:example";

export function isExampleModel(model: string | null | undefined): boolean {
  return model === EXAMPLE_MODEL;
}
