"use client"

import { useState, useEffect, useMemo, useRef } from "react"
import Link from "next/link"
import { AiBudgetStatus, useAiBudget } from "@/app/ai-budget/AiBudgetStatus"
import { AiOutageNotice } from "@/app/ai-budget/AiOutageNotice"
import { useRouter } from "next/navigation"
import { ArrowLeft, RefreshCw } from "lucide-react"
import AnatomyModel from "@/app/components/AnatomyModel"
import { RoutineFormState, WEIGHTED_EQUIPMENT, assembleRoutineRequest } from "@/utils/requestAssembler"
import { isTrainerEnabled } from "@/app/trainer/flag"
import { getUserPreferences } from "@/services/userDataService"
import { generateRoutine } from "@/services/aiRoutineService"
import { GenerateState } from "@/types/state"
import { generateAndCommitRoutine } from "./generateAndCommit"
import { needsOverwriteConfirm, OVERWRITE_CONFIRM_COPY } from "@/utils/activeWorkout"
import {
    classifyGenerateError,
    equipmentLabel,
    generateErrorCopy,
    generateFailedReasonLabel,
    goalLabel,
    muscleLabel,
    type GenerateErrorKind,
} from "@/utils/displayLabels"
import { aiCountNote, requestOutcome, type RequestOutcome } from "@/utils/requestOutcome"
import type { RouteLine } from "@/utils/routeLine"
import { Button, Notice, Section, Sheet, Skeleton, Surface, TextAreaField, ToggleChip } from "@/components/ui"

type Equipment = "BARBELL" | "DUMBBELL" | "MACHINE" | "CABLE" | "BODYWEIGHT"
const DEFAULT_AVAILABLE_EQUIPMENT: Equipment[] = ["BARBELL", "DUMBBELL", "MACHINE", "CABLE", "BODYWEIGHT"]

const LOADING_MESSAGES = [
    "선택한 운동 부위를 기준으로 루틴을 구성하고 있어요.",
    "컨디션과 장비 정보를 반영해 운동 순서를 조정하고 있어요.",
    "무리하지 않도록 세트와 반복 수를 맞추는 중이에요.",
    "운동 흐름이 자연스럽도록 루틴을 정리하고 있어요.",
    "잠시만 기다려 주세요. 오늘 수행할 수 있는 루틴을 준비하고 있어요.",
    "선택한 조건에 맞춰 대체 운동 가능성을 확인하고 있어요.",
    "운동 강도와 휴식 구성을 점검하고 있어요.",
]

// Only weighted gear is a real choice: bodyweight exercises are always allowed by BE/AI, so a 맨몸 chip would do nothing.
const EQUIPMENTS: readonly Equipment[] = WEIGHTED_EQUIPMENT

const GOALS: RoutineFormState["goal"][] = ["hypertrophy", "strength", "fatLoss", "recomposition", "generalFitness"]

const PRESET_GROUPS = {
    PUSH: ["chest", "front-deltoids", "triceps"],
    PULL: ["upper-back", "trapezius", "biceps", "forearm", "back-deltoids"],
    LEGS: ["quadriceps", "hamstring", "gluteal", "calves", "adductor", "abductors"],
    CORE: ["abs", "lower-back", "obliques"],
}

const PRESETS: { key: keyof typeof PRESET_GROUPS; label: string; line: RouteLine }[] = [
    { key: "PUSH", label: "밀기", line: "push" },
    { key: "PULL", label: "당기기", line: "pull" },
    { key: "LEGS", label: "하체", line: "legs" },
    { key: "CORE", label: "코어", line: "core" },
]

const GOAL_MAP: Record<string, RoutineFormState["goal"]> = {
    strength: "strength",
    hypertrophy: "hypertrophy",
    fatLoss: "fatLoss",
    recomposition: "recomposition",
    generalFitness: "generalFitness",
}

const normalizeTimeAvailable = (value: unknown): number => {
    const parsed = typeof value === "number" ? value : Number(value)
    if (!Number.isFinite(parsed) || parsed <= 0) return 60
    return Math.min(120, Math.max(30, Math.round(parsed / 15) * 15))
}

export default function RoutineGenerator() {
    const router = useRouter()
    const budget = useAiBudget()
    const allowed = budget.canUse("ROUTINE")
    const [status, setStatus] = useState<GenerateState>("idle")
    const [isPrefsLoading, setIsPrefsLoading] = useState(true)
    const [isUsingDefaultEquipment, setIsUsingDefaultEquipment] = useState(false)
    const [loadingMsgIndex, setLoadingMsgIndex] = useState(0)
    const [leaveConfirmOpen, setLeaveConfirmOpen] = useState(false)
    const [overwriteConfirmOpen, setOverwriteConfirmOpen] = useState(false)
    /** The user already chose to replace the unfinished workout; retries don't ask again. */
    const overwriteConfirmedRef = useRef(false)
    const cancelledRef = useRef(false)
    /** Held from the press until the request ends, and kept after a success while the next page opens. */
    const submittingRef = useRef(false)
    const [errorKind, setErrorKind] = useState<GenerateErrorKind>("unknown")
    const [errorOutcome, setErrorOutcome] = useState<RequestOutcome>("unknown")
    const [hardFailReasonCode, setHardFailReasonCode] = useState<string | null>(null)

    const [formData, setFormData] = useState<RoutineFormState>({
        targetMuscles: [],
        equipment: DEFAULT_AVAILABLE_EQUIPMENT,
        timeAvailable: 60,
        painAreas: [],
        domsData: {},
        goal: "hypertrophy",
        userNote: "",
        targetSplitLabel: undefined,
        readinessLevel: "normal",
    })

    // AnatomyModel용 데이터 상태 (선택된 근육은 1, 아니면 없는 것으로 취급)
    const [targetModelData, setTargetModelData] = useState<Record<string, number>>({})

    const domsSummary = useMemo(() => {
        const count = Object.keys(formData.domsData).length
        return count > 0 ? `컨디션 체크에서 ${count}개 부위에 피로가 있다고 했어요.` : ""
    }, [formData.domsData])

    useEffect(() => {
        const savedDoms = localStorage.getItem("fitcore_doms_data")
        const savedPainAreas = localStorage.getItem("fitcore_pain_areas")

        // 1. "undefined" 문자열과 파싱 에러를 막아주는 안전망 함수
        const safeParse = <T,>(value: string | null, fallback: T): T => {
            if (!value || value === "undefined") return fallback
            try {
                return JSON.parse(value) as T
            } catch {
                return fallback
            }
        }

        // 2. 안전망 함수를 통과시켜서 파싱
        const parsedDoms = safeParse<Record<string, number>>(savedDoms, {})
        const parsedPainAreas = safeParse<string[]>(savedPainAreas, [])

        getUserPreferences()
            .then((prefs) => {
                const hasProfileEquipment = !!(prefs.equipment && prefs.equipment.length > 0)
                setIsUsingDefaultEquipment(!hasProfileEquipment)
                setFormData((prev) => ({
                    ...prev,
                    domsData: parsedDoms,
                    painAreas: parsedPainAreas,
                    timeAvailable: normalizeTimeAvailable(prefs.timeAvailable),
                    equipment: hasProfileEquipment ? (prefs.equipment as RoutineFormState["equipment"]) : prev.equipment,
                    goal: GOAL_MAP[prefs.goal] ?? "hypertrophy",
                }))
            })
            .catch(() => {
                setIsUsingDefaultEquipment(true)
                setFormData((prev) => ({
                    ...prev,
                    domsData: parsedDoms,
                    painAreas: parsedPainAreas,
                }))
            })
            .finally(() => setIsPrefsLoading(false))
    }, [])

    // The browser's back button leaves without the sheet below: a late result must not replace the active routine.
    useEffect(() => {
        cancelledRef.current = false
        return () => {
            cancelledRef.current = true
        }
    }, [])

    useEffect(() => {
        if (status !== "loading") return
        const interval = setInterval(() => {
            setLoadingMsgIndex((prev) => (prev + 1) % LOADING_MESSAGES.length)
        }, 1800)
        return () => {
            clearInterval(interval)
            setLoadingMsgIndex(0)
        }
    }, [status])

    const handlePresetClick = (groupKey: keyof typeof PRESET_GROUPS) => {
        const musclesToAdd = PRESET_GROUPS[groupKey]

        setTargetModelData((prev) => {
            const newData = { ...prev }
            musclesToAdd.forEach((m) => {
                newData[m] = 1
            })
            return newData
        })

        setFormData((prev: RoutineFormState) => {
            const current = new Set(prev.targetMuscles)
            musclesToAdd.forEach((m) => current.add(m))
            return { ...prev, targetMuscles: Array.from(current), targetSplitLabel: groupKey.toLowerCase() }
        })
    }

    const handleTargetMuscleClick = (muscleName: string) => {
        setTargetModelData((prev) => {
            const newData = { ...prev }
            if (newData[muscleName]) delete newData[muscleName]
            else newData[muscleName] = 1
            return newData
        })

        setFormData((prev: RoutineFormState) => {
            const current = prev.targetMuscles
            if (current.includes(muscleName)) {
                return { ...prev, targetMuscles: current.filter((m: string) => m !== muscleName) }
            } else {
                return {
                    ...prev,
                    targetMuscles: [...current, muscleName],
                    targetSplitLabel: prev.targetSplitLabel ?? "custom",
                }
            }
        })
    }

    const handleResetClick = () => {
        setTargetModelData({})
        setFormData((prev: RoutineFormState) => ({ ...prev, targetMuscles: [], targetSplitLabel: undefined }))
    }

    const toggleArrayItem = (key: keyof RoutineFormState, value: string) => {
        setFormData((prev: RoutineFormState) => {
            const currentArray = prev[key] as string[]
            if (currentArray.includes(value)) {
                return { ...prev, [key]: currentArray.filter((item) => item !== value) }
            } else {
                return { ...prev, [key]: [...currentArray, value] }
            }
        })
    }

    const handleClose = () => {
        if (status === "loading") {
            setLeaveConfirmOpen(true)
            return
        }
        router.push("/ai_routine")
    }

    const leaveGenerating = () => {
        // The request keeps running server-side; this makes its late result a no-op.
        cancelledRef.current = true
        router.push("/ai_routine")
    }

    // `confirmed` is true only from the overwrite sheet; click handlers pass an event here.
    const handleSubmit = async (confirmed?: unknown) => {
        if (!allowed || submittingRef.current) return
        if (confirmed === true) overwriteConfirmedRef.current = true
        if (!overwriteConfirmedRef.current && needsOverwriteConfirm()) {
            setOverwriteConfirmOpen(true)
            return
        }
        setOverwriteConfirmOpen(false)
        cancelledRef.current = false
        submittingRef.current = true
        setStatus("loading")
        try {
            const payload = assembleRoutineRequest(formData)
            // The previous routine's program link is cleared only once the new routine is written.
            const outcome = await generateAndCommitRoutine(payload, generateRoutine, () => cancelledRef.current)
            if (outcome.kind === "cancelled") return
            if (outcome.kind === "hardFailed") {
                submittingRef.current = false
                setHardFailReasonCode(outcome.reasonCode)
                setStatus("hardFailed")
                return
            }
            setStatus(outcome.draft.isFallback ? "fallback" : "success")
            router.push("/routine/draft")
        } catch (err) {
            submittingRef.current = false
            if (cancelledRef.current) return
            setErrorKind(classifyGenerateError(err))
            setErrorOutcome(requestOutcome(err))
            setLeaveConfirmOpen(false)
            setStatus("retryableFailed")
        } finally {
            budget.reload()
        }
    }

    const hasTargets = formData.targetMuscles.length > 0
    const errorCopy =
        errorKind === "paidUnavailable" && errorOutcome === "notSent"
            ? { ...generateErrorCopy(errorKind), title: "요청을 보내지 않았어요", description: "AI를 쓸 수 있는지 확인하지 못했거나, 지금은 쓸 수 없어요." }
            : generateErrorCopy(errorKind)
    const isBlocked = errorKind === "approvalRequired" || errorKind === "dailyLimit" || errorKind === "paidUnavailable"
    // The check before sending can fail for a moment. The server's own refusal stays final.
    const canRetry = isBlocked ? errorOutcome === "notSent" && allowed : errorCopy.retryable
    const countNote = aiCountNote(errorOutcome)

    return (
        <main className="page-width flex min-h-full flex-col bg-ground">
            <header className="sticky top-0 z-20 flex items-center gap-1 border-b border-hairline bg-ground py-2 sm:py-4">
                <button
                    type="button"
                    onClick={handleClose}
                    aria-label="컨디션 체크로 돌아가기"
                    className="inline-flex size-11 items-center justify-center rounded-control text-ink-2 hover:bg-surface"
                >
                    <ArrowLeft className="size-5" aria-hidden />
                </button>
                <h1 className="min-w-0 flex-1 truncate text-title-sm font-bold text-ink">루틴 세부 설정</h1>
                <span aria-label="3단계 중 2단계" className="flex items-center gap-1 pr-1 text-body-sm font-bold text-brand">
                    2 / 3
                </span>
            </header>

            <div className="grid flex-1 content-start gap-6 py-5 min-[896px]:grid-cols-2 min-[896px]:gap-x-12">
                <div className="flex min-w-0 flex-col gap-4">
                    <AiBudgetStatus budget={budget} features={["ROUTINE"]} />
                    <AiOutageNotice view={budget.view} features={["ROUTINE"]} />
                    {isPrefsLoading ? (
                        <div aria-busy="true" className="flex flex-col gap-2">
                            <span className="sr-only">내 운동 설정을 불러오는 중이에요</span>
                            <Skeleton className="h-4 w-2/3" />
                            <Skeleton className="h-4 w-1/2" />
                        </div>
                    ) : (
                        domsSummary && <Notice>{domsSummary} 그 부위는 AI가 운동량을 줄여요.</Notice>
                    )}

                    <Section
                        title="오늘 운동 부위"
                        action={
                            <Button
                                variant="ghost"
                                onClick={handleResetClick}
                                disabled={!hasTargets}
                                icon={<RefreshCw className="size-4" aria-hidden />}
                            >
                                초기화
                            </Button>
                        }
                    >
                        <div role="group" aria-label="분할로 한 번에 고르기" className="grid grid-cols-4 gap-2">
                            {PRESETS.map((preset) => (
                                <ToggleChip
                                    key={preset.key}
                                    line={preset.line}
                                    pressed={PRESET_GROUPS[preset.key].every((m) => formData.targetMuscles.includes(m))}
                                    onClick={() => handlePresetClick(preset.key)}
                                    className="px-1!"
                                >
                                    {preset.label}
                                </ToggleChip>
                            ))}
                        </div>

                        <Surface tone="sunken">
                            <AnatomyModel data={targetModelData} onMuscleClick={handleTargetMuscleClick} mode="target" />
                        </Surface>

                        <p className="text-body-sm text-ink-2">
                            {hasTargets
                                ? `고른 부위: ${formData.targetMuscles.map(muscleLabel).join(", ")}`
                                : "인체도에서 부위를 누르거나 분할을 고르세요."}
                        </p>
                    </Section>
                </div>
                <div className="page-stack">
                    <Section
                        title="운동 시간"
                        action={<span className="text-title font-extrabold tabular-nums text-brand">{formData.timeAvailable}분</span>}
                    >
                        <div>
                            <label htmlFor="time-available" className="sr-only">
                                운동 시간(분)
                            </label>
                            <input
                                id="time-available"
                                type="range"
                                min="30"
                                max="120"
                                step="15"
                                value={formData.timeAvailable}
                                aria-valuetext={`${formData.timeAvailable}분`}
                                onChange={(e) => setFormData({ ...formData, timeAvailable: parseInt(e.target.value) })}
                                className="min-h-11 w-full cursor-pointer accent-brand"
                            />
                            <div className="flex justify-between text-caption text-ink-2" aria-hidden>
                                <span>30분</span>
                                <span>120분</span>
                            </div>
                        </div>
                    </Section>

                    <Section title="훈련 목표">
                        <div role="group" aria-label="훈련 목표, 하나만 고르기" className="flex flex-wrap gap-2">
                            {GOALS.map((goal) => (
                                <ToggleChip key={goal} pressed={formData.goal === goal} onClick={() => setFormData({ ...formData, goal })}>
                                    {goalLabel(goal)}
                                </ToggleChip>
                            ))}
                        </div>
                    </Section>

                    <Section title="사용할 장비">
                        {isUsingDefaultEquipment && (
                            <Notice>
                                프로필에 장비 설정이 없어 모든 장비를 쓸 수 있다고 보고 만들어요.{" "}
                                <Link href="/my?tab=workout" className="font-bold underline underline-offset-2">
                                    장비 설정하기
                                </Link>
                            </Notice>
                        )}
                        <p className="text-body-sm text-ink-2">맨몸 운동은 장비 선택과 상관없이 항상 넣을 수 있어요.</p>
                        <div role="group" aria-label="사용할 장비, 여러 개 고르기" className="flex flex-wrap gap-2">
                            {EQUIPMENTS.map((value) => (
                                <ToggleChip
                                    key={value}
                                    pressed={formData.equipment?.includes(value) ?? false}
                                    onClick={() => toggleArrayItem("equipment", value)}
                                >
                                    {equipmentLabel(value)}
                                </ToggleChip>
                            ))}
                        </div>
                    </Section>

                    <TextAreaField
                        label="AI 코치에게 남길 말"
                        optional
                        rows={4}
                        value={formData.userNote}
                        onChange={(e) => setFormData({ ...formData, userNote: e.target.value })}
                        placeholder="예: 무릎이 안 좋으니 스쿼트는 빼 주세요."
                    />

                    <p className="text-caption text-ink-2">
                        루틴과 중량은 참고용 안내예요. 의학적 진단이나 치료를 대신하지 않아요. 운동 중 통증이나 이상이 느껴지면
                        바로 멈추세요.
                    </p>
                </div>
            </div>

            <div className="sticky bottom-0 z-10 mx-auto mt-auto w-full max-w-xl border-t border-hairline bg-ground pb-[max(1rem,env(safe-area-inset-bottom))] pt-3">
                {!hasTargets && <p className="mb-2 text-caption text-ink-2">운동할 부위를 하나 이상 고르세요.</p>}
                <Button variant="primary" size="lg" block onClick={handleSubmit} disabled={!hasTargets || !allowed} loading={status === "loading" || status === "success" || status === "fallback"}>
                    루틴 만들기
                </Button>
            </div>

            <Sheet
                open={status === "retryableFailed"}
                onClose={() => setStatus("idle")}
                title={errorCopy.title}
                description={errorCopy.description}
                footer={
                    isBlocked ? (
                        <div className="grid gap-2">
                            {canRetry && (
                                <Button variant="primary" size="lg" block onClick={handleSubmit} icon={<RefreshCw className="size-4" aria-hidden />}>
                                    다시 시도하기
                                </Button>
                            )}
                            {isTrainerEnabled() && errorKind === "approvalRequired" && (
                                <Button variant="primary" size="lg" block onClick={() => router.push("/trainer/members")}>
                                    회원 신청과 상태 보기
                                </Button>
                            )}
                            <Button variant="secondary" size="lg" block onClick={() => router.push("/workout")}>
                                내 운동으로 이동
                            </Button>
                        </div>
                    ) : canRetry ? (
                        <Button
                            variant="primary"
                            size="lg"
                            block
                            disabled={!allowed}
                            onClick={handleSubmit}
                            icon={<RefreshCw className="size-4" aria-hidden />}
                        >
                            다시 시도하기
                        </Button>
                    ) : (
                        <Button variant="primary" size="lg" block onClick={() => setStatus("idle")}>
                            조건 바꾸기
                        </Button>
                    )
                }
            >
                <div className="flex flex-col gap-3">
                    <p className="text-body-sm text-ink-2">고른 조건은 그대로 남아 있어요.{countNote && ` ${countNote}`}</p>
                    {/* The page behind the sheet is inert, so the current count and its "다시 확인" are repeated here. */}
                    {status === "retryableFailed" && (
                        <>
                            <AiBudgetStatus budget={budget} features={["ROUTINE"]} />
                            <AiOutageNotice view={budget.view} features={["ROUTINE"]} />
                        </>
                    )}
                </div>
            </Sheet>

            <Sheet
                open={status === "hardFailed"}
                onClose={() => setStatus("idle")}
                title="루틴을 만들 수 없어요"
                description={generateFailedReasonLabel(hardFailReasonCode)}
                footer={
                    <Button variant="primary" size="lg" block onClick={() => setStatus("idle")}>
                        조건 바꾸기
                    </Button>
                }
            >
                <p className="text-body-sm text-ink-2">운동 부위나 장비를 바꾼 뒤 다시 만들어 보세요.</p>
            </Sheet>

            <Sheet
                open={leaveConfirmOpen}
                onClose={() => setLeaveConfirmOpen(false)}
                title="루틴 만들기를 그만둘까요?"
                description="지금 나가면 만들던 루틴은 저장되지 않아요. 이미 보낸 요청은 횟수에 포함될 수 있어요."
                footer={
                    <div className="flex gap-2">
                        <Button variant="secondary" size="lg" block onClick={() => setLeaveConfirmOpen(false)}>
                            계속 기다리기
                        </Button>
                        <Button variant="danger" size="lg" block onClick={leaveGenerating}>
                            나가기
                        </Button>
                    </div>
                }
            >
                <p className="text-body-sm text-ink-2">조금만 기다리면 루틴이 완성돼요.</p>
            </Sheet>

            <Sheet
                open={overwriteConfirmOpen}
                onClose={() => setOverwriteConfirmOpen(false)}
                title={OVERWRITE_CONFIRM_COPY.title}
                description={OVERWRITE_CONFIRM_COPY.description}
                footer={
                    <div className="flex gap-2">
                        <Button variant="primary" size="lg" block onClick={() => router.push("/ai_routine/player")}>
                            {OVERWRITE_CONFIRM_COPY.resume}
                        </Button>
                        <Button variant="secondary" size="lg" block onClick={() => handleSubmit(true)}>
                            {OVERWRITE_CONFIRM_COPY.replace}
                        </Button>
                    </div>
                }
            >
                <p className="text-body-sm text-ink-2">새로 시작하면 지금 조건으로 루틴을 만들어요.</p>
            </Sheet>

            {/* 로딩: 루틴 확인 화면 모양의 전체 화면 스켈레톤 */}
            {status === "loading" && (
                <div className="fixed inset-0 z-50 flex justify-center bg-ink/20">
                    <div aria-busy="true" className="h-full w-full max-w-[480px] overflow-y-auto bg-ground">
                        <div className="sticky top-0 flex items-start justify-between gap-3 border-b border-hairline bg-ground px-4 py-4">
                            <div className="min-w-0">
                                <p className="text-body font-bold text-ink">루틴을 만들고 있어요</p>
                                <p role="status" aria-live="polite" className="mt-1 text-body-sm text-ink-2">
                                    {LOADING_MESSAGES[loadingMsgIndex]}
                                </p>
                            </div>
                            <Button variant="ghost" className="-mr-2 shrink-0" onClick={() => setLeaveConfirmOpen(true)}>
                                그만두기
                            </Button>
                        </div>
                        <ol className="flex flex-col px-4 py-5" aria-hidden>
                            {[72, 56, 64, 48].map((titleWidth, i) => (
                                <li key={i} className="flex gap-3">
                                    <div className="flex w-4 flex-col items-center">
                                        <span className="mt-1 size-4 shrink-0 rounded-full border-[3px] border-rail bg-ground" />
                                        {i < 3 && <span className="w-1 flex-1 bg-rail" />}
                                    </div>
                                    <div className="flex flex-1 flex-col gap-2 pb-6">
                                        <Skeleton className="h-5" style={{ width: `${titleWidth}%` }} />
                                        <Skeleton className="h-4 w-1/3" />
                                        <Skeleton className="h-11 w-full" />
                                    </div>
                                </li>
                            ))}
                        </ol>
                    </div>
                </div>
            )}
        </main>
    )
}
