import type { Instrumentation } from "next";

/**
 * 잡지 않은 서버 오류(서버 컴포넌트 렌더링, 서버 액션, 라우트 핸들러, proxy)를 모은다 (X1 오류 알림).
 * Node.js 런타임에서만 보고한다. 보고 본문: lib/ops/report-server-error.ts → lib/ops/error-report.ts
 */
export const onRequestError: Instrumentation.onRequestError = async (
  err,
  request,
  context,
) => {
  if (process.env.NEXT_RUNTIME !== "nodejs") return;
  const { reportError } = await import("./lib/ops/report-server-error");
  const digest =
    typeof err === "object" && err !== null && "digest" in err
      ? String((err as { digest: unknown }).digest)
      : undefined;
  await reportError(err, {
    source: `${context.routeType} ${context.routePath}`,
    path: request.path,
    method: request.method,
    digest,
  });
};
