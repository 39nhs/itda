import Form from "next/form";
import { JOB_CATEGORY, PROGRAM_TYPE } from "@/lib/codes";
import type { MessageKey } from "@/lib/i18n";
import { getT } from "@/lib/i18n-server";
import {
  DEADLINE_FILTERS,
  SORT_OPTIONS,
  type ProgramFilters,
} from "@/lib/programs/filters";

const selectClass =
  "h-11 w-full rounded-lg border border-input bg-background px-3 text-sm outline-none focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring/50";

/**
 * 유형·직무·마감 거르기와 정렬. 주소 검색어(GET)로 보내므로 자바스크립트 없이도 되고,
 * 새로 고치거나 주소를 공유해도 같은 목록이 나온다.
 */
export async function ProgramFiltersForm({
  filters,
}: {
  filters: ProgramFilters;
}) {
  const t = await getT();
  return (
    <Form
      action="/programs"
      aria-label={t("graduate.programs.list.filtersLabel")}
      className="grid grid-cols-2 gap-3"
    >
      <label className="flex flex-col gap-1 text-sm font-medium">
        {t("graduate.programs.list.typeLabel")}
        <select
          name="type"
          defaultValue={filters.type ?? ""}
          className={selectClass}
        >
          <option value="">{t("graduate.programs.list.typeAll")}</option>
          {PROGRAM_TYPE.options.map((o) => (
            <option key={o.value} value={o.value}>
              {o.label}
            </option>
          ))}
        </select>
      </label>
      <label className="flex flex-col gap-1 text-sm font-medium">
        {t("graduate.programs.list.jobLabel")}
        <select
          name="job"
          defaultValue={filters.job ?? ""}
          className={selectClass}
        >
          <option value="">{t("graduate.programs.list.jobAll")}</option>
          {JOB_CATEGORY.options.map((o) => (
            <option key={o.value} value={o.value}>
              {o.label}
            </option>
          ))}
        </select>
      </label>
      <label className="flex flex-col gap-1 text-sm font-medium">
        {t("graduate.programs.list.deadlineLabel")}
        <select
          name="deadline"
          defaultValue={filters.deadline}
          className={selectClass}
        >
          {DEADLINE_FILTERS.map((d) => (
            <option key={d} value={d}>
              {t(`graduate.programs.list.deadline.${d}` as MessageKey)}
            </option>
          ))}
        </select>
      </label>
      <label className="flex flex-col gap-1 text-sm font-medium">
        {t("graduate.programs.list.sortLabel")}
        <select name="sort" defaultValue={filters.sort} className={selectClass}>
          {SORT_OPTIONS.map((s) => (
            <option key={s} value={s}>
              {t(`graduate.programs.list.sort.${s}` as MessageKey)}
            </option>
          ))}
        </select>
      </label>
      <button
        type="submit"
        className="col-span-2 h-11 rounded-lg border border-border bg-background text-sm font-medium outline-none hover:bg-muted focus-visible:ring-3 focus-visible:ring-ring/50"
      >
        {t("graduate.programs.list.applyFilters")}
      </button>
    </Form>
  );
}
