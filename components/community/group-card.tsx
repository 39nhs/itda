/**
 * 스터디 그룹 카드 (목록·제안·내 그룹). 훅이 없어 서버·클라이언트 어디서나 쓴다.
 * 다른 그룹과 견주는 값(순위·인기)은 보이지 않는다. 인원과 자리, 가입 방식만.
 */
import { Lock, Users } from "lucide-react";
import Link from "next/link";
import { Badge } from "@/components/ui/badge";
import type { GroupSummary } from "@/lib/community";
import { JOB_CATEGORY } from "@/lib/codes";
import { t } from "@/lib/i18n";

export function GroupCard({
  group,
  showMine = false,
}: {
  group: GroupSummary;
  showMine?: boolean;
}) {
  const full = group.member_count >= group.capacity;
  const job = group.job_tag ? JOB_CATEGORY.label(group.job_tag) : undefined;
  const region = group.region
    ? (
        {
          daegu_gyeongbuk: t("graduate.community.region.daegu_gyeongbuk"),
          capital: t("graduate.community.region.capital"),
          other: t("graduate.community.region.other"),
          online: t("graduate.community.region.online"),
        } as Record<string, string>
      )[group.region]
    : undefined;

  return (
    <Link
      href={`/groups/${group.id}`}
      className="flex flex-col gap-2 rounded-xl border bg-card p-4 outline-none hover:bg-muted focus-visible:ring-3 focus-visible:ring-ring/50"
    >
      <span className="flex flex-wrap items-center gap-2">
        <Badge variant="secondary">
          {t(`graduate.community.kind.${group.kind}`)}
        </Badge>
        {group.visibility === "private" ? (
          <Lock
            aria-label={t("graduate.community.groups.card.private")}
            className="size-4 text-muted-foreground"
          />
        ) : null}
        <span className="font-semibold">{group.name}</span>
      </span>
      {group.description ? (
        <span className="line-clamp-2 text-sm text-muted-foreground">
          {group.description}
        </span>
      ) : null}
      <span className="flex flex-wrap items-center gap-x-3 gap-y-1 text-sm">
        <span className="inline-flex items-center gap-1">
          <Users aria-hidden className="size-4 text-primary" />
          {t("graduate.community.groups.card.members", {
            count: group.member_count,
            capacity: group.capacity,
          })}
        </span>
        {full ? (
          <span className="text-muted-foreground">
            {t("graduate.community.groups.card.full")}
          </span>
        ) : null}
        <span className="text-muted-foreground">
          {group.visibility === "public"
            ? t("graduate.community.groups.card.public")
            : t("graduate.community.groups.card.private")}
        </span>
        {job ? <span className="text-muted-foreground">{job}</span> : null}
        {region ? (
          <span className="text-muted-foreground">{region}</span>
        ) : null}
      </span>
      {group.reasons && group.reasons.length > 0 ? (
        <span className="flex flex-wrap gap-1.5">
          {group.reasons.map((r) => (
            <Badge key={r} variant="outline">
              {t(`graduate.community.groups.suggest.reason_${r}`)}
            </Badge>
          ))}
        </span>
      ) : null}
      {showMine ? <MineStatus group={group} /> : null}
    </Link>
  );
}

function MineStatus({ group }: { group: GroupSummary }) {
  let text: string;
  if (group.my_status === "pending")
    text = t("graduate.community.groups.mine.pending");
  else if (group.my_status === "declined")
    text = t("graduate.community.groups.mine.declined");
  else if (group.status === "dormant")
    text = t("graduate.community.groups.mine.dormant");
  else if (group.attended_this_week)
    text = t("graduate.community.groups.mine.attended");
  else text = t("graduate.community.groups.mine.notAttended");
  return (
    <span className="flex flex-wrap gap-2 text-sm font-medium text-primary">
      {text}
      {group.is_owner ? (
        <span className="text-muted-foreground">
          · {t("graduate.community.groups.mine.owner")}
        </span>
      ) : null}
    </span>
  );
}
