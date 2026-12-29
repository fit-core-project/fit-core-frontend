"use client"

import { Button, ButtonLink, EmptyState, Notice, Skeleton } from "@/components/ui"
import { trainerErrorMessage } from "@/app/trainer/errors"
import { buildLoginUrl } from "@/lib/axios/authRedirect"
import type { BudgetView, ClosedView } from "./useBudget"

const SESSION_COPY: Record<Extract<ClosedView, { status: "session" }>["gate"], { title: string; body: string }> = {
    login: { title: "로그인이 필요해요", body: "로그인하면 AI 이용 상태를 볼 수 있어요." },
    demo: { title: "실제 계정으로 로그인해 주세요", body: "로그아웃한 뒤 소셜 계정으로 로그인하면 AI 이용 상태를 볼 수 있어요." },
    signedOut: { title: "로그아웃됐어요", body: "새로고침한 뒤 다시 로그인해 주세요." },
    switched: { title: "로그인한 계정이 바뀌었어요", body: "새로고침하면 지금 계정으로 다시 열려요." },
}

export function closedCopy(view: ClosedView): { title: string; body: string } {
    switch (view.status) {
        case "off":
            return { title: "AI 기능이 아직 열리지 않았어요", body: "준비가 끝나면 이 자리에서 이용 상태를 볼 수 있어요." }
        case "loading":
            return { title: "AI 이용 상태를 확인하고 있어요", body: "확인이 끝날 때까지 AI는 잠겨 있어요." }
        case "session":
            return SESSION_COPY[view.gate]
        case "wrongRole":
            return { title: "이 계정으로는 볼 수 없어요", body: "전체 AI 예산은 소유자 계정에서만 볼 수 있어요." }
        case "failed": {
            const reason = view.error === "notFound" ? "아직 준비되지 않은 기능이에요." : trainerErrorMessage("load", view.error)
            return { title: "AI 이용 상태를 확인하지 못했어요", body: `${reason} 확인될 때까지 AI는 잠겨 있어요.` }
        }
    }
}

/** What a budget page shows instead of numbers. Retrying is BudgetRefresh's job, outside of what gets replaced. */
export function BudgetClosed({ view, loginPath }: { view: ClosedView; loginPath: string }) {
    const { title, body } = closedCopy(view)
    if (view.status === "loading") {
        return (
            <div role="status" className="flex flex-col gap-3">
                <span className="sr-only">{title}</span>
                <Skeleton className="h-16" />
                <Skeleton className="h-16" />
                <Skeleton className="h-16" />
            </div>
        )
    }
    if (view.status === "failed") {
        return (
            <Notice tone="danger" title={title}>
                {body}
            </Notice>
        )
    }
    const action =
        view.status !== "session" || view.gate === "demo" ? undefined : view.gate === "login" ? (
            <ButtonLink href={buildLoginUrl(loginPath)} variant="primary">
                로그인하기
            </ButtonLink>
        ) : (
            // Only a page load clears the old token this tab still holds in memory.
            <Button variant="primary" onClick={() => window.location.reload()}>
                새로고침
            </Button>
        )
    return <EmptyState title={title} body={body} action={action} />
}

/** Stays mounted while the numbers reload, so keyboard focus is not lost. Hidden when asking again cannot help. */
export function BudgetRefresh({ view, onRefresh }: { view: BudgetView<unknown>; onRefresh: () => void }) {
    if (view.status !== "loading" && view.status !== "ready" && view.status !== "failed") return null
    return (
        <Button variant="ghost" className="-mr-2" onClick={onRefresh}>
            다시 확인
        </Button>
    )
}
