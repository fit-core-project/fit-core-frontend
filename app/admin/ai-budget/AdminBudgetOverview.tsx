"use client"

import { useState, type ReactNode } from "react"
import { AdminMenu } from "@/app/admin/accounts/_components/AdminNav"
import { Notice, Section, Surface, Tag } from "@/components/ui"
import { ADMIN_AI_BUDGET_PATH, loadAdminBudget } from "@/app/ai-budget/budgetApi"
import { BudgetClosed, BudgetRefresh } from "@/app/ai-budget/BudgetClosed"
import type { AdminBudget } from "@/app/ai-budget/contract"
import { useBudget } from "@/app/ai-budget/useBudget"
import { formatKstDateTime } from "@/app/trainer/format"
import { formatExpiry, formatUsd, LEVEL_TAG, POOL_LABEL, poolGauge, summarize, type Gauge } from "./adminBudget"

/** Read-only: limits, cycles and payments cannot be changed from here. */
export function AdminBudgetOverview() {
    const { view, reload } = useBudget(loadAdminBudget)
    // The server answers only the owner here, so an answer opens the menu. A later check or a failed one keeps it in place.
    const [owner, setOwner] = useState(false)
    const closed = view.status === "off" || view.status === "session" || view.status === "wrongRole"
    if (view.status === "ready" && !owner) setOwner(true)
    if (closed && owner) setOwner(false)
    return (
        <div className="page-stack">
            {owner && <AdminMenu owner className="-mb-3" />}
            <div className="flex min-h-11 flex-wrap items-center justify-between gap-2">
                <p className="text-body-sm text-ink-2">
                    {view.status === "ready" && `${formatKstDateTime(new Date(view.checkedAt).toISOString())}에 확인했어요`}
                </p>
                <BudgetRefresh view={view} onRefresh={reload} />
            </div>
            {view.status === "ready" ? (
                <AdminBudgetView budget={view.budget} checkedAt={view.checkedAt} />
            ) : (
                <BudgetClosed view={view} loginPath={ADMIN_AI_BUDGET_PATH} />
            )}
        </div>
    )
}

export function AdminBudgetView({ budget, checkedAt }: { budget: AdminBudget; checkedAt: number }) {
    const prepaid = budget.mode === "PREPAID"
    const { level, title, body, total } = summarize(budget, checkedAt)
    const testReservation = budget.externalTestReservationUsd
    // The last 5% is never spendable, so an amount there would be misleading.
    const available = (value: string, ...gauges: (Gauge | null)[]) =>
        level === "OFF" || gauges.some((gauge) => gauge?.level === "STOP") ? "쓸 수 없음" : formatUsd(value, "down")

    return (
        <>
            <Notice tone={level === "OK" || level === "OFF" ? "info" : "danger"} title={title}>
                <p>{body}</p>
                {budget.blockReason && <p>차단 사유 코드: {budget.blockReason}</p>}
            </Notice>

            <Section title="앱이 계산한 추정액(USD)">
                <p className="text-body-sm text-ink-2">
                    요청마다 가장 비싼 단가로 계산한 값이에요. OpenAI가 실제로 청구한 금액이 아니에요. 쓴 금액은 센트 단위로 올리고 남은 금액은
                    내려서 보여요.
                </p>
                <Surface className="flex flex-col gap-5">
                    {total && <UsageMeter gauge={total} testReserved={testReservation !== null} />}
                    <Facts
                        items={[
                            ["끝난 요청", formatUsd(budget.committedUsd, "up")],
                            ["예약 중(결과 확인 전 최대 비용)", formatUsd(budget.heldUsd, "up")],
                            // The reservation is a part of `externalUsd`, so the two rows stay together.
                            ...(testReservation === null
                                ? [["앱 밖에서 쓴 금액", formatUsd(budget.externalUsd, "up")] as [string, string]]
                                : ([
                                      ["앱 밖 합계(외부 QA 예약 포함)", formatUsd(budget.externalUsd, "up")],
                                      ["그중 외부 QA 예약액", formatUsd(testReservation, "up")],
                                  ] as [string, string][])),
                            ["QA용으로 미리 뺀 금액", formatUsd(budget.qaHeldUsd, "up")],
                            ["예비(사용 금지)", formatUsd(budget.reserveUsd, "up")],
                            ["앞으로 쓸 수 있는 추정액", available(budget.remainingUsd, total)],
                        ]}
                    />
                    {testReservation !== null && (
                        <p className="text-body-sm text-ink-2">
                            외부 QA 예약액은 앱 밖 테스트용으로 따로 잡아 둔 돈이에요. 실제로 쓰거나 청구된 금액을 뜻하지 않아요. 앞으로 쓸 수 있는
                            추정액에서는 이미 뺐어요.
                        </p>
                    )}
                </Surface>
            </Section>

            <Section title={prepaid ? "선불 공용 예산" : "무료 크레딧"}>
                <Surface className="flex flex-col gap-4">
                    <Facts
                        items={[
                            [
                                prepaid ? "예산 기준 금액" : "이번 주기에 지급된 금액",
                                budget.cycleId === null ? "확인 전" : formatUsd(budget.grantUsd, "down"),
                            ],
                            [prepaid ? "예산 주기" : "지급 주기", budget.cycleId ?? "확인 전"],
                            ["만료(한국 시간)", budget.expiresAt ? formatExpiry(budget.expiresAt) : "확인 전"],
                            [prepaid ? "실제 선불 잔액" : "현재 남은 무료 크레딧", "이 화면에서 알 수 없음"],
                        ]}
                    />
                    <p className="text-body-sm text-ink-2">
                        {prepaid ? "실제 선불 잔액은" : "실제로 남은 무료 크레딧은"} OpenAI 결제 화면에서만 볼 수 있어요. 그 화면은 늦게 갱신될 수
                        있어서 위 추정액과 다를 수 있어요.
                    </p>
                </Surface>
            </Section>

            {prepaid ? (
                <p className="text-body-sm text-ink-2">회원·트레이너·관리자가 선불 공용 예산 하나를 함께 써요.</p>
            ) : (
                <Section title="회원·트레이너 한도">
                    <p className="text-body-sm text-ink-2">
                        한도가 남아 있어도 전체 추정액을 넘겨 쓸 수 없어요. 트레이너가 늘어도 한도는 그대로예요.
                    </p>
                    {budget.pools.length === 0 ? (
                        <Surface tone="sunken" className="text-body-sm text-ink-2">
                            아직 정해진 한도가 없어요.
                        </Surface>
                    ) : (
                        <ul className="grid gap-3 sm:grid-cols-2">
                            {budget.pools.map((pool) => (
                                <li key={pool.pool} className="min-w-0">
                                    <Surface className="flex flex-col gap-4">
                                        <h3 className="text-body font-bold text-ink">{POOL_LABEL[pool.pool]}</h3>
                                        {total && <UsageMeter gauge={poolGauge(pool)} />}
                                        <Facts
                                            items={[
                                                ["한도", formatUsd(pool.limitUsd, "down")],
                                                ["끝난 요청", formatUsd(pool.committedUsd, "up")],
                                                ["예약 중", formatUsd(pool.heldUsd, "up")],
                                                ["남은 한도", available(pool.remainingUsd, total, poolGauge(pool))],
                                            ]}
                                        />
                                    </Surface>
                                </li>
                            ))}
                        </ul>
                    )}
                </Section>
            )}

            <p className="text-body-sm text-ink-2">
                {prepaid ? "예산 금액과 주기는" : "한도와 지급 주기는"} 이 화면에서 바꿀 수 없어요.
            </p>
        </>
    )
}

/**
 * The level is always written out, never shown by colour alone. `testReserved` says the percentage also counts money set
 * aside for external QA runs, which must not read as use.
 */
function UsageMeter({ gauge: { label, percent, level, tag }, testReserved = false }: { gauge: Gauge; testReserved?: boolean }) {
    const name = testReserved ? "사용·예약 비율" : "사용률"
    return (
        <div className="flex flex-col gap-2">
            <div className="flex flex-wrap items-center justify-between gap-2">
                <p className="text-body-sm text-ink">
                    {name}({testReserved ? "외부 QA 예약 포함" : "예약 포함"}) <span className="font-bold tabular-nums">{percent}%</span>
                </p>
                <Tag tone={level === "OK" ? "neutral" : "danger"}>{tag ?? LEVEL_TAG[level]}</Tag>
            </div>
            <div
                role="meter"
                aria-label={`${label} ${name}`}
                aria-valuemin={0}
                aria-valuemax={100}
                aria-valuenow={Math.min(percent, 100)}
                aria-valuetext={`${percent}%, ${tag ?? LEVEL_TAG[level]}`}
                className="h-2 overflow-hidden rounded-full bg-hairline"
            >
                <div className={level === "OK" ? "h-full bg-brand" : "h-full bg-danger"} style={{ width: `${Math.min(percent, 100)}%` }} />
            </div>
        </div>
    )
}

function Facts({ items }: { items: [label: string, value: ReactNode][] }) {
    return (
        <dl className="grid gap-x-6 gap-y-3 sm:grid-cols-2">
            {items.map(([label, value]) => (
                <div key={label} className="min-w-0">
                    <dt className="text-caption text-ink-2">{label}</dt>
                    <dd className="break-words text-body-sm font-bold tabular-nums text-ink">{value}</dd>
                </div>
            ))}
        </dl>
    )
}
