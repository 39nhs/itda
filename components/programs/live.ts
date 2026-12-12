"use client";

/**
 * 실시간 경쟁률과 서버 시각 (클라이언트 훅).
 *
 * 경쟁률 (설계서 "경쟁률 표시", "동시 접속 처리"):
 * - program_stats는 뷰라 Realtime으로 직접 구독할 수 없다. 바탕 테이블(programs·applications·wishlists,
 *   supabase_realtime 발행에 들어 있음)의 변경을 구독해 신호가 오면 program_stats를 다시 읽는다.
 * - postgres_changes는 구독자의 RLS를 따르므로 졸업생은 남의 신청·담기 변경을 받지 못한다
 *   (core_tables 마이그레이션 주석). 그래서 주기적으로도 다시 읽는다(POLL_MS, 임의 값).
 * - 다시 읽기와 다시 그리기는 각각 1초에 한 번까지만 한다. 값이 같으면 다시 그리지 않는다.
 * - 화면을 떠나면 구독·타이머를 모두 정리한다.
 */
import { useEffect, useMemo, useRef, useState } from "react";
import { getServerTime } from "@/lib/actions/programs";
import { sameStats, STATS_COLUMNS, toStats } from "@/lib/programs/stats";
import { throttle } from "@/lib/programs/throttle";
import type { ProgramStatsRow } from "@/lib/programs/types";
import { bestClockOffset } from "@/lib/programs/view";
import { createBrowserSupabaseClient } from "@/lib/supabase/client";
import { getSupabaseEnv } from "@/lib/supabase/env";

/** 다시 그리는 최소 간격 (설계서: 1초에 한 번까지만) */
export const REDRAW_INTERVAL_MS = 1000;
/** 다른 사람의 신청을 반영하려고 다시 읽는 주기 (임의 값) */
export const POLL_MS = 15_000;
/** postgres_changes in 필터에 넣을 수 있는 값 수 (Supabase 제한 100) */
const MAX_FILTER_IDS = 100;

type StatsMap = Record<string, ProgramStatsRow>;

function toMap(list: ProgramStatsRow[]): StatsMap {
  return Object.fromEntries(list.map((s) => [s.program_id, s]));
}

/**
 * 서버가 처음 준 통계 위에 실시간으로 받은 값을 얹어 돌려준다.
 * 서버가 화면을 새로 그려 initial이 바뀌면(신청·취소 뒤 refresh) 실시간 값을 비우고 서버 값을 쓴다.
 */
export function useLiveProgramStats(initial: ProgramStatsRow[]): StatsMap {
  const [base, setBase] = useState(initial);
  const [live, setLive] = useState<StatsMap>({});
  if (base !== initial) {
    setBase(initial);
    setLive({});
  }
  const baseMap = useMemo(() => toMap(base), [base]);
  const idsKey = useMemo(
    () =>
      base
        .map((s) => s.program_id)
        .sort()
        .join(","),
    [base],
  );

  useEffect(() => {
    const ids = idsKey ? idsKey.split(",") : [];
    if (ids.length === 0 || !getSupabaseEnv()) return;
    const supabase = createBrowserSupabaseClient();
    let disposed = false;
    const pending: StatsMap = {};

    const flush = throttle(() => {
      if (disposed) return;
      const updates = { ...pending };
      for (const k of Object.keys(pending)) delete pending[k];
      setLive((prev) => {
        let changed = false;
        const next = { ...prev };
        for (const [id, s] of Object.entries(updates)) {
          if (!sameStats(prev[id], s)) {
            next[id] = s;
            changed = true;
          }
        }
        return changed ? next : prev;
      });
    }, REDRAW_INTERVAL_MS);

    const refetch = throttle(() => {
      void supabase
        .from("program_stats")
        .select(STATS_COLUMNS)
        .in("program_id", ids)
        .then(({ data, error }) => {
          if (disposed || error || !Array.isArray(data)) return;
          for (const r of data as Record<string, unknown>[]) {
            const s = toStats(r);
            pending[s.program_id] = s;
          }
          flush();
        });
    }, REDRAW_INTERVAL_MS);

    const filterFor = (column: string) =>
      ids.length <= MAX_FILTER_IDS
        ? `${column}=in.(${ids.join(",")})`
        : undefined;
    const channel = supabase
      .channel(`program-stats:${Math.random().toString(36).slice(2)}`)
      .on(
        "postgres_changes",
        {
          event: "*",
          schema: "public",
          table: "programs",
          filter: filterFor("id"),
        },
        () => refetch(),
      )
      .on(
        "postgres_changes",
        {
          event: "*",
          schema: "public",
          table: "applications",
          filter: filterFor("program_id"),
        },
        () => refetch(),
      )
      .on(
        "postgres_changes",
        {
          event: "*",
          schema: "public",
          table: "wishlists",
          filter: filterFor("program_id"),
        },
        () => refetch(),
      )
      .subscribe();

    const poll = setInterval(() => {
      if (document.visibilityState === "visible") refetch();
    }, POLL_MS);
    const onVisible = () => {
      if (document.visibilityState === "visible") refetch();
    };
    document.addEventListener("visibilitychange", onVisible);

    return () => {
      disposed = true;
      flush.cancel();
      refetch.cancel();
      clearInterval(poll);
      document.removeEventListener("visibilitychange", onVisible);
      void supabase.removeChannel(channel);
    };
  }, [idsKey]);

  return useMemo(() => ({ ...baseMap, ...live }), [baseMap, live]);
}

/**
 * 서버 시각 기준 지금(ms).
 * - 처음에는 서버가 화면을 그린 시각(initialServerNow)을 써서 서버·브라우저 첫 화면이 같게 한다.
 * - 화면이 뜨면(sync) 서버 시각을 세 번 물어 이 기기 시계와의 차이를 구하고, 그 차이로 tickMs마다 지금을 갱신한다.
 *   기기 시계를 바꿔도 서버 시각 기준은 그대로다 (오픈 판정은 서버가 다시 한다).
 * - wakeAt(서버 시각 ms)을 주면 그 순간에 한 번 더 갱신한다 (오픈 시각에 버튼을 바로 열려고).
 */
export function useServerClock(
  initialServerNow: number,
  {
    tickMs = 1000,
    sync = true,
    wakeAt = null,
  }: { tickMs?: number; sync?: boolean; wakeAt?: number | null } = {},
) {
  const [now, setNow] = useState(initialServerNow);
  const [synced, setSynced] = useState(!sync);
  const offsetRef = useRef<number | null>(null);

  useEffect(() => {
    let disposed = false;
    // 동기화 전에는 서버가 그린 시각과의 차이로 대충 맞춘다 (스트리밍 지연만큼 늦게 가므로 버튼이 일찍 열리지 않는다)
    if (offsetRef.current == null)
      offsetRef.current = initialServerNow - Date.now();
    const tick = () => {
      if (!disposed) setNow(Date.now() + (offsetRef.current ?? 0));
    };
    const timer = setInterval(tick, tickMs);
    const first = setTimeout(tick, 0);

    if (sync) {
      void (async () => {
        const samples: {
          sentAt: number;
          serverNow: number;
          receivedAt: number;
        }[] = [];
        for (let i = 0; i < 3 && !disposed; i++) {
          try {
            const sentAt = Date.now();
            const serverNow = await getServerTime();
            samples.push({ sentAt, serverNow, receivedAt: Date.now() });
          } catch {
            break;
          }
        }
        const offset = bestClockOffset(samples);
        if (disposed) return;
        if (offset != null) offsetRef.current = offset;
        setSynced(true);
        tick();
      })();
    }
    return () => {
      disposed = true;
      clearInterval(timer);
      clearTimeout(first);
    };
  }, [initialServerNow, tickMs, sync]);

  useEffect(() => {
    if (wakeAt == null) return;
    const delay = wakeAt - (Date.now() + (offsetRef.current ?? 0));
    if (delay <= 0 || delay > 2 ** 31 - 1) return;
    // 경계에서 한 틱 늦게 깨도록 조금 더한다 (서버보다 먼저 열리지 않게)
    const timer = setTimeout(
      () => setNow(Date.now() + (offsetRef.current ?? 0)),
      delay + 20,
    );
    return () => clearTimeout(timer);
  }, [wakeAt]);

  return { now, synced };
}
