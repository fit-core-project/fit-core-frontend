"use client"

import Link from "next/link"
import { AiBudgetAdminEntry } from "./ai-budget/AiBudgetAdminEntry"
import { isTrainerEnabled } from "@/app/trainer/flag"
import { ChevronRight, Dumbbell, Users, type LucideIcon } from "lucide-react"
import { useAuthStore } from "@/store/authStore"

export default function AdminPage() {
    const user = useAuthStore((state) => state.user)

    return (
        <div className="flex flex-1 flex-col bg-ground px-4 pb-10 pt-6">
            <h1 className="text-headline font-bold text-ink">관리자 대시보드</h1>
            <p className="mt-1 text-body-sm text-ink-2">로그인 계정 {user?.email}</p>
            <div className="mt-6 grid gap-3">
                {isTrainerEnabled() && (
                    <DashboardLink
                        href="/admin/accounts"
                        icon={Users}
                        title="회원·계정 관리"
                        body="회원 목록 검색, 역할 변경, 이용 정지·복구, 트레이너 정원"
                    />
                )}
                {isTrainerEnabled() && <AiBudgetAdminEntry />}
                <DashboardLink
                    href="/admin/exercises"
                    icon={Dumbbell}
                    title="운동 데이터 관리"
                    body="exercise_tier 운동 목록 추가·수정·삭제"
                />
            </div>
        </div>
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
