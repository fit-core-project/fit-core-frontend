"use client"

import { useEffect, useLayoutEffect, useState, useMemo, useRef, useCallback, type ChangeEvent, type KeyboardEvent as ReactKeyboardEvent } from "react"
import { useRouter } from "next/navigation"
import { ArrowDown, ArrowLeft, ArrowUp, ChevronDown,Clock, GripVertical, Minus, Plus, Repeat, Save, Search, Trash2 } from "lucide-react"
import {
    DndContext,
    closestCenter,
    PointerSensor,
    useSensor,
    useSensors,
    DragEndEvent,
} from "@dnd-kit/core"
import {
    SortableContext,
    useSortable,
    verticalListSortingStrategy,
    arrayMove,
} from "@dnd-kit/sortable"
import { CSS } from "@dnd-kit/utilities"
import { RoutineDraft, RoutineBlock, SetPrescription } from "@/types/routine"
import { useSettingsStore } from "@/store/settingsStore"
import { getExerciseCatalog, getRecentRecord } from "@/services/exerciseService"
import { ExerciseCatalogItem, RecentRecord } from "@/services/mockDataFactory"
import routineApiClient from "@/lib/api/routine/routineApiClient"
import { accountStorage } from "@/lib/persona/storage"
import { requestOutcome } from "@/utils/requestOutcome"
import { generateEditSummary } from "@/utils/routineDiff"
import { getKstToday } from "@/utils/date"
import { FinalizeState } from "@/types/state"
import { NUMERIC_RANGES, toDisplayBound } from "@/utils/numericValidation"
import { equipmentLabel, fallbackReasonLabel, muscleLabel, routineOriginLabel } from "@/utils/displayLabels"
import { lineForRoutine, ROUTE_LINE_COLOR_VAR, type RouteLine } from "@/utils/routeLine"
import { Button, ButtonLink, cx, EmptyState, LineBadge, Notice, RouteStrip, Sheet, Skeleton, StationRow, Tag } from "@/components/ui"
import { DraftWeightNote, withSuggestedLoads } from "@/app/ai_routine/weights/DraftWeightNote"
import { EquipmentLink } from "@/app/ai_routine/weights/WeightDetails"
import { withoutRecommendation, withoutRecommendations } from "@/utils/weightRecommendation"
import { isBodyweightSet } from "@/utils/workoutSets"
import { clearPlayerProgress, OVERWRITE_CONFIRM_COPY, readUnfinishedWorkout, type UnfinishedWorkout } from "@/utils/activeWorkout"
import { DRAFT_INVALID_MESSAGE, DRAFT_WEIGHT_MAX_KG, draftInvalidReason, formatWeight, inOrder, isRetiredDemoDraft, kgToDisplay, movedBlock, parseSetInput, type SetField, type WeightUnit, withExercise, withSetValue } from "./draftEditing"

// Korean search words → SSOT muscle slugs, matched with includes() against the catalog primaryMuscle.
const MUSCLE_KR: Record<string, string[]> = {
    "가슴": ["chest"],
    "흉근": ["chest"],
    "상부 가슴": ["chest"],
    "하부 가슴": ["chest"],

    "등": ["upper-back", "lower-back"],
    "광배": ["upper-back"],
    "광배근": ["upper-back"],
    "상부 등": ["upper-back"],
    "하부 등": ["lower-back"],
    "허리": ["lower-back"],

    "어깨": ["deltoids"],
    "삼각근": ["deltoids"],
    "전면 어깨": ["front-deltoids"],
    "전면어깨": ["front-deltoids"],
    "앞 어깨": ["front-deltoids"],
    "측면 어깨": ["side-deltoids"],
    "측면어깨": ["side-deltoids"],
    "옆 어깨": ["side-deltoids"],
    "후면 어깨": ["back-deltoids"],
    "후면어깨": ["back-deltoids"],
    "뒤 어깨": ["back-deltoids"],

    "이두": ["biceps"],
    "이두근": ["biceps"],
    "삼두": ["triceps"],
    "삼두근": ["triceps"],
    "전완": ["forearm"],
    "전완근": ["forearm"],

    "하체": ["quadriceps", "hamstring", "gluteal", "calves", "adductor", "abductors"],
    "다리": ["quadriceps", "hamstring", "gluteal", "calves", "adductor", "abductors"],
    "허벅지": ["quadriceps", "hamstring"],
    "앞 허벅지": ["quadriceps"],
    "뒤 허벅지": ["hamstring"],
    "대퇴사두": ["quadriceps"],
    "햄스트링": ["hamstring"],
    "엉덩이": ["gluteal"],
    "둔근": ["gluteal"],
    "힙": ["gluteal"],
    "종아리": ["calves"],
    "내전근": ["adductor"],
    "외전근": ["abductors"],

    "복근": ["abs", "obliques"],
    "복부": ["abs", "obliques"],
    "코어": ["abs", "obliques", "lower-back"],
    "옆구리": ["obliques"],

    "승모근": ["trapezius"],
    "승모": ["trapezius"],
}

/** Draft id of a finalize request that has not been answered. */
const UNANSWERED_FINALIZE_KEY = "fitcore_unanswered_finalize"
const FINALIZE_UNKNOWN = "저장됐는지 확인하지 못했어요. 다시 누르면 저장한 루틴을 먼저 확인하고, 없을 때만 다시 저장해요."
const FINALIZE_UNCHECKED = "저장한 루틴을 불러오지 못해 다시 보내지 않았어요. 인터넷 연결을 확인하고 다시 눌러 주세요."

export default function RoutineReviewPage() {
    const router = useRouter()
    const [draft, setDraft] = useState<RoutineDraft | null>(null)
    const [finalizeStatus, setFinalizeStatus] = useState<FinalizeState>("loading")
    const { weightUnit } = useSettingsStore()
    const [displayUnit, setDisplayUnit] = useState<"kg" | "lbs">(weightUnit)
    const initialDraftRef = useRef<RoutineDraft | null>(null)
    const postSaveNavigationRef = useRef(false)
    const finalizingRef = useRef(false)
    const [finalizeError, setFinalizeError] = useState("")
    const [isManualMode, setIsManualMode] = useState(false)

    useEffect(() => {
        setIsManualMode(new URLSearchParams(window.location.search).get("mode") === "manual")
    }, [])

    // DnD sensors
    const sensors = useSensors(useSensor(PointerSensor, { activationConstraint: { distance: 8 } }))

    // Exercise swap state
    const [catalog, setCatalog] = useState<ExerciseCatalogItem[]>([])
    const [swapBlockId, setSwapBlockId] = useState<string | null>(null)
    const [swapQuery, setSwapQuery] = useState("")
    const [swapLoading, setSwapLoading] = useState(false)
    /** Goes up with every pick and when the picker closes, so the answer to an abandoned pick changes nothing. */
    const swapRequestRef = useRef(0)
    /** A save waiting for the member to agree to drop the workout they left unfinished. */
    const [pendingFinalize, setPendingFinalize] = useState<{ start: boolean; workout: UnfinishedWorkout } | null>(null)
    const [editingBlockId, setEditingBlockId] = useState<string | null>(null)
    const [backConfirmOpen, setBackConfirmOpen] = useState(false)
    const [pendingDeleteBlockId, setPendingDeleteBlockId] = useState<string | null>(null)
    const [catalogStatus, setCatalogStatus] = useState<"loading" | "ready" | "failed">("loading")
    const [toastMessage, setToastMessage] = useState("")
    /** The last move made with the arrow buttons: read out, and where the focus belongs afterwards. */
    const [lastMove, setLastMove] = useState<{ buttonId: string; message: string } | null>(null)

    const line =useMemo(() => lineForRoutine(null, draft?.routineBlocks.flatMap((block) => block.primaryMuscles ?? []) ?? []), [draft])

    // 1. Load the stored routine first; the catalog loads on its own so a catalog failure never hides the routine.
    useEffect(() => {
        try {
            const saved = accountStorage().getItem("fitcore_active_routine")
            if (saved) {
                const data = JSON.parse(saved) as RoutineDraft
                if (isRetiredDemoDraft(data.routineDraftId)) return
                const hydratedDraft: RoutineDraft = {
                    ...data,
                    routineBlocks: (data.routineBlocks ?? []).map((block, index) => ({
                        ...block,
                        clientBlockId: block.clientBlockId ?? `cbid_${Date.now()}_${index}`,
                    })),
                }
                initialDraftRef.current = JSON.parse(JSON.stringify(hydratedDraft))
                setDraft(hydratedDraft)
            }
        } catch (err) {
            console.error("루틴 초기화 오류:", err)
        } finally {
            setFinalizeStatus("idle")
        }
    }, [])

    const loadCatalog = useCallback(async () => {
        setCatalogStatus("loading")
        try {
            const catalogData = await getExerciseCatalog()
            setCatalog(Array.isArray(catalogData) ? catalogData : [])
            setCatalogStatus("ready")
        } catch (err) {
            console.error("[draft] exercise catalog failed:", err)
            setCatalogStatus("failed")
        }
    }, [])

    useEffect(() => {
        void loadCatalog()
    }, [loadCatalog])

    useEffect(() => {
        if (!toastMessage) return
        const timer = window.setTimeout(() => setToastMessage(""), 3000)
        return () => window.clearTimeout(timer)
    }, [toastMessage])

    // Set / Block mutations

    const updateSet = (blockId: string, arrayIndex: number, field: keyof SetPrescription, value: number | null) => {
        if (!draft) return
        setDraft({
            ...draft,
            routineBlocks: draft.routineBlocks.map((block) =>
                block.clientBlockId !== blockId
                    ? block
                    : {
                          ...block,
                          prescription: block.prescription.map((set, i) =>
                              i === arrayIndex ? withSetValue(set, field, value) : set
                          ),
                      }
            ),
        })
    }

    const addSet = (blockId: string) => {
        if (!draft) return
        setDraft({
            ...draft,
            routineBlocks: draft.routineBlocks.map((block) => {
                if (block.clientBlockId !== blockId) return block
                const last = block.prescription[block.prescription.length - 1]
                const newSet: SetPrescription = last
                    ? // A suggestion belongs to one set only.
                      { ...withoutRecommendation(last), setIndex: block.prescription.length }
                    : {
                          setIndex: block.prescription.length,
                          setType: "working",
                          targetReps: 10,
                          targetWeightKg: null,
                          targetRir: 2,
                          targetRestSec: 60,
                      }
                const updated = [...block.prescription, newSet]
                return { ...block, prescription: updated.map((s, i) => ({ ...s, setIndex: i + 1 })) }
            }),
        })
    }

    const deleteSet = (blockId: string, arrayIndex: number) => {
        if (!draft) return
        setDraft({
            ...draft,
            routineBlocks: draft.routineBlocks.map((block) => {
                if (block.clientBlockId !== blockId) return block
                const updated = block.prescription.filter((_, i) => i !== arrayIndex)
                return { ...block, prescription: updated.map((s, i) => ({ ...s, setIndex: i + 1 })) }
            }),
        })
    }

    const applySuggestedLoads = (blockId: string) =>
        setDraft((prev) =>
            prev ? { ...prev, routineBlocks: prev.routineBlocks.map((b) => (b.clientBlockId === blockId ? withSuggestedLoads(b) : b)) } : prev,
        )

    const reorderBlocks = (activeId: string, overId: string) => {
        setDraft((prev) => {
            if (!prev) return prev
            const oldIndex = prev.routineBlocks.findIndex((b) => b.clientBlockId === activeId)
            const newIndex = prev.routineBlocks.findIndex((b) => b.clientBlockId === overId)
            const reordered = arrayMove(prev.routineBlocks, oldIndex, newIndex)
            return { ...prev, routineBlocks: reordered.map((b, i) => ({ ...b, order: i + 1 })) }
        })
    }

    const moveBlock = (blockId: string, step: MoveStep) => {
        if (!draft) return
        const moved = movedBlock(draft.routineBlocks, blockId, step)
        if (moved === draft.routineBlocks) return
        const place = moved.findIndex((block) => block.clientBlockId === blockId)
        setDraft({ ...draft, routineBlocks: moved })
        setLastMove({
            buttonId: moveButtonId(blockId, step),
            message: `${moved[place].exerciseName || "운동"}, ${moved.length}개 중 ${place + 1}번째로 옮겼어요.`,
        })
    }

    // The list item moves in the document, so the pressed button could lose the focus or leave the screen.
    useLayoutEffect(() => {
        if (!lastMove) return
        const pressed = document.getElementById(lastMove.buttonId)
        pressed?.focus()
        pressed?.scrollIntoView({ block: "nearest" })
    }, [lastMove])

    const requestDeleteBlock = (blockId: string) => setPendingDeleteBlockId(blockId)

    const confirmDeleteBlock = () => {
        const blockId = pendingDeleteBlockId
        setPendingDeleteBlockId(null)
        if (!blockId) return
        setDraft((prev) =>
            prev ? { ...prev, routineBlocks: prev.routineBlocks.filter((b) => b.clientBlockId !== blockId) } : prev
        )
        setEditingBlockId((prev) => (prev === blockId ? null : prev))
    }

    const updateRestTime = (blockId: string, arrayIndex: number, value: number) => {
        updateSet(blockId, arrayIndex, "targetRestSec", value)
    }

    // Closing the picker drops a newly added block that never got an exercise.
    const handleCloseSwapModal = () => {
        const blockId = swapBlockId
        if (blockId) {
            setDraft((prev) => {
                if (!prev) return prev
                const block = prev.routineBlocks.find((b) => b.clientBlockId === blockId)
                if (!block || block.exerciseId) return prev
                return { ...prev, routineBlocks: prev.routineBlocks.filter((b) => b.clientBlockId !== blockId) }
            })
        }
        swapRequestRef.current += 1
        setSwapLoading(false)
        setSwapBlockId(null)
        setSwapQuery("")
    }

    const catalogReady = catalogStatus === "ready"

    const addNewExerciseBlock = () => {
        if (!draft || !catalogReady) return
        const clientBlockId = `cbid_${Date.now()}`
        const newBlock: RoutineBlock = {
            order: draft.routineBlocks.length + 1,
            clientBlockId,
            exerciseId: "",
            exerciseName: "",
            exerciseRationale: "",
            prescription: [{ setIndex: 1, setType: "working", targetReps: 10, targetWeightKg: null, targetRir: 2, targetRestSec: 90 }],
        }
        setDraft({ ...draft, routineBlocks: [...draft.routineBlocks, newBlock] })
        setSwapBlockId(clientBlockId)
        setSwapQuery("")
    }

    // 3. Exercise replacement with recent-record auto-fill (all sets)
    const replaceExercise = async (blockId: string, item: ExerciseCatalogItem) => {
        const request = ++swapRequestRef.current
        setSwapLoading(true)
        let record: RecentRecord | null
        try {
            record = await getRecentRecord(item.id)
        } catch (err) {
            if (request !== swapRequestRef.current) return
            // Keep the previous exercise; a newly added empty block is removed by the close path.
            console.error("[draft] recent record failed:", err)
            handleCloseSwapModal()
            setToastMessage("최근 기록을 불러오지 못해 운동을 바꾸지 못했어요. 다시 시도하세요.")
            return
        }
        // The picker was closed, or another exercise was picked, while the record was on its way.
        if (request !== swapRequestRef.current) return

        setDraft((prev) =>
            prev
                ? { ...prev, routineBlocks: prev.routineBlocks.map((b) => (b.clientBlockId === blockId ? withExercise(b, item, record) : b)) }
                : prev
        )
        setSwapBlockId(null)
        setSwapQuery("")
        setSwapLoading(false)
    }

    // Derived state

    const isModified = useMemo(
        () => JSON.stringify(draft?.routineBlocks) !== JSON.stringify(initialDraftRef.current?.routineBlocks),
        [draft]
    )

    const totalTime = useMemo(() => {
        if (!draft || !initialDraftRef.current) return 0
        if (!isModified) return initialDraftRef.current.totalEstimatedTime
        const warmupSec = 5 * 60
        const transitionSec = Math.max(0, draft.routineBlocks.length - 1) * 120
        const workAndRestSec = draft.routineBlocks.reduce((acc, block) => {
            const sets = block.prescription.length
            const workSec = sets * 60
            const restSec = block.prescription.reduce(
                (sum, set, index) => (index < sets - 1 ? sum + set.targetRestSec : sum),
                0
            )
            return acc + workSec + restSec
        }, 0)
        return Math.ceil((warmupSec + transitionSec + workAndRestSec) / 60)
    }, [draft, isModified])

    // Validation: gate finalize on zero exercises, an unpicked exercise, or any set out of bounds (every mode).
    const invalidReason = useMemo(() => (draft ? draftInvalidReason(draft.routineBlocks) : "noExercises"), [draft])
    const isRoutineValid = invalidReason === null

    const swapBlock = useMemo(
        () => (swapBlockId && draft ? (draft.routineBlocks.find((b) => b.clientBlockId === swapBlockId) ?? null) : null),
        [swapBlockId, draft]
    )

    const aiCandidates = useMemo(() => {
        if (!swapBlock?.substitutionCandidates?.length) return []
        const candidateIds = new Set(swapBlock.substitutionCandidates.map((c) => c.exerciseId))
        return (Array.isArray(catalog) ? catalog : []).filter((item) => candidateIds.has(item.id))
    }, [swapBlock, catalog])

    const filteredCatalog = useMemo(() => {
        const q = swapQuery
        const qLower = q.toLowerCase()
        const enList = MUSCLE_KR[q.trim()] ?? null
        const muscle = (item: { primaryMuscle: string }) => item.primaryMuscle.toLowerCase()
        return (Array.isArray(catalog) ? catalog : []).filter(
            (item) =>
                item.nameKr?.includes(q) ||
                item.nameEn?.toLowerCase().includes(qLower) ||
                muscle(item).includes(qLower) ||
                (enList !== null && enList.some((en) => muscle(item).includes(en)))
        )
    }, [catalog, swapQuery])

    const goHomeAfterSave = useCallback(() => {
        if (postSaveNavigationRef.current) return
        postSaveNavigationRef.current = true
        router.push("/")
    }, [router])

    const startSavedRoutine = useCallback(() => {
        if (postSaveNavigationRef.current) return
        postSaveNavigationRef.current = true
        router.push("/ai_routine/player")
    }, [router])

    useEffect(() => {
        if (finalizeStatus !== "finalized") return

        const handleKeyDown = (event: KeyboardEvent) => {
            if (event.key === "Escape") goHomeAfterSave()
        }

        window.addEventListener("keydown", handleKeyDown)
        return () => window.removeEventListener("keydown", handleKeyDown)
    }, [finalizeStatus, goHomeAfterSave])

    // Both paths share the same hidden write. Direct starts skip the save-only confirmation.
    const handleFinalize = async (start: boolean, replaceWorkout = false) => {
        if (!draft || finalizingRef.current || finalizeStatus === "loading" || finalizeStatus === "finalized") return
        // "나중에 이어서 하기" in the player leads back here. Its checked sets belong to the routine as it was started.
        const workout = readUnfinishedWorkout()
        if (workout && !replaceWorkout) {
            setPendingFinalize({ start, workout })
            return
        }
        setPendingFinalize(null)
        // Only from here on: the question above returns early and must not leave this locked.
        finalizingRef.current = true
        postSaveNavigationRef.current = false
        setFinalizeStatus("loading")

        // The player reports this time as the planned one; a hand-made routine has no estimate of its own.
        const finalDraft: RoutineDraft = { ...draft, totalEstimatedTime: totalTime, routineBlocks: inOrder(draft.routineBlocks) }
        const store = () => accountStorage().setItem("fitcore_active_routine", JSON.stringify(finalDraft))
        // Before the request, so the edits survive a new login. An unfinished workout stays until its replacement is saved.
        if (!workout) store()

        const userEditSummary = generateEditSummary(
            initialDraftRef.current?.routineBlocks ?? [],
            finalDraft.routineBlocks
        )
        const acceptedWithoutEdits = userEditSummary.length === 0

        // Suggestions hold the member's history. A saved routine can be shared, so they stay on this device.
        const cleanRoutineBlocks = withoutRecommendations(finalDraft.routineBlocks).map((block) => {
            const publicBlock = { ...block }
            delete publicBlock.clientBlockId
            return publicBlock
        })

        const payload = {
            targetWorkoutDate: getKstToday(),
            // clientBlockId is UI-only state for drag-and-drop, not part of the public finalize contract.
            finalRoutinePayload: { routineBlocks: cleanRoutineBlocks },
            acceptedWithoutEdits,
            userEditSummary,
        }

        // An earlier attempt on this draft had no answer, also one from before a reload: look for it before sending again.
        const unanswered = accountStorage().getItem(UNANSWERED_FINALIZE_KEY) === draft.routineDraftId
        let sent = false
        try {
            let finalId = unanswered ? await routineApiClient.findFinalized(draft.routineDraftId, payload) : null
            if (!finalId) {
                accountStorage().setItem(UNANSWERED_FINALIZE_KEY, draft.routineDraftId)
                sent = true
                finalId = await routineApiClient.finalize(draft.routineDraftId, payload)
            }
            if (workout) store()
            accountStorage().removeItem(UNANSWERED_FINALIZE_KEY)
            accountStorage().setItem("fitcore_routine_final_id", finalId)
            // Sets are remembered by their place in the list, so old ones would count for whatever stands there now.
            clearPlayerProgress()
            if (start) startSavedRoutine()
            else setFinalizeStatus("finalized")
        } catch (err) {
            console.error("[draft] finalize failed:", err)
            const refused = sent && requestOutcome(err) === "refused"
            // A refused resend does not tell what became of the unanswered request before it.
            if (refused && !unanswered) accountStorage().removeItem(UNANSWERED_FINALIZE_KEY)
            // The final id still names the unfinished workout when nothing replaced it.
            if (!workout) accountStorage().removeItem("fitcore_routine_final_id")
            setFinalizeError(refused ? "저장하지 못했어요. 다시 시도하세요." : sent ? FINALIZE_UNKNOWN : FINALIZE_UNCHECKED)
            setFinalizeStatus("failed")
        } finally {
            finalizingRef.current = false
        }
    }

    const leaveEditing = () => router.push(isManualMode ? "/workout" : "/ai_routine/generator")

    if (finalizeStatus === "loading" && !draft) {
        return (
            <div className="flex flex-col gap-3 bg-ground p-4" aria-busy="true">
                <span className="sr-only">루틴을 불러오는 중…</span>
                <Skeleton className="h-5 w-24" />
                <Skeleton className="h-8 w-3/4" />
                <Skeleton className="mt-4 h-16 w-full" />
                <Skeleton className="h-16 w-full" />
            </div>
        )
    }
    if (!draft) {
        return (
            <EmptyState
                className="pt-16"
                title="확인할 루틴이 없어요"
                body="AI 루틴을 만들거나 직접 루틴을 구성해 보세요."
                action={
                    <ButtonLink href="/ai_routine" variant="primary">
                        루틴 만들기
                    </ButtonLink>
                }
            />
        )
    }

    const blocks = draft.routineBlocks
    const pendingDeleteBlock = pendingDeleteBlockId ? (blocks.find((b) => b.clientBlockId === pendingDeleteBlockId) ?? null) : null
    const originLabel = routineOriginLabel({ isManual: isManualMode, isFallback: draft.isFallback })
    const fallbackReason = draft.isFallback ? fallbackReasonLabel(draft.statusReasonCode) : null

    return (
        <main className="page-width flex min-h-full flex-col bg-ground">
            <header className="sticky top-0 z-20 flex items-center gap-1 border-b border-hairline bg-ground py-2 md:py-4">
                <button
                    type="button"
                    onClick={() => setBackConfirmOpen(true)}
                    aria-label="뒤로"
                    className="inline-flex size-11 items-center justify-center rounded-control text-ink-2 hover:bg-surface"
                >
                    <ArrowLeft className="size-5" aria-hidden />
                </button>
                <span className="min-w-0 flex-1 text-body font-bold text-ink">루틴 확인{!isManualMode && <span className="ml-2 text-body-sm text-brand max-[370px]:sr-only">3 / 3</span>}</span>
                <div role="group" aria-label="무게 단위" className="flex rounded-control bg-surface p-0.5">
                    {(["kg", "lbs"] as const).map((unit) => (
                        <button
                            key={unit}
                            type="button"
                            aria-pressed={displayUnit === unit}
                            onClick={() => setDisplayUnit(unit)}
                            className={cx(
                                "min-h-11 min-w-11 rounded-[10px] px-2 text-body-sm font-bold",
                                displayUnit === unit ? "bg-ground text-ink shadow-[0_0_0_1px_var(--color-hairline)]" : "text-ink-2",
                            )}
                        >
                            {unit}
                        </button>
                    ))}
                </div>
                <Tag className="ml-1 mr-1">
                    <Clock className="size-3.5" aria-hidden />
                    <span className="tabular-nums">{totalTime}분</span>
                </Tag>
            </header>

            <div role="alert" aria-live="assertive" className="pointer-events-none fixed inset-x-0 top-4 z-50 flex justify-center px-4">
                {toastMessage && (
                    <p className="max-w-[440px] rounded-control bg-ink px-4 py-3 text-body-sm font-medium text-white">{toastMessage}</p>
                )}
            </div>

            <div inert={finalizeStatus === "loading"} className="grid gap-6 py-6 min-[896px]:grid-cols-[.85fr_1.15fr] min-[896px]:gap-12">
                <div className="flex min-w-0 flex-col gap-4">
                <div>
                    <div className="flex flex-wrap items-center gap-1.5">
                        <LineBadge line={line} />
                        <Tag>{originLabel}</Tag>
                    </div>
                    <h1 className="page-title mt-3">{draft.summaryTitle || (isManualMode ? "내 루틴" : "오늘의 루틴")}</h1>
                </div>

                {draft.isFallback && (
                    <Notice title={fallbackReason ?? "기본 규칙으로 만든 루틴이에요"}>
                        AI 개인화 없이 만든 루틴이에요. 필요하면 운동을 바꿔서 쓰세요.
                    </Notice>
                )}

                {draft.warnings.length > 0 && (
                    <Notice tone="danger">
                        <ul className="flex flex-col gap-1">
                            {draft.warnings.map((warning, index) => (
                                <li key={index}>{warning}</li>
                            ))}
                        </ul>
                    </Notice>
                )}

                {catalogStatus === "failed" && (
                    <Notice tone="danger" title="운동 목록을 불러오지 못했어요">
                        <p>루틴은 그대로 편집하고 저장할 수 있지만, 지금은 운동 교체와 추가를 할 수 없어요.</p>
                        <button
                            type="button"
                            onClick={() => void loadCatalog()}
                            className="mt-1 inline-flex min-h-11 items-center font-bold underline underline-offset-2"
                        >
                            다시 불러오기
                        </button>
                    </Notice>
                )}

                {!isManualMode && draft.rationaleSummary.length > 0 && (
                    <ul className="flex flex-col gap-1.5 rounded-panel bg-surface p-4 text-body-sm text-ink-2">
                        {draft.rationaleSummary.map((text, index) => (
                            <li key={index}>{text}</li>
                        ))}
                    </ul>
                )}

                </div>
                <section aria-label="운동 순서" className="flex min-w-0 flex-col gap-4">
                    <div>
                        <h2 className="text-title-sm font-bold">운동 순서 <span className="text-brand">{blocks.length}</span></h2>
                        {blocks.length > 0 && (
                            <p className="mt-1 text-body-sm text-ink-2">
                                운동 이름을 누르면 세트와 중량을 바꿀 수 있어요.{blocks.length > 1 && " 순서는 화살표를 누르거나 손잡이를 끌어서 바꿔요."}
                            </p>
                        )}
                        <p role="status" className="sr-only">{lastMove?.message}</p>
                        <p className="flex flex-wrap items-center gap-x-2 text-body-sm text-ink-2">
                            운동을 시작하면 세트마다 중량을 추천해요. <EquipmentLink />
                        </p>
                    </div>
                    <DndContext
                        sensors={sensors}
                        collisionDetection={closestCenter}
                        onDragEnd={({ active, over }: DragEndEvent) => {
                            if (over && active.id !== over.id) reorderBlocks(String(active.id), String(over.id))
                        }}
                    >
                        <SortableContext items={blocks.map((b) => b.clientBlockId!)} strategy={verticalListSortingStrategy}>
                            <ol aria-label="운동 목록" className="flex flex-col">
                                {blocks.map((block, index) => (
                                    <SortableStation
                                        key={block.clientBlockId}
                                        block={block}
                                        line={line}
                                        isFirst={index === 0}
                                        isLast={index === blocks.length - 1}
                                        onMove={moveBlock}
                                        expanded={editingBlockId === block.clientBlockId}
                                        onToggle={() => setEditingBlockId((prev) => (prev === block.clientBlockId ? null : block.clientBlockId!))}
                                        displayUnit={displayUnit}
                                        onUpdateSet={updateSet}
                                        onUpdateRestTime={updateRestTime}
                                        onAddSet={addSet}
                                        onDeleteSet={deleteSet}
                                        onDeleteBlock={requestDeleteBlock}
                                        onApplyLoads={applySuggestedLoads}
                                        swapDisabled={!catalogReady}
                                        onSwapRequest={(blockId) => {
                                            setSwapBlockId(blockId)
                                            setSwapQuery("")
                                        }}
                                    />
                                ))}
                            </ol>
                        </SortableContext>
                    </DndContext>

                    {blocks.length === 0 && (
                        <EmptyState title="아직 운동이 없어요" body="아래 버튼으로 첫 운동을 추가하세요." />
                    )}

                    <Button
                        variant="secondary"
                        block
                        icon={<Plus className="size-4" aria-hidden />}
                        onClick={addNewExerciseBlock}
                        disabled={!catalogReady}
                        loading={catalogStatus === "loading"}
                    >
                        운동 추가
                    </Button>
                </section>
            </div>

            <div className="sticky bottom-0 z-10 mx-auto mt-auto w-full max-w-xl border-t border-hairline bg-ground pb-[max(1rem,env(safe-area-inset-bottom))] pt-3">
                {invalidReason && (
                    <p role="alert" className="mb-2 text-caption text-danger-ink">
                        {DRAFT_INVALID_MESSAGE[invalidReason]}
                    </p>
                )}
                {finalizeStatus === "failed" && (
                    <p role="alert" className="mb-2 text-caption text-danger-ink">
                        {finalizeError}
                    </p>
                )}
                <div className="grid grid-cols-[.85fr_1.15fr] gap-2">
                    <Button
                        variant="secondary" size="lg" disabled={!isRoutineValid || finalizeStatus === "loading"}
                        onClick={() => handleFinalize(false)} icon={<Save className="size-5" aria-hidden />}
                    >
                        루틴 저장
                    </Button>
                    <Button variant="primary" size="lg" loading={finalizeStatus === "loading"}
                        disabled={!isRoutineValid} onClick={() => handleFinalize(true)}>
                        운동 시작
                    </Button>
                </div>
            </div>

            <Sheet
                open={finalizeStatus === "finalized"}
                onClose={goHomeAfterSave}
                title="루틴을 저장했어요"
                description="바로 운동하거나, 나중에 운동 탭에서 시작할 수 있어요."
                footer={
                    <div className="grid grid-cols-2 gap-2">
                        <Button variant="secondary" size="lg" onClick={goHomeAfterSave}>
                            홈으로
                        </Button>
                        <Button variant="primary" size="lg" line={line} onClick={startSavedRoutine}>
                            바로 시작
                        </Button>
                    </div>
                }
            >
                <RouteStrip line={line} label="저장한 루틴" stops={blocks.map((b) => b.exerciseName || "운동")} />
            </Sheet>

            <Sheet
                open={pendingFinalize !== null}
                onClose={() => setPendingFinalize(null)}
                title={OVERWRITE_CONFIRM_COPY.title}
                description={
                    pendingFinalize?.start === false
                        ? "편집한 루틴을 저장하면 진행 중인 운동 기록이 사라져요."
                        : OVERWRITE_CONFIRM_COPY.description
                }
                footer={
                    <div className="grid grid-cols-2 gap-2">
                        <Button variant="primary" size="lg" onClick={startSavedRoutine}>
                            {OVERWRITE_CONFIRM_COPY.resume}
                        </Button>
                        <Button variant="secondary" size="lg" onClick={() => pendingFinalize && void handleFinalize(pendingFinalize.start, true)}>
                            {pendingFinalize?.start === false ? "새로 저장" : OVERWRITE_CONFIRM_COPY.replace}
                        </Button>
                    </div>
                }
            >
                {pendingFinalize && (
                    <p className="text-body-sm text-ink-2 tabular-nums">
                        {pendingFinalize.workout.title} · {pendingFinalize.workout.doneSets} / {pendingFinalize.workout.totalSets} 세트 완료
                    </p>
                )}
                {isModified && <p className="mt-1 text-body-sm text-ink-2">이어서 하면 방금 편집한 내용은 저장되지 않아요.</p>}
            </Sheet>

            <Sheet
                open={backConfirmOpen}
                onClose={() => setBackConfirmOpen(false)}
                title="편집을 그만둘까요?"
                description="저장하지 않은 변경은 사라져요."
                footer={
                    <div className="grid grid-cols-2 gap-2">
                        <Button variant="secondary" size="lg" onClick={() => setBackConfirmOpen(false)}>
                            계속 편집
                        </Button>
                        <Button variant="primary" size="lg" onClick={leaveEditing}>
                            나가기
                        </Button>
                    </div>
                }
            >
                {null}
            </Sheet>

            <Sheet
                open={pendingDeleteBlock !== null}
                onClose={() => setPendingDeleteBlockId(null)}
                title="이 운동을 뺄까요?"
                description={pendingDeleteBlock?.exerciseName ? `${pendingDeleteBlock.exerciseName}을(를) 루틴에서 빼요.` : "이 운동을 루틴에서 빼요."}
                footer={
                    <div className="grid grid-cols-2 gap-2">
                        <Button variant="secondary" size="lg" onClick={() => setPendingDeleteBlockId(null)}>
                            취소
                        </Button>
                        <Button variant="danger" size="lg" onClick={confirmDeleteBlock}>
                            빼기
                        </Button>
                    </div>
                }
            >
                <p className="text-body-sm text-ink-2">저장하기 전에는 뒤로 가서 편집을 그만두면 원래 루틴으로 돌아가요.</p>
            </Sheet>

            <Sheet open={swapBlockId !== null} onClose={handleCloseSwapModal} title={swapBlock && !swapBlock.exerciseId ? "운동 추가" : "다른 운동으로 교체"} description="이름이나 부위로 찾을 수 있어요.">
                <div className="relative mb-3">
                    <Search className="pointer-events-none absolute left-3 top-1/2 size-4 -translate-y-1/2 text-ink-3" aria-hidden />
                    <input
                        type="search"
                        aria-label="운동 검색"
                        placeholder="벤치프레스, 가슴"
                        value={swapQuery}
                        onChange={(e) => setSwapQuery(e.target.value)}
                        className="min-h-12 w-full rounded-control border border-rail bg-ground pl-9 pr-3 text-body hover:border-ink-3"
                    />
                </div>
                {swapLoading ? (
                    <div className="flex flex-col gap-2" aria-busy="true">
                        <Skeleton className="h-12 w-full" />
                        <Skeleton className="h-12 w-full" />
                    </div>
                ) : (
                    <>
                        {aiCandidates.length > 0 && (
                            <>
                                <p className="mb-1 text-caption font-bold text-ink-2">AI 추천</p>
                                <ul className="mb-4 flex flex-col divide-y divide-hairline">
                                    {aiCandidates.map((item) => (
                                        <SwapOption key={item.id} item={item} recommended onPick={() => replaceExercise(swapBlockId!, item)} />
                                    ))}
                                </ul>
                                <p className="mb-1 text-caption font-bold text-ink-2">전체 운동</p>
                            </>
                        )}
                        {filteredCatalog.length === 0 ? (
                            <EmptyState title="찾는 운동이 없어요" body="다른 이름이나 부위로 검색해 보세요." />
                        ) : (
                            <ul className="flex flex-col divide-y divide-hairline">
                                {filteredCatalog.map((item) => (
                                    <SwapOption key={item.id} item={item} onPick={() => replaceExercise(swapBlockId!, item)} />
                                ))}
                            </ul>
                        )}
                    </>
                )}
            </Sheet>
        </main>
    )
}

function SwapOption({ item, recommended, onPick }: { item: ExerciseCatalogItem; recommended?: boolean; onPick: () => void }) {
    return (
        <li>
            <button type="button" onClick={onPick} className="flex min-h-14 w-full items-center justify-between gap-3 py-2 text-left hover:bg-surface">
                <span className="min-w-0">
                    <span className="block truncate text-body font-medium text-ink">{item.nameKr}</span>
                    <span className="block text-caption text-ink-2">
                        {muscleLabel(item.primaryMuscle)} · {equipmentLabel(item.equipment)}
                    </span>
                </span>
                {recommended && <Tag>AI 추천</Tag>}
            </button>
        </li>
    )
}

function blockSummary(block: RoutineBlock, unit: WeightUnit): string {
    const toUnit = (kg: number) => kgToDisplay(kg, unit)
    const weights = block.prescription.map((s) => s.targetWeightKg).filter((kg): kg is number => kg !== null && kg > 0).map(toUnit)
    const reps = block.prescription.map((s) => s.targetReps)
    const weightText =
        weights.length === 0 ? (block.prescription.every((_, i) => isBodyweightSet(block, i)) ? "맨몸" : "중량 미지정") : Math.min(...weights) === Math.max(...weights) ? `${weights[0]}${unit}` : `${Math.min(...weights)}–${Math.max(...weights)}${unit}`
    const repsText = reps.length === 0 ? "" : Math.min(...reps) === Math.max(...reps) ? `${reps[0]}회` : `${Math.min(...reps)}–${Math.max(...reps)}회`
    return [`${block.prescription.length}세트`, weightText, repsText].filter(Boolean).join(" · ")
}

type MoveStep = -1 | 1
const moveButtonId = (blockId: string, step: MoveStep) => `${blockId}-${step < 0 ? "up" : "down"}`

/**
 * The way to reorder without dragging. At the end of the list it is only marked as unavailable: a `disabled` button would
 * drop the keyboard focus just when the exercise arrives there.
 */
function MoveButton({ blockId, name, step, atEnd, onMove }: { blockId: string; name: string; step: MoveStep; atEnd: boolean; onMove: (blockId: string, step: MoveStep) => void }) {
    const Arrow = step < 0 ? ArrowUp : ArrowDown
    return (
        <button
            type="button"
            id={moveButtonId(blockId, step)}
            aria-label={`${name} ${step < 0 ? "위로" : "아래로"} 옮기기`}
            aria-disabled={atEnd || undefined}
            onClick={() => !atEnd && onMove(blockId, step)}
            // The margin keeps it clear of the sticky header and save bar when it is scrolled into view.
            className="inline-flex size-11 scroll-my-32 items-center justify-center rounded-control text-ink-2 hover:bg-surface aria-disabled:cursor-not-allowed aria-disabled:opacity-30 aria-disabled:hover:bg-transparent"
        >
            <Arrow className="size-5" aria-hidden />
        </button>
    )
}

interface StationProps {
    block: RoutineBlock
    line: RouteLine
    isFirst: boolean
    isLast: boolean
    onMove: (blockId: string, step: MoveStep) => void
    expanded: boolean
    onToggle: () => void
    displayUnit: WeightUnit
    onUpdateSet: (blockId: string, arrayIndex: number, field: keyof SetPrescription, value: number | null) => void
    onUpdateRestTime: (blockId: string, arrayIndex: number, value: number) => void
    onAddSet: (blockId: string) => void
    onDeleteSet: (blockId: string, arrayIndex: number) => void
    onDeleteBlock: (blockId: string) => void
    onApplyLoads: (blockId: string) => void
    onSwapRequest: (blockId: string) => void
    swapDisabled: boolean
}

function SortableStation({ block, line, isFirst, isLast, onMove, expanded, onToggle, displayUnit, onUpdateSet, onUpdateRestTime, onAddSet, onDeleteSet, onDeleteBlock, onApplyLoads, onSwapRequest, swapDisabled }: StationProps) {
    const { listeners, setNodeRef, transform, transition, isDragging } = useSortable({ id: block.clientBlockId! })
    const color = ROUTE_LINE_COLOR_VAR[line]
    const blockId = block.clientBlockId!
    const name = block.exerciseName || "운동을 선택하세요"
    const editorId = `${blockId}-editor`

    return (
        <li ref={setNodeRef} style={{ transform: CSS.Transform.toString(transform), transition }} className={cx(isDragging && "relative z-10 opacity-70")}>
            <StationRow
                color={color}
                markerColor={color}
                segmentColor={isLast ? undefined : color}
                isCurrent={false}
                isDone={false}
                isLast={isLast}
                station={{
                    title: (
                        <button
                            type="button"
                            onClick={onToggle}
                            aria-expanded={expanded}
                            aria-controls={editorId}
                            className={cx("flex min-h-11 max-w-full items-center gap-1 text-left text-[1.125rem] font-bold", !block.exerciseName && "text-ink-3")}
                        >
                            <span className="truncate">{name}</span>
                            <ChevronDown className={cx("size-4 shrink-0 text-ink-3 transition-transform duration-150", expanded && "rotate-180")} aria-hidden />
                        </button>
                    ),
                    // Pointer only. Not a button, because it does nothing with a keyboard; the arrows below do the same there.
                    trailing: !(isFirst && isLast) && (
                        <span
                            {...listeners}
                            aria-hidden
                            className="inline-flex size-11 shrink-0 cursor-grab touch-none items-center justify-center rounded-control text-ink-3 hover:bg-surface active:cursor-grabbing"
                        >
                            <GripVertical className="size-5" />
                        </span>
                    ),
                    meta: (
                        <div className="flex items-center justify-between gap-2">
                            <span className="min-w-0">{blockSummary(block, displayUnit)}</span>
                            {!(isFirst && isLast) && (
                                <span className="flex shrink-0">
                                    <MoveButton blockId={blockId} name={name} step={-1} atEnd={isFirst} onMove={onMove} />
                                    <MoveButton blockId={blockId} name={name} step={1} atEnd={isLast} onMove={onMove} />
                                </span>
                            )}
                        </div>
                    ),
                    content: (
                        <div className="flex flex-col gap-3">
                            {block.exerciseRationale && (
                                <p className={cx("text-body-sm text-ink-2", !expanded && "line-clamp-2")}>{block.exerciseRationale}</p>
                            )}
                            <DraftWeightNote block={block} unit={displayUnit} expanded={expanded} onApply={() => onApplyLoads(blockId)} />
                            {expanded && (
                                <div id={editorId} className="flex flex-col gap-3 rounded-panel bg-surface p-3">
                                    <div className="grid grid-cols-[2rem_minmax(0,1fr)_minmax(0,1fr)_2.75rem] gap-2 text-caption font-bold text-ink-2">
                                        <span>세트</span>
                                        <span>무게({displayUnit})</span>
                                        <span>횟수</span>
                                        <span className="sr-only">삭제</span>
                                    </div>
                                    <ol className="flex flex-col divide-y divide-hairline">
                                        {block.prescription.map((set, arrayIndex) => (
                                            <SetRow
                                                bodyweight={isBodyweightSet(block, arrayIndex)}
                                                key={arrayIndex}
                                                set={set}
                                                arrayIndex={arrayIndex}
                                                blockId={blockId}
                                                displayUnit={displayUnit}
                                                onUpdate={onUpdateSet}
                                                onUpdateRest={onUpdateRestTime}
                                                onDelete={onDeleteSet}
                                                isOnly={block.prescription.length === 1}
                                            />
                                        ))}
                                    </ol>
                                    <div className="grid grid-cols-2 gap-2">
                                        <Button variant="secondary" icon={<Plus className="size-4" aria-hidden />} onClick={() => onAddSet(blockId)}>
                                            세트 추가
                                        </Button>
                                        <Button
                                            variant="secondary"
                                            icon={<Repeat className="size-4" aria-hidden />}
                                            onClick={() => onSwapRequest(blockId)}
                                            disabled={swapDisabled}
                                        >
                                            운동 교체
                                        </Button>
                                    </div>
                                    <Button variant="danger-ghost" icon={<Trash2 className="size-4" aria-hidden />} onClick={() => onDeleteBlock(blockId)}>
                                        이 운동 빼기
                                    </Button>
                                </div>
                            )}
                        </div>
                    ),
                }}
            />
        </li>
    )
}

interface SetRowProps {
    bodyweight: boolean
    set: SetPrescription
    arrayIndex: number
    blockId: string
    displayUnit: WeightUnit
    onUpdate: (blockId: string, arrayIndex: number, field: keyof SetPrescription, value: number | null) => void
    onUpdateRest: (blockId: string, arrayIndex: number, value: number) => void
    onDelete: (blockId: string, arrayIndex: number) => void
    isOnly: boolean
}

const SET_INPUT_BASE =
    "min-h-11 min-w-0 rounded-control border border-rail bg-ground px-1 text-center text-body font-bold tabular-nums text-ink hover:border-ink-3 aria-[invalid=true]:border-danger"
const SET_INPUT = `${SET_INPUT_BASE} w-full`

function SetRow({ bodyweight, set, arrayIndex, blockId, displayUnit, onUpdate, onUpdateRest, onDelete, isOnly }: SetRowProps) {
    // Text is held only while a field is focused, so the user can clear it mid-typing. Outside focus the
    // field always shows the stored value (kg in the model; only the view converts).
    const [editing, setEditing] = useState<{ field: SetField; text: string } | null>(null)
    const [errors, setErrors] = useState<Partial<Record<SetField, string>>>({})
    const setNo = arrayIndex + 1

    const storedText: Record<SetField, string> = {
        weight: formatWeight(set.targetWeightKg, displayUnit),
        reps: String(set.targetReps),
        rest: String(set.targetRestSec),
    }

    const commit = (field: SetField, value: number | null) => {
        if (field === "weight") onUpdate(blockId, arrayIndex, "targetWeightKg", value)
        else if (field === "reps") onUpdate(blockId, arrayIndex, "targetReps", value)
        else if (value !== null) onUpdateRest(blockId, arrayIndex, value)
    }

    const clearError = (field: SetField) => setErrors((prev) => ({ ...prev, [field]: undefined }))

    const fieldProps = (field: SetField) => ({
        value: editing?.field === field ? editing.text : storedText[field],
        "aria-invalid": errors[field] ? true : undefined,
        onFocus: () => setEditing({ field, text: storedText[field] }),
        onChange: (e: ChangeEvent<HTMLInputElement>) => setEditing({ field, text: e.target.value }),
        onBlur: () => {
            const text = editing?.field === field ? editing.text : storedText[field]
            setEditing(null)
            if (text === storedText[field]) {
                clearError(field)
                return
            }
            const parsed = parseSetInput(field, text, displayUnit)
            if (parsed.ok) {
                clearError(field)
                commit(field, parsed.value)
            } else {
                // Invalid input reverts to the stored value, so what is shown is what gets saved.
                setErrors((prev) => ({ ...prev, [field]: `${parsed.message} 이전 값으로 되돌렸어요.` }))
            }
        },
        onKeyDown: (e: ReactKeyboardEvent<HTMLInputElement>) => {
            if (e.key === "Enter") e.currentTarget.blur()
        },
    })

    const handleRestStep = (delta: number) => {
        const next = Math.min(NUMERIC_RANGES.restSec.max, Math.max(NUMERIC_RANGES.restSec.min, set.targetRestSec + delta))
        clearError("rest")
        onUpdateRest(blockId, arrayIndex, next)
    }

    const errorText = [errors.weight, errors.reps, errors.rest].filter((m): m is string => Boolean(m))

    return (
        <li className="flex flex-col gap-2 py-2.5">
            <div className="grid grid-cols-[2rem_minmax(0,1fr)_minmax(0,1fr)_2.75rem] items-center gap-2">
                <span className="text-body-sm font-bold tabular-nums text-ink">{setNo}</span>
                <input
                    type="number"
                    inputMode="decimal"
                    aria-label={`${setNo}세트 무게(${displayUnit})`}
                    min={0}
                    max={toDisplayBound(DRAFT_WEIGHT_MAX_KG, displayUnit)}
                    step={displayUnit === "lbs" ? 1 : 0.1}
                    {...fieldProps("weight")}
                    placeholder={bodyweight ? "맨몸" : "미지정"}
                    className={SET_INPUT}
                />
                <input
                    type="number"
                    inputMode="numeric"
                    aria-label={`${setNo}세트 횟수`}
                    min={NUMERIC_RANGES.reps.min}
                    max={NUMERIC_RANGES.reps.max}
                    step={NUMERIC_RANGES.reps.step}
                    {...fieldProps("reps")}
                    className={SET_INPUT}
                />
                <button
                    type="button"
                    onClick={() => onDelete(blockId, arrayIndex)}
                    disabled={isOnly}
                    aria-label={`${setNo}세트 삭제`}
                    className="inline-flex size-11 items-center justify-center rounded-control text-ink-3 hover:bg-ground hover:text-danger-ink disabled:cursor-not-allowed disabled:opacity-30"
                >
                    <Trash2 className="size-4" aria-hidden />
                </button>
            </div>
            <div className="ml-10 flex items-center gap-2">
                <span className="text-caption text-ink-2">휴식</span>
                <button
                    type="button"
                    onClick={() => handleRestStep(-30)}
                    disabled={set.targetRestSec <= 0}
                    aria-label={`${setNo}세트 휴식 30초 줄이기`}
                    className="inline-flex size-11 items-center justify-center rounded-control border border-rail bg-ground text-ink hover:border-ink-3 disabled:opacity-30"
                >
                    <Minus className="size-4" aria-hidden />
                </button>
                <input
                    type="number"
                    inputMode="numeric"
                    aria-label={`${setNo}세트 휴식(초)`}
                    min={NUMERIC_RANGES.restSec.min}
                    max={NUMERIC_RANGES.restSec.max}
                    step={NUMERIC_RANGES.restSec.step}
                    {...fieldProps("rest")}
                    className={cx(SET_INPUT_BASE, "w-20")}
                />
                <span className="text-caption text-ink-2">초</span>
                <button
                    type="button"
                    onClick={() => handleRestStep(30)}
                    aria-label={`${setNo}세트 휴식 30초 늘리기`}
                    className="inline-flex size-11 items-center justify-center rounded-control border border-rail bg-ground text-ink hover:border-ink-3"
                >
                    <Plus className="size-4" aria-hidden />
                </button>
            </div>
            {errorText.length > 0 && (
                <p role="alert" className="ml-10 text-caption text-danger-ink">
                    {errorText.join(" ")}
                </p>
            )}
        </li>
    )
}
