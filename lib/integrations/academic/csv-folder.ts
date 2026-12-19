/**
 * 학사 명단 수신 예시 구현: CSV 파일 폴더 감시 (확장 X9).
 *
 * 학사 시스템(또는 담당자)이 정해진 폴더에 명단 CSV를 떨어뜨리면, 예약 작업이 돌 때마다 읽어 반영한다.
 *   <폴더>/inbox/   새 파일을 두는 곳 (*.csv, 명단 업로드와 같은 머리글: 학번·이름·생년월일·학과·학위·졸업일·이메일)
 *   <폴더>/done/    반영한 파일 + <파일>.result.json (넣은 수·고친 수·오류 행 번호와 코드. 이름 등 개인정보는 넣지 않음)
 *   <폴더>/failed/  통째로 쓸 수 없는 파일 + <파일>.result.json (오류 코드)
 * - 쓰는 중인 파일을 읽지 않도록 마지막 수정 후 settleMs(기본 60초, 임의 값)가 지난 파일만 읽는다.
 * - 한 번에 maxFiles(기본 10개, 임의 값)까지.
 * - 서버리스(Vercel)에는 계속 남는 폴더가 없으므로, 학교 안 서버나 공유 저장소를 붙인 곳에서 돌린다
 *   (docs/integrations/sso-academic.md).
 */
import {
  mkdir,
  readFile,
  readdir,
  rename,
  stat,
  writeFile,
} from "node:fs/promises";
import { basename, join } from "node:path";
import { parseRosterCsv } from "@/lib/staff-ops/roster";
import type {
  AcademicRosterSource,
  RosterBatch,
  RosterBatchError,
} from "./types";

export interface CsvFolderOptions {
  dir: string;
  settleMs?: number;
  maxFiles?: number;
  now?: () => number;
}

const INBOX = "inbox";
const DONE = "done";
const FAILED = "failed";

export function createCsvFolderSource(
  options: CsvFolderOptions,
): AcademicRosterSource {
  const settleMs = options.settleMs ?? 60_000;
  const maxFiles = options.maxFiles ?? 10;
  const now = options.now ?? Date.now;
  const inbox = join(options.dir, INBOX);

  async function moveWithResult(
    name: string,
    folder: string,
    result: unknown,
  ): Promise<void> {
    const target = join(options.dir, folder);
    await mkdir(target, { recursive: true });
    // 같은 이름이 이미 있으면 시각을 붙여 덮어쓰지 않는다
    let dest = join(target, name);
    try {
      await stat(/*turbopackIgnore: true*/ dest);
      dest = join(target, `${now()}-${name}`);
    } catch {
      // 없음: 그대로 쓴다
    }
    await rename(join(inbox, name), dest);
    await writeFile(
      `${dest}.result.json`,
      `${JSON.stringify(result, null, 2)}\n`,
      "utf8",
    );
  }

  return {
    kind: "csv_folder",

    async pull() {
      await mkdir(inbox, { recursive: true });
      const names = (await readdir(inbox))
        .filter((n) => n.toLowerCase().endsWith(".csv"))
        .sort();
      const batches: RosterBatch[] = [];
      const invalid: RosterBatchError[] = [];
      for (const name of names) {
        if (batches.length + invalid.length >= maxFiles) break;
        const info = await stat(join(inbox, name));
        if (!info.isFile() || now() - info.mtimeMs < settleMs) continue;
        const parsed = parseRosterCsv(
          await readFile(join(inbox, name), "utf8"),
        );
        if (!parsed.ok) {
          invalid.push({ id: name, error: parsed.error });
          continue;
        }
        batches.push({ id: name, rows: parsed.rows, lines: parsed.lines });
      }
      return { batches, invalid };
    },

    async ack(batchId, outcome) {
      const name = basename(batchId);
      if (outcome.ok) {
        await moveWithResult(name, DONE, {
          inserted: outcome.result.inserted,
          updated: outcome.result.updated,
          errors: outcome.result.errors.map((e) => ({
            row: e.row,
            code: e.code,
          })),
        });
      } else {
        await moveWithResult(name, FAILED, { error: outcome.error });
      }
    },
  };
}
