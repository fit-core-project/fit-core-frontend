"use client"

import Link from "next/link"
import { Activity, ChevronRight, ClipboardList, Dumbbell, ShieldCheck, UserCog, Users, type LucideIcon } from "lucide-react"
import { isTrainerEnabled } from "@/app/trainer/flag"
import AdminToday from "./_components/AdminToday"
import { AUDIT_PAGE, DELEGATION_PATH, OPERATIONS_PAGE, TRAINERS_PATH } from "./accounts/_lib/consoleModel"
import { AiBudgetAdminEntry } from "./ai-budget/AiBudgetAdminEntry"

export default function AdminPage() {
    const enabled = isTrainerEnabled()
    return (
        <main className="page-width page-body">
            <h1 className="page-title mb-6">관리자 대시보드</h1>
            <div className={enabled ? "page-grid" : undefined}>
                {enabled && <AdminToday />}
                <section aria-labelledby="admin-menu" className="flex min-w-0 flex-col gap-3">
                    <h2 id="admin-menu" className="text-title-sm font-bold text-ink">
                        관리 메뉴
                    </h2>
                    {enabled && (
                        <>
                            <DashboardLink
                                href="/admin/accounts"
                                icon={Users}
                                title="회원·계정 관리"
                                body="회원 검색, 역할 변경, 이용 정지·복구"
                            />
                            <DashboardLink href={TRAINERS_PATH} icon={UserCog} title="트레이너 관리" body="회원 정원 정하기. 소유자는 초대와 AI 크레딧 지급" />
                            <DashboardLink href={OPERATIONS_PAGE} icon={Activity} title="운영 지표" body="소유자 전용. AI 사용량, 백업, 서버 상태" />
                            <DashboardLink href={AUDIT_PAGE} icon={ClipboardList} title="관리 이력" body="누가 언제 무엇을 바꿨는지 확인" />
                            <DashboardLink href={DELEGATION_PATH} icon={ShieldCheck} title="관리자 위임" body="소유자 전용. 운영자 초대와 권한 회수" />
                            <AiBudgetAdminEntry />
                        </>
                    )}
                    <DashboardLink href="/admin/exercises" icon={Dumbbell} title="운동 데이터 관리" body="추천에 쓰는 운동 추가, 수정, 삭제" />
                </section>
            </div>
        </main>
    )
}

type DashboardLinkProps = { href: string; icon: LucideIcon; title: string; body: string }

function DashboardLink({ href, icon: Icon, title, body }: DashboardLinkProps) {
    return (
        <Link
            href={href}
            className="flex min-h-16 w-full items-center gap-3 rounded-panel border border-hairline bg-ground px-4 py-3 hover:bg-surface active:bg-hairline"
        >
            <span className="flex size-10 shrink-0 items-center justify-center rounded-control bg-surface text-ink-2">
                <Icon className="size-5" aria-hidden />
            </span>
            <span className="min-w-0 flex-1">
                <span className="block text-body font-bold text-ink">{title}</span>
                <span className="block text-body-sm text-ink-2">{body}</span>
            </span>
            <ChevronRight className="size-5 shrink-0 text-ink-3" aria-hidden />
        </Link>
    )
}
