/**
 * 내 정보 내려받기 파일 (확장 X15). GET /settings/export/download?format=json|csv&part=all|profile|checkins|applications
 * 졸업생 본인만. 계정당 속도 제한(export)을 지나야 하고, 내려받을 때마다 감사 로그(self_export)가 남는다.
 * 실패하면 /settings/export?error=<코드>로 돌려보낸다.
 */
import { NextResponse, type NextRequest } from "next/server";
import { getCurrentUser } from "@/lib/auth";
import {
  exportCsv,
  exportFileName,
  exportJson,
  parseExportRequest,
  type MyDataExport,
} from "@/lib/exceptions/export";
import { enforceRateLimit, RateLimitError } from "@/lib/security/rate-limit";
import { asRpcClient } from "@/lib/security/rpc";
import { createServerSupabaseClient } from "@/lib/supabase/server";

function back(req: NextRequest, error: string) {
  const url = req.nextUrl.clone();
  url.pathname = "/settings/export";
  url.search = `?error=${encodeURIComponent(error)}`;
  return NextResponse.redirect(url, 303);
}

export async function GET(req: NextRequest) {
  const parsed = parseExportRequest(
    req.nextUrl.searchParams.get("format"),
    req.nextUrl.searchParams.get("part"),
  );
  if (!parsed) return back(req, "invalid");

  const user = await getCurrentUser().catch(() => null);
  if (!user) {
    const url = req.nextUrl.clone();
    url.pathname = "/login";
    url.search = `?next=${encodeURIComponent("/settings/export")}`;
    return NextResponse.redirect(url, 303);
  }
  if (user.role !== "graduate") return back(req, "not_registered");

  const supabase = await createServerSupabaseClient();
  try {
    await enforceRateLimit(asRpcClient(supabase), "export");
  } catch (e) {
    return back(req, e instanceof RateLimitError ? "rate_limited" : "unknown");
  }
  const { data, error } = await supabase.rpc("export_my_data");
  if (error || !data) {
    const code = error?.message?.trim() ?? "unknown";
    return back(req, /^[a-z_]+$/.test(code) ? code : "unknown");
  }

  const payload = data as MyDataExport;
  const { format, part } = parsed;
  const body =
    format === "json"
      ? exportJson(payload, part)
      : exportCsv(payload, part as Exclude<typeof part, "all">);
  const name = exportFileName(part, format, payload.generated_at ?? new Date());
  return new NextResponse(body, {
    status: 200,
    headers: {
      "Content-Type":
        format === "json"
          ? "application/json; charset=utf-8"
          : "text/csv; charset=utf-8",
      "Content-Disposition": `attachment; filename="${name}"`,
      "Cache-Control": "no-store, private",
      "X-Content-Type-Options": "nosniff",
    },
  });
}
