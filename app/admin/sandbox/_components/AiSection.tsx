"use client"

import { useRef, useState, type FormEvent } from "react"
import { canUse, dayLabel, FEATURE_LABEL, LOCK_COPY, memberLock, remainingLabel } from "@/app/ai-budget/memberBudget"
import { RefreshButton, ResourceView } from "@/app/trainer/shared"
import { useAccountResource } from "@/app/trainer/useAccountResource"
import { Button, EmptyState, Notice, Section, Surface, TextAreaField } from "@/components/ui"
import { AI_NOT_READY_COPY } from "@/lib/axios/aiReadiness"
import { aiBlock, blockCopy, isAiNotReady } from "@/lib/axios/paidAccess"
import { aiErrorMessage } from "@/utils/aiRequestError"
import type { DietAnswer, DietItem } from "../_lib/sandboxContract"
import type { PersonaSession } from "../_lib/sandboxSession"

const describe = ({ kcal, proteinG }: DietItem): string =>
    [kcal === null ? "열량 정보 없음" : `${Math.round(kcal)}kcal`, ...(proteinG === null ? [] : [`단백질 ${Math.round(proteinG)}g`])].join(" · ")

/**
 * The AI allowance, which is the owner's own for every persona, and one real AI request. Nothing is sent before the button
 * is pressed. A new `visit` reads the counts again, because the routine tab uses them too.
 */
export function AiSection({ session, visit }: { session: PersonaSession; visit: number }) {
    const budget = useAccountResource(session.id, session.getBudget)
    const [seen, setSeen] = useState(visit)
    if (visit !== seen) {
        setSeen(visit)
        budget.reload()
    }
    const [text, setText] = useState("")
    const [answer, setAnswer] = useState<DietAnswer | null>(null)
    const [error, setError] = useState<string | null>(null)
    const [busy, setBusy] = useState(false)
    const pending = useRef<AbortController | null>(null)

    // Old counts unlock nothing: AI stays closed while they reload and after a failure.
    const allowed = budget.data !== null && !budget.loading && !budget.error && canUse(budget.data, ["DIET"])

    const send = async (event: FormEvent) => {
        event.preventDefault()
        const request = text.trim()
        if (pending.current || !allowed || !request) return
        const controller = new AbortController()
        pending.current = controller
        setBusy(true)
        setAnswer(null)
        setError(null)
        try {
            setAnswer(await session.parseDiet(request, controller.signal))
        } catch (cause) {
            const block = aiBlock(cause)
            setError(isAiNotReady(cause) ? AI_NOT_READY_COPY : block ? blockCopy[block] : aiErrorMessage(cause, "parse"))
        }
        pending.current = null
        setBusy(false)
        budget.reload()
    }

    return (
        <div className="page-stack">
            <Section title="오늘 남은 AI 횟수" action={<RefreshButton resource={budget} label="AI 횟수" />}>
                <ResourceView resource={budget} errorTitle="AI 횟수를 확인하지 못했어요">
                    {(data) => {
                        if (budget.error) return null
                        const lock = memberLock(data)
                        return (
                            <>
                                {lock && <Notice title={LOCK_COPY[lock].title}>{LOCK_COPY[lock].body}</Notice>}
                                <Surface padded={false}>
                                    <ul className="divide-y divide-hairline">
                                        {data.limits.map(({ feature, limit, used }) => (
                                            <li key={feature} className="flex items-center justify-between gap-3 px-4 py-3 text-body-sm tabular-nums">
                                                <span className="min-w-0">
                                                    <span className="block font-bold text-ink">{FEATURE_LABEL[feature]}</span>
                                                    <span className="text-ink-2">
                                                        하루 {limit}회 중 {used}회 사용
                                                    </span>
                                                </span>
                                                <span className="shrink-0 font-bold text-ink">{remainingLabel(data, feature)}</span>
                                            </li>
                                        ))}
                                    </ul>
                                </Surface>
                                <p className="text-body-sm text-ink-2">
                                    {dayLabel(data.dayKst)} 기준, 소유자 계정의 실제 횟수예요. 세 역할이 함께 쓰고, 역할을 바꾸거나 초기화해도 늘지 않아요.
                                </p>
                            </>
                        )
                    }}
                </ResourceView>
            </Section>

            <Section title="AI 식단 분석 해보기">
                <Surface>
                    <form className="flex flex-col gap-4" onSubmit={(event) => void send(event)}>
                        <TextAreaField
                            label="먹은 음식"
                            hint="예: 점심에 제육볶음 한 그릇"
                            value={text}
                            maxLength={500}
                            readOnly={busy}
                            autoComplete="off"
                            onChange={(event) => setText(event.target.value)}
                        />
                        <p className="text-body-sm text-ink">누르면 실제 AI에 보내고, 소유자 계정의 횟수와 AI 예산을 써요. 이 화면에서는 결과를 저장하지 않아요.</p>
                        <Button type="submit" variant="primary" size="lg" block loading={busy} disabled={!allowed || !text.trim()}>
                            AI로 분석
                        </Button>
                        {busy && (
                            <Button variant="ghost" block onClick={() => pending.current?.abort()}>
                                기다리지 않기
                            </Button>
                        )}
                    </form>
                </Surface>
                {error && <Notice tone="danger">{error}</Notice>}
                {answer?.fallback && <Notice title="AI 대신 기본 분석을 썼어요">AI가 답하지 못해 서버의 기본 분석 결과를 보여드려요.</Notice>}
                {answer &&
                    (answer.items.length === 0 ? (
                        <EmptyState title="찾은 음식이 없어요" body="음식 이름과 양을 함께 적어 보세요." />
                    ) : (
                        <Surface padded={false}>
                            <ul aria-label="분석한 음식" className="divide-y divide-hairline">
                                {answer.items.map((item, index) => (
                                    <li key={index} className="px-4 py-3">
                                        <p className="text-body font-bold break-words text-ink">{item.name}</p>
                                        <p className="text-body-sm text-ink-2 tabular-nums">{describe(item)}</p>
                                    </li>
                                ))}
                            </ul>
                        </Surface>
                    ))}
            </Section>
        </div>
    )
}
