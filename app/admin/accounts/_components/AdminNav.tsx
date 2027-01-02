"use client"

import { usePathname } from "next/navigation"
import { ADMIN_AI_BUDGET_PATH } from "@/app/ai-budget/budgetApi"
import { type NavEntry, SubNav } from "@/app/trainer/ScreenHeader"
import { useAuthStore } from "@/store/authStore"
import { hasAdminRole } from "@/utils/roleHint"
import { useAccess } from "../_lib/accessSession"
import { ACCOUNTS_PAGE, AUDIT_PAGE, DELEGATION_PATH, EXERCISES_PAGE, OPERATIONS_PAGE, TRAINERS_PATH } from "../_lib/consoleModel"

const SECTIONS: readonly NavEntry[] = [
    { href: ACCOUNTS_PAGE, label: "계정 목록" },
    { href: TRAINERS_PATH, label: "트레이너" },
    { href: AUDIT_PAGE, label: "관리 이력" },
]
/** Closed to every other admin: the operations metrics, who else is an admin, and money. */
const OWNER_SECTIONS: readonly NavEntry[] = [
    { href: OPERATIONS_PAGE, label: "운영 지표" },
    { href: DELEGATION_PATH, label: "관리자 위임" },
    { href: ADMIN_AI_BUDGET_PATH, label: "AI 예산" },
]
const EXERCISES: NavEntry = { href: EXERCISES_PAGE, label: "운동 데이터" }

/** The same menu on every admin screen. It opens nothing: each screen and the server check the permission again. */
export function AdminMenu({ owner, className = "mb-6" }: { owner: boolean; className?: string }) {
    // The exercise data still needs the old role of the login token, which the account role does not include.
    const exercises = useAuthStore((state) => hasAdminRole(state.user?.role))
    const more = [...(owner ? OWNER_SECTIONS : []), ...(exercises ? [EXERCISES] : [])]
    return <SubNav label="관리자 메뉴" tabs={SECTIONS} more={more} current={usePathname()} className={className} />
}

/** Behind AccessGate, which knows from the server who the owner is. */
export default function AdminNav() {
    return <AdminMenu owner={useAccess().access.owner} />
}
