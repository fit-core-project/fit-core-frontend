"use client"

import { useMemo, useRef, useState } from "react"
import { grantStatus } from "@/app/privacy/trainer/privacyView"
import { kstClock } from "@/app/pt-calendar/calendar"
import { OutcomeNotice, type Outcome } from "@/app/trainer/members/useMembershipAction"
import { ConfirmSheet, RefreshButton, ResourceView } from "@/app/trainer/shared"
import { dayText, shareErrorStatus } from "@/app/trainer/shares/shareText"
import { Button, Notice, Section, Surface, TextField } from "@/components/ui"
import type { DietLogRequest } from "@/types/project"
import { quicklogSaveLabel } from "@/utils/quicklogDraft"
import { mealFacts, mealNames, requestFacts, type ReviewedMeal } from "../_lib/mealReview"
import type { PtApi } from "../pt/api"
import { Question } from "../pt/OwnRecords"
import { refusedText, type UnsureRecord } from "../pt/recordBook"
import { isUnanswered, useServerState, useSingleFlight } from "../pt/resource"

type Gate = "open" | "noLink" | "noConsent"

const CLOSED: Record<Exclude<Gate, "open">, { title: string; body: string }> = {
    noLink: {
        title: "트레이너와 연결된 회원만 저장할 수 있어요",
        body: "분석 결과는 볼 수 있어요. ‘연결’ 탭에서 신청하고 트레이너 역할로 승인한 뒤 다시 열어 주세요.",
    },
    noConsent: {
        title: "민감정보 공유 동의가 먼저 필요해요",
        body: "‘PT’ 탭의 기록 공유에서 안내를 읽고 직접 동의해 주세요. 그전에는 식단을 저장하거나 불러오지 않아요.",
    },
}

/** The server takes a meal without either of them, so this screen has to ask. */
async function readGate(api: PtApi): Promise<Gate> {
    const [links, consents] = await Promise.all([api.links(), api.consents()])
    if (links.length === 0) return "noLink"
    const sensitive = consents.find(({ purpose }) => purpose === "SENSITIVE")
    return sensitive && grantStatus(sensitive, consents) === "granted" ? "open" : "noConsent"
}

/** Exactly what the member is asked about, and nothing else is sent. */
interface Asked {
    requests: DietLogRequest[]
    left: ReviewedMeal[]
}

/**
 * Saving an analysis, one request per confirmation. The server cannot recognise a request that comes twice, so one
 * without an answer is never sent again by itself: saving stays closed until the member has looked at the list.
 * Keep it above whatever a reload takes off the screen, or that knowledge is lost. `onStored` drops the analysis.
 */
export function useMealBook(api: PtApi, onStored: () => void) {
    const { busy: saving, run } = useSingleFlight()
    const [date, setDate] = useState(() => kstClock().date)
    const [round, setRound] = useState(0)
    const [asked, setAsked] = useState<Asked | null>(null)
    const [unsure, setUnsure] = useState<UnsureRecord | null>(null)
    const [outcome, setOutcome] = useState<Outcome | null>(null)
    /** What was sent last. A tap that comes before the screen has changed still finds it here. */
    const sent = useRef<Asked | null>(null)

    const reload = () => setRound((n) => n + 1)
    const finish = (settled: Outcome) => {
        setAsked(null)
        setOutcome(settled)
        reload()
    }

    const save = () =>
        run(async () => {
            if (!asked || unsure || sent.current === asked) return
            const { requests } = asked
            const { logDate } = requests[0]
            const name = mealNames(requests)
            const label = `${dayText(logDate)} 식단 ‘${name}’`
            setOutcome(null)
            // Asked again right before the save: the answer on screen can be old.
            const gate = await readGate(api).catch(() => null)
            if (gate !== "open") {
                const why = gate ? CLOSED[gate].title : "연결과 동의를 확인하지 못했어요. 잠시 뒤 다시 저장해 주세요"
                return finish({ tone: "danger", text: `저장하지 않았어요. ${why}.` })
            }
            sent.current = asked
            try {
                await api.createMeals(requests)
            } catch (cause) {
                if (isUnanswered(cause)) {
                    const text = `${label} 기록이 저장됐는지 확인하지 못했어요. 두 번 저장되지 않게 다시 보내지 않았어요. 아래 목록에 있는지 먼저 확인해 주세요.`
                    const notice: Outcome = { tone: "danger", text }
                    setUnsure({ kind: "DIET", date: logDate, name, notice })
                    return finish(notice)
                }
                const refused = shareErrorStatus(cause) === 400
                const text = refused ? "저장되지 않았어요. 서버가 이 값을 받지 않았어요. 음식과 양을 다시 적어 분석해 주세요." : refusedText(cause)
                return finish({ tone: "danger", text })
            }
            onStored()
            finish({
                tone: "info",
                text: `${label} 기록을 저장했어요. 공유되지는 않았어요. 공유하려면 ‘PT’ 탭의 기록 공유를 새로고침한 뒤 직접 골라 주세요.`,
            })
        })

    return {
        date,
        setDate,
        /** Changes with every reload, so it belongs into the key of whatever shows the records. */
        round,
        reload,
        asked,
        ask: setAsked,
        close: () => !saving && setAsked(null),
        save,
        saving,
        unsure,
        /** What the member found in the list. A meal that is missing is still only sent by a new confirmation. */
        settle: (found: boolean) => {
            if (found) onStored()
            setUnsure(null)
            finish({
                tone: "info",
                text: found
                    ? "이미 저장된 식단이에요. 다시 저장하지 않았어요."
                    : "분석 결과는 그대로 있어요. 앞선 요청이 늦게 저장됐을 수 있으니 새로 불러온 목록을 한 번 더 보고, 없을 때만 저장 버튼을 다시 눌러 주세요.",
            })
        },
        outcome,
        clearOutcome: () => setOutcome(null),
    }
}

export type MealBook = ReturnType<typeof useMealBook>

interface MealRecordsProps {
    api: PtApi
    book: MealBook
    visit: number
    /** The analysis on screen, for the day of the book. Empty when there is none. */
    meals: ReviewedMeal[]
}

/** Members only: the save of an analysis and what the server has for the day. */
export function MealRecords({ visit, ...props }: MealRecordsProps) {
    const { book } = props
    const { asked } = book
    return (
        <Section title="내 식단 기록" action={<RefreshButton resource={{ loading: false, reload: book.reload }} label="내 식단 기록" />}>
            <ConfirmSheet
                open={asked !== null}
                title="식단에 저장할까요?"
                description={asked ? `${dayText(asked.requests[0].logDate)} · 음식 ${asked.requests.length}개` : ""}
                confirmLabel="저장하기"
                busy={book.saving}
                onConfirm={() => void book.save()}
                onClose={book.close}
            >
                {asked && (
                    <div className="flex flex-col gap-3">
                        <ul aria-label="저장할 음식" className="divide-y divide-hairline">
                            {asked.requests.map((request, index) => (
                                <Food key={index} name={request.foodName} facts={requestFacts(request)} className="py-3 first:pt-0" />
                            ))}
                        </ul>
                        <LeftOut meals={asked.left} />
                        <p className="text-body-sm text-ink-2">
                            이 값으로 저장돼요. AI가 추정한 음식은 탄수화물·단백질·지방으로 열량을 다시 계산해서 분석 결과와 다를 수 있어요. 저장해도 공유되지 않아요.
                        </p>
                    </div>
                )}
            </ConfirmSheet>
            <OutcomeNotice outcome={book.outcome} />
            {/* A new visit asks again: the consent is given on another tab while this one stays mounted. */}
            <Gated key={`${visit}:${book.round}`} {...props} />
        </Section>
    )
}

/** Nothing of the member's meals is read or offered for saving before the link and the consent are confirmed. */
function Gated({ api, book, meals }: Omit<MealRecordsProps, "visit">) {
    const load = useMemo(() => () => readGate(api), [api])
    const gate = useServerState("gate", load)
    const { date, unsure, saving } = book
    return (
        <ResourceView resource={gate} errorTitle="연결과 동의를 확인하지 못했어요">
            {(state) =>
                state !== "open" ? (
                    <Notice title={CLOSED[state].title}>{CLOSED[state].body}</Notice>
                ) : (
                    <>
                        <TextField
                            label="식단 날짜"
                            type="date"
                            value={date}
                            max={kstClock().date}
                            // The question about an uncertain save belongs to the day it was for.
                            disabled={saving || unsure !== null}
                            onChange={(event) => event.target.value && book.setDate(event.target.value)}
                        />
                        {!unsure && meals.length > 0 && <SaveButton book={book} meals={meals} />}
                        <SavedMeals key={date} api={api} book={book} />
                    </>
                )
            }
        </ResourceView>
    )
}

function SaveButton({ book, meals }: { book: MealBook; meals: ReviewedMeal[] }) {
    const requests = meals.flatMap(({ request }) => (request ? [request] : []))
    const left = meals.filter(({ request }) => request === null)
    const { label, disabled } = quicklogSaveLabel(book.date, kstClock().date)
    return (
        <div className="flex flex-col gap-2">
            <LeftOut meals={left} />
            <Button
                variant="primary"
                size="lg"
                block
                loading={book.saving}
                disabled={disabled || requests.length === 0}
                onClick={() => book.ask({ requests, left })}
            >
                {requests.length === 0 ? "저장할 수 있는 음식이 없어요" : label}
            </Button>
        </div>
    )
}

function LeftOut({ meals }: { meals: ReviewedMeal[] }) {
    if (meals.length === 0) return null
    return (
        <Notice title="저장에서 빠지는 음식이 있어요">
            <ul>
                {meals.map(({ name, problem }, index) => (
                    <li key={index} className="break-words">
                        {`${name}: ${problem}`}
                    </li>
                ))}
            </ul>
        </Notice>
    )
}

function Food({ name, facts, className }: { name: string; facts: string; className: string }) {
    return (
        <li className={className}>
            <p className="text-body font-bold break-words text-ink">{name}</p>
            <p className="text-body-sm break-words text-ink-2 tabular-nums">{facts}</p>
        </li>
    )
}

/** What the server has for one day. Mount with a key per reload and day, so nothing older is ever shown. */
function SavedMeals({ api, book }: { api: PtApi; book: MealBook }) {
    const { date, unsure } = book
    const load = useMemo(() => () => api.meals(date), [api, date])
    const saved = useServerState(date, load)
    return (
        <ResourceView resource={saved} errorTitle="저장된 식단을 불러오지 못했어요">
            {(found) => (
                <>
                    {unsure && <Question record={unsure} page={{ records: [], last: true }} onSettle={book.settle} />}
                    {found.length === 0 ? (
                        <Surface tone="sunken">
                            <p className="text-body-sm text-ink-2">{`${dayText(date)}에 저장된 식단이 없어요.`}</p>
                        </Surface>
                    ) : (
                        <Surface padded={false}>
                            <ul aria-label="저장된 식단" className="divide-y divide-hairline">
                                {found.map((meal) => (
                                    <Food key={meal.id} name={meal.foodName} facts={mealFacts(meal)} className="px-4 py-3" />
                                ))}
                            </ul>
                        </Surface>
                    )}
                </>
            )}
        </ResourceView>
    )
}
