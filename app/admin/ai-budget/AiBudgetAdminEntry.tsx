"use client"

import Link from "next/link"
import { ChevronRight, Wallet } from "lucide-react"
import { Notice } from "@/components/ui"
import { ADMIN_AI_BUDGET_PATH, loadAdminBudget } from "@/app/ai-budget/budgetApi"
import { closedCopy } from "@/app/ai-budget/BudgetClosed"
import type { AdminBudget } from "@/app/ai-budget/contract"
import { useBudget, type BudgetView } from "@/app/ai-budget/useBudget"
import { summarize } from "./adminBudget"

/** For the admin dashboard: a link to the budget page, plus the in-app warning from 70% on. Owner only. */
export function AiBudgetAdminEntry() {
    const { view } = useBudget(loadAdminBudget)
    return <AdminEntryView view={view} />
}

export function AdminEntryView({ view }: { view: BudgetView<AdminBudget> }) {
    if (view.status === "off" || view.status === "session" || view.status === "wrongRole") return null
    const { level, title, body } =
        view.status === "ready" ? summarize(view.budget, view.checkedAt) : { level: "OFF" as const, ...closedCopy(view) }
    return (
        <div className="flex flex-col gap-3">
            {level !== "OK" && level !== "OFF" && (
                <Notice tone="danger" title={title}>
                    {body}
                </Notice>
            )}
            <Link
                href={ADMIN_AI_BUDGET_PATH}
                className="flex min-h-16 w-full items-center gap-3 rounded-panel border border-hairline bg-ground px-4 py-3 hover:bg-surface active:bg-hairline"
            >
                <span className="flex size-10 shrink-0 items-center justify-center rounded-control bg-surface text-ink-2">
                    <Wallet className="size-5" aria-hidden />
                </span>
                <span className="min-w-0 flex-1">
                    <span className="block text-body font-bold text-ink">AI 예산</span>
                    <span className="block text-body-sm text-ink-2">{title}</span>
                </span>
                <ChevronRight className="size-5 shrink-0 text-ink-3" aria-hidden />
            </Link>
        </div>
    )
}
