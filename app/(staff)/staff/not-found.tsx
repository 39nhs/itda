import { NotFoundView } from "@/components/layout/status-view";

/** 상담사·관리자 화면에서 notFound()를 부른 경우. 메뉴는 그대로 두고 본문만 바꾼다. */
export default function StaffNotFound() {
  return <NotFoundView homeHref="/staff/dashboard" />;
}
