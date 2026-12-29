"use client"

import Link from "next/link"
import { useCallback, useEffect, useRef, useState } from "react"
import { Dumbbell, Loader2, Send, X } from "lucide-react"
import { useRouter } from "next/navigation"
import { AiBudgetStatus, useAiBudget } from "@/app/ai-budget/AiBudgetStatus"
import { AiOutageNotice } from "@/app/ai-budget/AiOutageNotice"
import { runForAccount } from "@/app/trainer/session"
import { Button, ButtonLink, EmptyState, Notice, Section, Surface } from "@/components/ui"
import { useSignedIn } from "@/hooks/useLogin"
import AxiosController from "@/lib/axios/AxiosController"
import { AI_REQUEST_TIMEOUT_MS, aiErrorMessage } from "@/utils/aiRequestError"
import { AI_CANCEL_NOTE, aiCountNote, requestOutcome } from "@/utils/requestOutcome"
import { parseWorkoutLog, type ParsedWorkout, type ParsedWorkoutLog } from "@/utils/workoutParse"
import QuicklogTabs from "../QuicklogTabs"

const INPUT_ID = "workout-parse-input"
const EXAMPLE_INPUTS = ["벤치프레스 60kg 10회 3세트", "스쿼트 80kg 5회 5세트, 풀업 8회 3세트"]
const NOT_WRITTEN = "안 적음"

function WorkoutRow({ workout: { name, sets, weightKg, reps } }: { workout: ParsedWorkout }) {
    const values = [
        ["세트", sets === null ? NOT_WRITTEN : `${sets}세트`],
        ["무게", weightKg === null ? NOT_WRITTEN : `${weightKg}kg`],
        ["횟수", reps === null ? NOT_WRITTEN : `${reps}회`],
    ]
    return (
        <li className="flex flex-col gap-2 px-4 py-3">
            <p className="break-words text-body-sm font-bold text-ink">{name}</p>
            <dl className="grid grid-cols-3 gap-2">
                {values.map(([label, value]) => (
                    <div key={label} className="min-w-0">
                        <dt className="text-caption text-ink-2">{label}</dt>
                        <dd className="text-body-sm font-bold tabular-nums text-ink">{value}</dd>
                    </div>
                ))}
            </dl>
        </li>
    )
}

/**
 * Reads the exercises out of a sentence and shows them for checking. That is all: the result is neither saved nor kept on
 * the device. Mount it with the login as its key.
 */
export default function WorkoutTextParser() {
    const router = useRouter()
    const budget = useAiBudget()
    const allowed = budget.canUse("WORKOUT")
    const accountId = useSignedIn()?.accountId ?? null
    const [text, setText] = useState("")
    const [isLoading, setIsLoading] = useState(false)
    const [error, setError] = useState<{ message: string; countNote: string | null } | null>(null)
    /** The user stopped waiting. */
    const [stopped, setStopped] = useState(false)
    /** With the sentence it came from, since the field can be edited afterwards. */
    const [result, setResult] = useState<{ source: string; log: ParsedWorkoutLog } | null>(null)
    const requestRef = useRef<AbortController | null>(null)

    // Also runs when another account signs in, because the login is the key.
    useEffect(() => () => requestRef.current?.abort(), [])

    // The results replace the loading controls, so the focus would otherwise be lost.
    const focusResults = useCallback((node: HTMLDivElement | null) => {
        if (node && (document.activeElement === document.body || document.activeElement?.id === INPUT_ID)) node.focus()
    }, [])

    const handleParse = async () => {
        const source = text.trim()
        // The ref closes the gap before the next render: Enter and the button in one frame are one request.
        if (!allowed || !source || accountId === null || requestRef.current) return
        const controller = new AbortController()
        requestRef.current = controller
        setIsLoading(true)
        setError(null)
        setStopped(false)

        try {
            const data = await runForAccount(accountId, () =>
                AxiosController.post<unknown>("/api/ai/parse-log", { text: source }, { timeout: AI_REQUEST_TIMEOUT_MS, signal: controller.signal }),
            )
            // Only a readable answer replaces the one on screen.
            const log = parseWorkoutLog(data)
            if (!controller.signal.aborted) setResult({ source, log })
        } catch (err) {
            const message = aiErrorMessage(err, "workout")
            if (message) setError({ message, countNote: aiCountNote(requestOutcome(err)) })
            else setStopped(true)
        } finally {
            requestRef.current = null
            budget.reload()
            setIsLoading(false)
        }
    }

    const canSend = allowed && !isLoading && text.trim().length > 0

    return (
        <main className="work-area flex h-full min-h-0 flex-1 flex-col bg-ground">
            <header className="flex shrink-0 items-center justify-between gap-3 border-b border-hairline px-4 py-3">
                <div className="flex min-w-0 items-center gap-3">
                    <span className="flex size-10 shrink-0 items-center justify-center rounded-control bg-tint text-brand">
                        <Dumbbell className="size-5" aria-hidden />
                    </span>
                    <div className="min-w-0">
                        <h1 className="text-title-sm font-bold text-ink">운동 문장 분석</h1>
                        <p className="text-body-sm text-ink-2 short:sr-only">오늘 한 운동을 적으면 이름·세트·무게·횟수로 나눠요</p>
                    </div>
                </div>
                <button
                    type="button"
                    onClick={() => router.push("/workout")}
                    aria-label="운동 화면으로 돌아가기"
                    className="-mr-2 inline-flex size-11 shrink-0 items-center justify-center rounded-control text-ink-2 hover:bg-surface"
                >
                    <X className="size-5" aria-hidden />
                </button>
            </header>
            <QuicklogTabs current="/ai_quicklog/workout" />

            <div className="flex min-h-0 flex-1 flex-col gap-4 overflow-y-auto px-4 py-4">
                <AiBudgetStatus budget={budget} features={["WORKOUT"]} />
                <AiOutageNotice view={budget.view} features={["WORKOUT"]} />
                <p className="text-body-sm text-ink-2">
                    분석 결과는 확인용이고 저장되지 않아요. 기록은{" "}
                    <Link href="/workout" className="inline-flex min-h-11 items-center font-bold text-ink underline underline-offset-2">
                        운동 화면
                    </Link>
                    에서 직접 남겨 주세요.
                </p>
                {error && (
                    <Notice tone="danger" title="분석하지 못했어요">
                        <p>{error.message}</p>
                        {error.countNote && <p className="mt-1">{error.countNote}</p>}
                        {result && <p className="mt-1">이전에 분석한 결과는 아래에 그대로 있어요.</p>}
                    </Notice>
                )}
                {stopped && <Notice>{AI_CANCEL_NOTE}</Notice>}

                {allowed && !result && !isLoading && !error && text === "" && (
                    <Section title="이렇게 적어 보세요">
                        <div className="flex flex-col gap-2">
                            {EXAMPLE_INPUTS.map((example) => (
                                <Button
                                    key={example}
                                    onClick={() => {
                                        setText(example)
                                        document.getElementById(INPUT_ID)?.focus()
                                    }}
                                >
                                    {example}
                                </Button>
                            ))}
                        </div>
                    </Section>
                )}

                {isLoading && (
                    <Surface tone="sunken" className="flex items-center gap-3" aria-busy="true">
                        <Loader2 className="size-5 shrink-0 animate-spin text-ink-2 motion-reduce:animate-none" aria-hidden />
                        <p className="min-w-0 flex-1 text-body-sm text-ink" role="status" aria-live="polite">
                            운동을 하나씩 나누고 있어요
                        </p>
                        <Button variant="ghost" className="-mr-2 shrink-0" onClick={() => requestRef.current?.abort()}>
                            취소
                        </Button>
                    </Surface>
                )}

                {result && !isLoading && (
                    <div ref={focusResults} tabIndex={-1} role="region" aria-label="운동 분석 결과" className="flex flex-col gap-4 pb-2">
                        {result.log.fallback && (
                            <Notice title="AI 서버에 연결하지 못해 간단 분석으로 정리했어요">운동 이름과 숫자가 맞는지 한 번 확인해 주세요.</Notice>
                        )}
                        <Section title="분석 결과 확인">
                            <p className="break-words text-body-sm text-ink-2">적은 문장: {result.source}</p>
                            {result.log.workouts.length > 0 ? (
                                <>
                                    <Surface padded={false}>
                                        <ul className="divide-y divide-hairline">
                                            {result.log.workouts.map((workout, index) => (
                                                <WorkoutRow key={index} workout={workout} />
                                            ))}
                                        </ul>
                                    </Surface>
                                    <p className="text-caption text-ink-2">틀리게 나눌 수 있으니 적은 문장과 비교해 주세요. 계획이나 하지 않은 운동은 빠져요.</p>
                                </>
                            ) : (
                                <EmptyState title="찾은 운동이 없어요" body="운동 이름과 세트·무게·횟수를 함께 적어 다시 보내 주세요." />
                            )}
                        </Section>
                        {result.log.hasDiet && (
                            <Notice title="문장에 음식도 있어요">
                                <p>음식은 여기에서 정리하지 않아요.</p>
                                <ButtonLink href="/ai_quicklog" className="mt-2">
                                    식단 분석으로 가기
                                </ButtonLink>
                            </Notice>
                        )}
                    </div>
                )}
            </div>

            <div className="shrink-0 border-t border-hairline bg-ground px-4 pb-[max(0.75rem,env(safe-area-inset-bottom))] pt-3">
                <div className="chat-composer">
                    <label htmlFor={INPUT_ID} className="sr-only">
                        오늘 한 운동
                    </label>
                    <textarea
                        id={INPUT_ID}
                        value={text}
                        onChange={(e) => setText(e.target.value)}
                        onKeyDown={(e) => {
                            if (e.key === "Enter" && !e.shiftKey && !e.nativeEvent.isComposing) {
                                e.preventDefault()
                                if (canSend) handleParse()
                            }
                        }}
                        placeholder={allowed || isLoading ? "오늘 한 운동을 적어 주세요" : "지금은 보낼 수 없어요"}
                        disabled={!allowed || isLoading}
                        rows={1}
                        className="field-sizing-content min-h-11 max-h-32 min-w-0 flex-1 resize-none overflow-y-auto rounded-control border border-rail bg-ground px-3 py-2.5 text-body leading-6 text-ink [scrollbar-width:thin] placeholder:text-ink-2 hover:border-ink-3 focus:border-ink focus:outline-none disabled:bg-surface"
                    />
                    <button
                        type="button"
                        onClick={handleParse}
                        disabled={!canSend}
                        aria-label="운동 분석 보내기"
                        className="inline-flex size-11 shrink-0 items-center justify-center rounded-control bg-brand text-white transition-[filter] duration-150 hover:brightness-110 disabled:cursor-not-allowed disabled:bg-rail"
                    >
                        <Send className="size-5" aria-hidden />
                    </button>
                </div>
            </div>
        </main>
    )
}
