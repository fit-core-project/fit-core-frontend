import type { AdminBudget, BudgetPool, BudgetState, PoolBudget } from "@/app/ai-budget/contract"

/** Rules and wording for the owner's budget overview. No React and no requests. */

type OpenLevel = Exclude<BudgetState, "OFF">

const LEVEL_ORDER: OpenLevel[] = ["OK", "WARN", "LIMIT", "STOP"]
const worse = (a: OpenLevel, b: OpenLevel): OpenLevel => (LEVEL_ORDER.indexOf(a) >= LEVEL_ORDER.indexOf(b) ? a : b)

export function percentLevel(percent: number): OpenLevel {
    if (percent >= 95) return "STOP"
    if (percent >= 85) return "LIMIT"
    return percent >= 70 ? "WARN" : "OK"
}

export const LEVEL_TAG: Record<OpenLevel, string> = { OK: "정상", WARN: "70% 경고", LIMIT: "85% 제한", STOP: "95% 차단" }
export const POOL_LABEL: Record<BudgetPool, string> = { MEMBER: "회원", TRAINER: "트레이너" }

export interface Gauge {
    tag?: string
    label: string
    /** One decimal, rounded up, so 94.96 reads as 95 and already counts as 95. */
    percent: number
    level: OpenLevel
}

const roundUp = (percent: number): number => Math.max(0, Math.ceil(percent * 10 - 1e-6)) / 10

/** Settled plus reserved cost. An empty limit counts as fully used. */
function shareOf({ committedUsd, heldUsd }: Pick<PoolBudget, "committedUsd" | "heldUsd">, limitUsd: string): number {
    const limit = Number(limitUsd)
    return limit > 0 ? ((Number(committedUsd) + Number(heldUsd)) / limit) * 100 : 100
}

/**
 * The server's percentage, unless this app's own cost already is a larger share of the whole grant. No definition of
 * "used" can be below that, so a wrong value (0.72 sent for 72) cannot hide a warning.
 */
function totalGauge(budget: AdminBudget): Gauge {
    const percent = roundUp(Math.max(budget.usedPercent, shareOf(budget, budget.grantUsd)))
    if (budget.mode === "PREPAID") {
        const level = budget.state === "OFF" ? "STOP" : budget.state
        const tag = { OK: "정상", LIMIT: "제한", WARN: "경고", STOP: "차단" }[level]
        return { label: "선불 공용", percent, level, tag }
    }
    const level = percentLevel(percent)
    return { label: "전체", percent, level: budget.state === "OFF" ? level : worse(budget.state, level) }
}

export function poolGauge(pool: PoolBudget): Gauge {
    const percent = roundUp(shareOf(pool, pool.limitUsd))
    return { label: POOL_LABEL[pool.pool], percent, level: percentLevel(percent) }
}

type ClosedReason = "cycle" | "expired" | "disabled" | "blocked"

const CLOSED_BODY: Record<ClosedReason, string> = {
    cycle: "확인된 무료 지급 주기가 없어요. 지급이 확인될 때까지 AI 호출을 막아요.",
    expired: "무료 지급 주기가 끝났어요. 새 지급이 확인될 때까지 AI 호출을 막아요.",
    disabled: "서버에서 AI 호출이 꺼져 있어요.",
    blocked: "서버가 차단 사유를 보냈어요. 사유가 없어질 때까지 막힌 것으로 봐 주세요.",
}

/** Prepaid money is not a free grant, so these two must not be called one. */
const PREPAID_CLOSED_BODY: Record<ClosedReason, string> = {
    ...CLOSED_BODY,
    cycle: "확인된 선불 공용 예산이 없어요. 예산이 확인될 때까지 AI 호출을 막아요.",
    expired: "선불 공용 예산의 사용 기간이 끝났어요. 새 예산이 확인될 때까지 AI 호출을 막아요.",
}

/** Trusts nothing but a confirmed, unexpired grant: `enabled` or `state` alone never makes the budget look usable. */
function closedReason(budget: AdminBudget, now: number): ClosedReason | null {
    if (budget.cycleId === null || budget.expiresAt === null || Number(budget.grantUsd) <= 0) return "cycle"
    if (Date.parse(budget.expiresAt) <= now) return "expired"
    if (!budget.enabled || budget.state === "OFF") return "disabled"
    // A reason together with "calls are fine" is a contradiction; read it as blocked.
    if (budget.blockReason !== null && (budget.state === "OK" || budget.state === "WARN")) return "blocked"
    return null
}

const LEVEL_BODY: Record<OpenLevel, string> = {
    OK: "70%부터 이 화면과 관리자 대시보드에 경고가 나와요.",
    WARN: "85%부터는 비용이 큰 요청이 제한돼요. 사용량을 지켜봐 주세요.",
    LIMIT: "비용이 큰 요청을 제한하는 단계예요. 95%에 닿으면 새 요청을 막아요.",
    STOP: "새 AI 요청을 막는 단계예요. 회원의 직접 기록은 계속 쓸 수 있어요.",
}

export interface BudgetSummary {
    level: BudgetState
    title: string
    body: string
    /** Null without a confirmed, running cycle: there is nothing to take a percentage of. */
    total: Gauge | null
}

/**
 * The worst of the whole budget and each pool, because a full pool stops its users while the total still looks fine.
 * A prepaid budget is shared, so its pools have no limit of their own to warn about.
 */
export function summarize(budget: AdminBudget, now: number): BudgetSummary {
    const prepaid = budget.mode === "PREPAID"
    const closed = closedReason(budget, now)
    const total = closed === "cycle" || closed === "expired" ? null : totalGauge(budget)
    if (closed || !total) {
        const body = (prepaid ? PREPAID_CLOSED_BODY : CLOSED_BODY)[closed ?? "cycle"]
        return { level: "OFF", title: "AI 호출이 막혀 있어요", body, total }
    }

    if (prepaid) {
        return {
            level: total.level,
            title: `선불 공용 예산 · ${total.tag}`,
            // With an external QA reservation the amounts are not only spending, so they must not be called that.
            body: `앱에서 집계한 ${budget.externalTestReservationUsd === null ? "사용" : "사용·예약"} 금액과 서버의 현재 이용 상태예요.`,
            total,
        }
    }
    const top = [total, ...budget.pools.map(poolGauge)].reduce((a, b) => (worse(a.level, b.level) === a.level ? a : b))
    return {
        level: top.level,
        title: top.level === "OK" ? "예산에 여유가 있어요" : `${top.label} 예산이 ${LEVEL_TAG[top.level]} 단계예요`,
        body: LEVEL_BODY[top.level],
        total,
    }
}

const KST_INSTANT = new Intl.DateTimeFormat("ko-KR", {
    timeZone: "Asia/Seoul",
    year: "numeric",
    month: "long",
    day: "numeric",
    hour: "numeric",
    minute: "2-digit",
})

export const formatExpiry = (iso: string): string => KST_INSTANT.format(new Date(iso))

/** Whole cents. Spent amounts round up and available amounts round down, so the screen never looks better than it is. */
export function formatUsd(value: string, round: "up" | "down"): string {
    const negative = value.startsWith("-")
    const [whole, fraction = ""] = value.replace("-", "").split(".")
    const hasRest = /[1-9]/.test(fraction.slice(2))
    // For a negative amount "down" means further below zero.
    const awayFromZero = hasRest && (round === "up") !== negative
    const cents = Number(whole + fraction.slice(0, 2).padEnd(2, "0")) + (awayFromZero ? 1 : 0)
    const amount = (cents / 100).toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 })
    return `${negative && cents > 0 ? "-" : ""}$${amount}`
}
