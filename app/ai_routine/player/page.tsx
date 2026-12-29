"use client"

import { useState, useEffect, useRef, useCallback, useMemo } from "react"
import { useRouter } from "next/navigation"
import { Check, ChevronDown, Pause, Play, Volume2, VolumeX, X } from "lucide-react"
import { RoutineDraft } from "@/types/routine"
import workoutApiClient, { WorkoutSaveRequest } from "@/lib/api/workout/workoutApiClient"
import { redirectToLogin } from "@/lib/axios/AxiosController"
import { accountStorage } from "@/lib/persona/storage"
import { koreanDay } from "@/utils/date"
import { WorkoutState } from "@/types/state"
import { toast } from "sonner"
import type { ProgramPlayerContext } from "@/types/program"
import { readValidProgramContext } from "@/utils/programContext"
import { lineForRoutine, ROUTE_LINE_COLOR_VAR } from "@/utils/routeLine"
import { useSettingsStore } from "@/store/settingsStore"
import { useAuthStore } from "@/store/authStore"
import {
    makeRoomForFailedSave,
    normalizeAccountId,
    readAccountOwner,
    readFailedSaveFor,
    settleFailedSave,
    workoutOwnershipFor,
    writeOwnedFailedSave,
} from "@/utils/accountScopedStorage"
import {
    ACTIVE_ROUTINE_KEY,
    type ActualSet,
    clearPlayerProgress,
    clearWorkoutStorage,
    httpStatusOf,
    parsePlayerProgress,
    PLAYER_PROGRESS_KEY,
    readFailedSave,
    ROUTINE_FINAL_ID_KEY,
    routineIdOf,
    SPLIT_LABEL_KEY,
    type RestTimerState,
    writePlayerProgress,
} from "@/utils/activeWorkout"
import {
    actualFor,
    adjustRest,
    buildSetsPayload,
    clampReps,
    effortToRpe,
    formatWeight,
    isBodyweightSet,
    normalizeWeightKg,
    restRemainingSec,
    setKey,
    targetActual,
    toDisplayWeight,
    unitLabel,
} from "@/utils/workoutSets"
import { recarryWeights, withWeight } from "@/utils/weightCarry"
import { clockAfterSet, type WorkoutClock, workoutDateFor, workoutDayChoice, workoutDurationMin } from "@/utils/workoutClock"
import { getCachedRecentRecord } from "@/utils/recentRecordCache"
import { requestOutcome } from "@/utils/requestOutcome"
import { playRestCue, primeRestCue } from "@/utils/restCue"
import type { RecentRecord } from "@/services/mockDataFactory"
import { Button, EmptyState, LineBadge, Notice, Route, Sheet, Skeleton, type StationData, TextAreaField, ToggleChip } from "@/components/ui"
import { decodeSession } from "@/app/trainer/session"
import { ConditionSheet } from "../weights/ConditionSheet"
import { useWeightRecommendation } from "../weights/useWeightRecommendation"
import { reportResults } from "../weights/weightApi"
import { WeightCard } from "../weights/WeightCard"
import { buildFeedback, EMPTY_WEIGHT_PROGRESS, parseWeightProgress, type WeightProgress } from "../weights/weightSession"
import { SetLogger, type SetPreset } from "./SetLogger"
import { useWakeLock } from "./useWakeLock"
import { WorkoutSummaryScreen } from "./WorkoutSummaryScreen"
import { isWorkoutSaved } from "@/utils/workoutSaveCheck"
import { buildWorkoutSummary, type WorkoutSummary } from "@/utils/workoutSummary"
import type { PrResponse } from "@/types/project"

const formatTime = (seconds: number) => {
    const m = Math.floor(seconds / 60)
    const s = seconds % 60
    return `${m}:${s.toString().padStart(2, "0")}`
}

const REST_ADJUST_SEC = 30
/** The pre-save PR lookup never holds up the save longer than this. */
const PR_LOOKUP_WAIT_MS = 2500

const SESSION_NOTE_MAX = 1000

const EFFORT_OPTIONS = [
    { score: 1, label: "쉬웠어요", hint: "다음엔 볼륨을 늘려요" },
    { score: 2, label: "적당했어요", hint: "지금 강도를 유지해요" },
    { score: 3, label: "힘들었어요", hint: "다음엔 볼륨을 줄여요" },
]

/** auth: 401. refused: the server said no. unknown: no answer. unchecked: the records could not be read before a resend. */
type SaveFailure = "auth" | "refused" | "unknown" | "unchecked"

const SAVE_FAILURE_COPY: Record<SaveFailure, { title: string; body: string }> = {
    auth: { title: "기록을 저장하지 못했어요", body: "로그인이 만료됐어요. 다시 로그인하면 홈에서 이번 기록을 그대로 저장할 수 있어요." },
    refused: { title: "기록을 저장하지 못했어요", body: "서버가 이번 기록을 받지 않았어요. 기록은 이 기기에 남아 있으니 잠시 뒤 다시 시도해 주세요." },
    unknown: {
        title: "저장됐는지 확인하지 못했어요",
        body: "이미 저장됐을 수 있어요. 다시 저장을 누르면 운동 기록을 먼저 확인하고, 없을 때만 다시 보내요.",
    },
    unchecked: {
        title: "저장됐는지 확인하지 못했어요",
        body: "운동 기록을 불러오지 못해 다시 보내지 않았어요. 인터넷 연결을 확인하고 다시 눌러 주세요.",
    },
}

function readJsonArray(key: string): string[] {
    try {
        const value = JSON.parse(accountStorage().getItem(key) || "[]")
        return Array.isArray(value) ? value.filter((v): v is string => typeof v === "string") : []
    } catch {
        return []
    }
}

/** The member's last time with this exercise, or null when there is no usable record. */
function lastTimeOf(record: RecentRecord | null | undefined): SetPreset | null {
    if (!record || !Number.isInteger(record.defaultReps) || record.defaultReps <= 0) return null
    return { label: "지난번", weightKg: normalizeWeightKg(record.defaultWeight), reps: clampReps(record.defaultReps) }
}

function readDoms(): Record<string, number> {
    try {
        const value = JSON.parse(accountStorage().getItem("fitcore_doms_data") || "{}")
        return value && typeof value === "object" && !Array.isArray(value) ? value : {}
    } catch {
        return {}
    }
}

export default function WorkoutPlayer() {
    const router = useRouter()
    const weightUnit = useSettingsStore((s) => s.weightUnit)
    const restSoundMuted = useSettingsStore((s) => s.restSoundMuted)
    const setRestSoundMuted = useSettingsStore((s) => s.setRestSoundMuted)

    const [routine, setRoutine] = useState<RoutineDraft | null>(null)
    const [routineFinalId, setRoutineFinalId] = useState<string | null>(null)
    const [programContext, setProgramContext] = useState<ProgramPlayerContext | null>(null)
    const [checkedSets, setCheckedSets] = useState<Set<string>>(new Set())
    const [actuals, setActuals] = useState<Record<string, ActualSet>>({})
    const [clock, setClock] = useState<WorkoutClock>({ startedAt: 0, awayMs: 0, last: null })
    /** The workout began on an earlier day, and the member wants it under today. */
    const [saveAsToday, setSaveAsToday] = useState(false)
    const [correctionOpen, setCorrectionOpen] = useState(false)
    const [splitLabelCode, setSplitLabelCode] = useState<string | null>(null)

    const [rest, setRest] = useState<RestTimerState | null>(null)
    const [timeLeft, setTimeLeft] = useState(0)
    const [announcement, setAnnouncement] = useState("")
    const [exitOpen, setExitOpen] = useState(false)
    const [endOpen, setEndOpen] = useState(false)
    const [finishing, setFinishing] = useState(false)
    const [recentRecords, setRecentRecords] = useState<Record<string, RecentRecord | null>>({})

    const token = useAuthStore((s) => s.token)
    /** The account load suggestions are asked for. A renewed token names the same one. */
    const weightAccountId = useMemo(() => decodeSession(token)?.accountId ?? null, [token])
    const [weightProgress, setWeightProgress] = useState<WeightProgress>(EMPTY_WEIGHT_PROGRESS)
    /** From the condition check. Read here only to stop suggestions, never sent with them. */
    const [profilePain, setProfilePain] = useState<string[]>([])
    const [conditionOpen, setConditionOpen] = useState(false)

    const [workoutStatus, setWorkoutStatus] = useState<WorkoutState>("idle")
    const [failReason, setFailReason] = useState<SaveFailure>("unknown")
    const [isRetrying, setIsRetrying] = useState(false)
    /** One save at a time, also for two taps in the same frame. */
    const savingRef = useRef(false)
    const pendingPayload = useRef<WorkoutSaveRequest | null>(null)
    const [sessionNote, setSessionNote] = useState("")
    const pendingProgramContext = useRef<ProgramPlayerContext | null>(null)
    /** Set once the user leaves or the workout is saved, so the persist effect stops writing. */
    const stopPersistingRef = useRef(false)
    const currentStationRef = useRef<HTMLDivElement | null>(null)
    /** PRs as they were before this workout (GET /api/workouts/prs); resolves to null on failure. */
    const priorPrsRef = useRef<Promise<PrResponse[] | null> | null>(null)
    const [summary, setSummary] = useState<WorkoutSummary | null>(null)
    const [doneHref, setDoneHref] = useState("/workout")

    const routineId = routine ? routineIdOf(routine, routineFinalId) : null

    useEffect(() => {
        const savedRoutine = accountStorage().getItem(ACTIVE_ROUTINE_KEY)
        const savedFinalId = accountStorage().getItem(ROUTINE_FINAL_ID_KEY)
        const savedProgramContext = readValidProgramContext(savedFinalId)
        setSplitLabelCode(accountStorage().getItem(SPLIT_LABEL_KEY))
        if (!savedRoutine) {
            // A backup of an unsaved workout (e.g. back from "다시 로그인 후 저장"): the home card retries it.
            if (readFailedSaveFor(useAuthStore.getState().user?.email)) {
                toast("저장하지 못한 운동 기록이 있어요", { id: "player-failed-save", description: "홈에서 다시 저장할 수 있어요." })
                router.replace("/")
                return
            }
            toast.error("진행 중인 루틴이 없어요.")
            router.push("/ai_routine")
            return
        }
        // A workout taken over from an unknown owner (older app data) must be confirmed on the home card
        // before it can be continued and saved to this account.
        const accountId = useAuthStore.getState().user?.email
        if (readAccountOwner() !== null && workoutOwnershipFor(accountId) === "unconfirmed") {
            toast("이 기기에 있던 운동 기록이에요", { id: "player-unconfirmed-owner", description: "홈에서 내 기록이 맞는지 확인한 뒤 이어서 할 수 있어요." })
            router.replace("/")
            return
        }
        let parsedRoutine: RoutineDraft
        try {
            parsedRoutine = JSON.parse(savedRoutine) as RoutineDraft
            if (!Array.isArray(parsedRoutine?.routineBlocks)) throw new Error("routineBlocks missing")
        } catch {
            toast.error("루틴 데이터가 손상되었어요.")
            router.push("/ai_routine")
            return
        }
        const currentId = routineIdOf(parsedRoutine, savedFinalId)
        const now = Date.now()
        let restoredClock: WorkoutClock = { startedAt: now, awayMs: 0, last: null }

        // Restore progress only when it belongs to this routine.
        const saved = parsePlayerProgress(accountStorage().getItem(PLAYER_PROGRESS_KEY), now)
        if (saved && saved.routineId === currentId) {
            setActuals(saved.actuals)
            setWeightProgress(parseWeightProgress(saved.weights))
            if (saved.checkedSets.length > 0) {
                setCheckedSets(new Set(saved.checkedSets))
                restoredClock = { startedAt: saved.startedAt, awayMs: saved.awayMs ?? 0, last: saved.last ?? null }
            }
            // A rest that ended while the page was closed ends silently.
            if (saved.rest && restRemainingSec(saved.rest, now) > 0) {
                setRest(saved.rest)
                setTimeLeft(restRemainingSec(saved.rest, now))
            }
        }
        setClock(restoredClock)
        setProfilePain(readJsonArray("fitcore_pain_areas"))
        setRoutine(parsedRoutine)
        if (savedFinalId) setRoutineFinalId(savedFinalId)
        if (savedProgramContext) setProgramContext(savedProgramContext)

        // A failed save of this same workout reopens on the retry screen.
        const failed = readFailedSave()
        if (failed && failed.routineId !== null && failed.routineId === currentId) {
            pendingPayload.current = failed.payload
            pendingProgramContext.current = savedProgramContext
            // Reopened (e.g. after re-login): the backup does not tell whether the save arrived, so the retry checks first.
            setFailReason("unknown")
            setWorkoutStatus("saveFailed")
            return
        }
        setWorkoutStatus("inProgress")
    }, [router])

    useEffect(() => {
        const previousBodyOverflow = document.body.style.overflow
        const previousHtmlOverflow = document.documentElement.style.overflow
        document.body.style.overflow = "hidden"
        document.documentElement.style.overflow = "hidden"
        return () => {
            document.body.style.overflow = previousBodyOverflow
            document.documentElement.style.overflow = previousHtmlOverflow
        }
    }, [])

    useWakeLock(workoutStatus === "inProgress" || workoutStatus === "saving")

    // Fetch the previous PRs once, before anything is saved, so the summary can spot new ones.
    useEffect(() => {
        if (priorPrsRef.current || (workoutStatus !== "inProgress" && workoutStatus !== "saveFailed")) return
        priorPrsRef.current = workoutApiClient.getPrs().then(
            (prs) => (Array.isArray(prs) ? prs : null),
            () => null,
        )
    }, [workoutStatus])

    const scrollToCurrent = useCallback(() => {
        currentStationRef.current?.scrollTo({ top: 0, behavior: "instant" })
    }, [])

    // Single exit point for rest: reaching zero (with cue), skip, and adjustments down to zero.
    const endRest = useCallback(
        (withCue: boolean) => {
            setRest(null)
            setTimeLeft(0)
            if (withCue) playRestCue({ muted: restSoundMuted })
            setAnnouncement("휴식이 끝났어요. 다음 세트를 시작하세요.")
            scrollToCurrent()
        },
        [restSoundMuted, scrollToCurrent],
    )

    useEffect(() => {
        if (!rest || rest.pausedAt !== null) return
        const tick = () => {
            const remaining = restRemainingSec(rest)
            setTimeLeft(remaining)
            if (remaining === 0) endRest(true)
        }
        tick()
        const id = setInterval(tick, 500)
        // Background tabs throttle intervals; recompute as soon as the page is visible again.
        const onVisibilityChange = () => {
            if (document.visibilityState === "visible") tick()
        }
        document.addEventListener("visibilitychange", onVisibilityChange)
        return () => {
            clearInterval(id)
            document.removeEventListener("visibilitychange", onVisibilityChange)
        }
    }, [rest, endRest])

    useEffect(() => {
        if (!routine || workoutStatus !== "inProgress" || !routineId || stopPersistingRef.current) return
        writePlayerProgress({
            routineId,
            checkedSets: [...checkedSets],
            actuals,
            startedAt: clock.startedAt,
            rest,
            ...(clock.awayMs > 0 ? { awayMs: clock.awayMs } : {}),
            ...(clock.last ? { last: clock.last } : {}),
            ...(weightProgress === EMPTY_WEIGHT_PROGRESS ? {} : { weights: weightProgress }),
        })
    }, [checkedSets, actuals, clock, rest, routine, routineId, workoutStatus, weightProgress])

    const line = useMemo(
        () => lineForRoutine(splitLabelCode, routine?.routineBlocks.flatMap((block) => block.primaryMuscles ?? []) ?? []),
        [splitLabelCode, routine],
    )

    const blocks = useMemo(() => routine?.routineBlocks ?? [], [routine])
    const currentBlockIndex = blocks.findIndex((block, bi) => block.prescription.some((_, si) => !checkedSets.has(setKey(bi, si))))
    const currentSetIndex =
        currentBlockIndex < 0 ? -1 : blocks[currentBlockIndex].prescription.findIndex((_, si) => !checkedSets.has(setKey(currentBlockIndex, si)))
    const currentExerciseId = currentBlockIndex >= 0 ? blocks[currentBlockIndex].exerciseId : null

    const suggestion = useWeightRecommendation({
        accountId: weightAccountId,
        active: workoutStatus === "inProgress" && !finishing,
        blocks,
        blockIndex: currentBlockIndex,
        setIndex: currentSetIndex,
        checkedSets,
        actuals,
        setActuals,
        progress: weightProgress,
        setProgress: setWeightProgress,
        profilePain,
    })

    useEffect(() => {
        if (!currentExerciseId || currentExerciseId in recentRecords) return
        let cancelled = false
        getCachedRecentRecord(currentExerciseId).then((record) => {
            if (!cancelled) setRecentRecords((prev) => ({ ...prev, [currentExerciseId]: record }))
        })
        return () => {
            cancelled = true
        }
    }, [currentExerciseId, recentRecords])

    const leavePlayer = () => {
        stopPersistingRef.current = true
        if (typeof window !== "undefined" && window.history.length > 1) router.back()
        else router.push("/workout")
    }

    if (workoutStatus === "idle" || !routine) {
        return (
            <main className="work-area absolute inset-0 flex flex-col gap-3 bg-ground p-4" aria-busy="true">
                <span className="sr-only">루틴을 불러오는 중…</span>
                <Skeleton className="h-6 w-1/2" />
                <Skeleton className="h-2 w-full" />
                <Skeleton className="mt-6 h-24 w-full" />
                <Skeleton className="h-10 w-3/4" />
            </main>
        )
    }

    const totalSets = blocks.reduce((acc, block) => acc + block.prescription.length, 0)
    const doneCount = checkedSets.size
    const allSetsComplete = totalSets > 0 && doneCount >= totalSets
    const progressPercent = totalSets === 0 ? 0 : Math.round((doneCount / totalSets) * 100)
    const isSaving = workoutStatus === "saving"
    const u = unitLabel(weightUnit)

    const currentSet = currentBlockIndex < 0 ? null : blocks[currentBlockIndex].prescription[currentSetIndex]

    const startRest = (restSec: number) => {
        const sec = Math.max(0, Math.round(restSec))
        if (sec === 0) {
            setRest(null)
            return
        }
        setRest({ endsAt: Date.now() + sec * 1000, pausedAt: null })
        setTimeLeft(sec)
        setAnnouncement(`휴식 ${formatTime(sec)} 시작`)
    }

    const toggleSet = (blockIndex: number, setArrayIndex: number, restSec: number) => {
        const key = setKey(blockIndex, setArrayIndex)
        const next = new Set(checkedSets)
        const block = blocks[blockIndex]
        if (next.has(key)) {
            next.delete(key)
            setCheckedSets(next)
            // Takes the weights back that this set had passed on.
            setActuals(recarryWeights(block, blockIndex, next, actuals))
            return
        }
        primeRestCue()
        next.add(key)
        setCheckedSets(next)
        setActuals(recarryWeights(block, blockIndex, next, actuals))
        setClock(clockAfterSet(clock, key, checkedSets.size))
        if (next.size >= totalSets) {
            setRest(null)
            return
        }
        startRest(restSec)
        scrollToCurrent()
    }

    const completeCurrentSet = () => {
        if (!currentSet) return
        toggleSet(currentBlockIndex, currentSetIndex, currentSet.targetRestSec)
    }

    const handlePause = () => {
        if (rest && rest.pausedAt === null) setRest({ ...rest, pausedAt: Date.now() })
    }

    const handleResume = () => {
        if (!rest || rest.pausedAt === null) return
        setRest({ endsAt: rest.endsAt + (Date.now() - rest.pausedAt), pausedAt: null })
    }

    const handleAdjustRest = (deltaSec: number) => {
        if (!rest) return
        const next = adjustRest(rest, deltaSec)
        const remaining = restRemainingSec(next)
        if (remaining === 0) {
            endRest(false)
            return
        }
        setRest(next)
        setTimeLeft(remaining)
    }

    const handleFinishRPE = async (effortScore: number) => {
        if (doneCount === 0 || savingRef.current) return
        setWorkoutStatus("saving")
        setRest(null)

        const DOMS_LEVEL_MAP: Record<number, string> = { 1: "mild", 2: "moderate", 3: "severe" }
        const currentDoms = Object.entries(readDoms())
            .filter(([, v]) => DOMS_LEVEL_MAP[v] !== undefined)
            .map(([bodyPart, v]) => ({ bodyPart, level: DOMS_LEVEL_MAP[v] }))

        const sets = buildSetsPayload(blocks, checkedSets, actuals, effortToRpe(effortScore))
        const routineTitle = routine.summaryTitle || splitLabelCode || "오늘의 루틴"

        // Partial (ended-early) saves keep the program link: the user chose to finish this session.
        const validProgramContext = readValidProgramContext(routineFinalId)
        setProgramContext(validProgramContext)
        if (programContext && !validProgramContext) {
            toast.error("프로그램 정보가 현재 루틴과 맞지 않아 일반 운동으로 저장해요.")
        }

        const finalWorkoutData: WorkoutSaveRequest = {
            // Fixed here with the length: a retry sends the same record, and the check for it compares both.
            workoutDate: workoutDateFor(clock.startedAt, saveAsToday),
            splitLabel: routineTitle,
            sourceRoutineFinalId: validProgramContext?.routineFinalId ?? routineFinalId,
            ...(validProgramContext
                ? { programId: validProgramContext.programId, programItemId: validProgramContext.programItemId }
                : {}),
            timeAvailableMin: routine.totalEstimatedTime,
            durationMin: workoutDurationMin(clock),
            readinessLevel: "normal",
            currentPainAreas: readJsonArray("fitcore_pain_areas"),
            currentDoms,
            unavailableEquipment: readJsonArray("fitcore_unavailable_equipment"),
            ...(sessionNote.trim() ? { sessionNote: sessionNote.trim().slice(0, SESSION_NOTE_MAX) } : {}),
            sets,
        }

        pendingPayload.current = finalWorkoutData
        pendingProgramContext.current = validProgramContext
        await trySave(finalWorkoutData, validProgramContext)
    }

    /** `retry`: an earlier attempt may have arrived, so the server's records are read before anything is sent again. */
    const trySave = async (payload: WorkoutSaveRequest, contextSnapshot: ProgramPlayerContext | null, retry = false) => {
        if (savingRef.current) return
        savingRef.current = true
        if (retry) setIsRetrying(true)
        else setWorkoutStatus("saving")
        // Written before the request: a 401 makes the axios interceptor navigate to /login immediately.
        // The backup carries the account that did the workout, read once here (auth state may change after a 401).
        const ownerSub = normalizeAccountId(useAuthStore.getState().user?.email) ?? readAccountOwner()
        const failedEntry = {
            payload,
            routineId,
            programId: contextSnapshot?.programId ?? null,
            failedAt: Date.now(),
        }
        // An older failed save of another workout waits behind this one. It is never overwritten.
        const ownsSlot = makeRoomForFailedSave(routineId)
        if (ownsSlot) writeOwnedFailedSave({ ...failedEntry, reason: "network" }, ownerSub)
        // Wait briefly for the previous PRs; a slow or failed lookup only hides the PR section.
        const priorPrsPromise = priorPrsRef.current ?? Promise.resolve(null)
        const priorPrs = await Promise.race([
            priorPrsPromise,
            new Promise<null>((resolve) => setTimeout(() => resolve(null), PR_LOOKUP_WAIT_MS)),
        ])
        let sent = false
        try {
            const alreadySaved = retry && (await isWorkoutSaved(payload))
            if (!alreadySaved) {
                sent = true
                await workoutApiClient.save(payload)
            }
            if (alreadySaved) toast.success("이미 저장된 운동 기록이라 다시 보내지 않았어요.")
            const redirectToProgram = contextSnapshot?.programId
            stopPersistingRef.current = true
            clearWorkoutStorage()
            if (ownsSlot) settleFailedSave()
            pendingProgramContext.current = null
            setProgramContext(null)
            setDoneHref(redirectToProgram ? `/workout/programs/${redirectToProgram}` : "/workout")
            setSummary(buildWorkoutSummary(payload, priorPrs))
            setWorkoutStatus("saved")
            // Only now: a workout that is thrown away reports nothing.
            if (weightAccountId) void reportResults(weightAccountId, buildFeedback(weightProgress, blocks, checkedSets, actuals))
        } catch (err) {
            console.error("[player] POST /api/workouts failed:", err)
            const isAuth = httpStatusOf(err) === 401
            if (ownsSlot) writeOwnedFailedSave({ ...failedEntry, reason: isAuth ? "auth" : "network" }, ownerSub)
            setFailReason(isAuth ? "auth" : !sent ? "unchecked" : requestOutcome(err) === "refused" ? "refused" : "unknown")
            setWorkoutStatus("saveFailed")
        } finally {
            savingRef.current = false
            setIsRetrying(false)
        }
    }

    const handleRetry = () => {
        if (pendingPayload.current) trySave(pendingPayload.current, pendingProgramContext.current, true)
    }

    const handleLoginToSave = () => {
        // The payload stays in storage (owned by this account); the home card offers the retry after login,
        // matching the copy on this screen.
        stopPersistingRef.current = true
        redirectToLogin("/")
    }

    const handleDiscardWorkout = () => {
        stopPersistingRef.current = true
        clearWorkoutStorage()
        if (readFailedSave()?.routineId === routineId) settleFailedSave()
        router.push("/workout")
    }

    /** Throws away this attempt's progress but keeps the routine, so going back still finds it. */
    const handleLeaveWithoutSaving = () => {
        stopPersistingRef.current = true
        clearPlayerProgress()
        leavePlayer()
    }

    if (workoutStatus === "saved" && summary) {
        return (
            <WorkoutSummaryScreen
                summary={summary}
                blocks={blocks}
                title={pendingPayload.current?.splitLabel || routine.summaryTitle || "오늘의 루틴"}
                line={line}
                weightUnit={weightUnit}
                doneLabel={doneHref === "/workout" ? "운동 탭으로" : "프로그램으로"}
                onDone={() => router.replace(doneHref)}
            />
        )
    }

    if (workoutStatus === "saveFailed") {
        const isAuth = failReason === "auth"
        return (
            <main className="work-area absolute inset-0 flex flex-col justify-center gap-6 bg-ground p-6">
                <div>
                    <h1 className="text-headline font-bold text-ink">{SAVE_FAILURE_COPY[failReason].title}</h1>
                    <p className="mt-2 text-body text-ink-2">{SAVE_FAILURE_COPY[failReason].body}</p>
                </div>
                <Notice tone="danger">
                    {isAuth || failReason === "refused"
                        ? "저장하지 않고 나가면 이번 운동 기록은 남지 않아요."
                        : "저장하지 않고 나가면 이 기기에 남은 기록은 지워져요. 이미 서버에 저장됐다면 그 기록은 그대로 남아요."}
                </Notice>
                <div className="flex flex-col gap-2">
                    {isAuth ? (
                        <Button variant="primary" size="lg" block line={line} onClick={handleLoginToSave}>
                            다시 로그인 후 저장
                        </Button>
                    ) : (
                        <Button variant="primary" size="lg" block line={line} loading={isRetrying} onClick={handleRetry}>
                            다시 저장
                        </Button>
                    )}
                    <Button variant="ghost" size="lg" block disabled={isRetrying} onClick={handleDiscardWorkout}>
                        저장하지 않고 나가기
                    </Button>
                </div>
            </main>
        )
    }

    if (totalSets === 0) {
        return (
            <main className="work-area absolute inset-0 flex flex-col justify-center bg-ground p-6">
                <EmptyState
                    title="이 루틴에는 진행할 세트가 없어요"
                    body="루틴을 다시 고르거나 편집해서 세트를 추가하세요."
                    action={
                        <div className="flex flex-col gap-2">
                            <Button variant="primary" size="lg" block onClick={() => router.push("/workout")}>
                                운동 탭으로
                            </Button>
                            <Button variant="ghost" size="lg" block onClick={leavePlayer}>
                                이전 화면으로
                            </Button>
                        </div>
                    }
                />
            </main>
        )
    }

    const lastSet = (() => {
        if (!clock.last || !checkedSets.has(clock.last.key)) return null
        const [blockIndex, setIndex] = clock.last.key.split("-").map(Number)
        const block = blocks[blockIndex]
        return block?.prescription[setIndex] ? { key: clock.last.key, block, blockIndex, setIndex, actual: actualFor(actuals, block, blockIndex, setIndex) } : null
    })()
    const presetsFor = (blockIndex: number, setIndex: number): SetPreset[] => {
        const target = { label: "목표", ...targetActual(blocks[blockIndex], setIndex) }
        const lastTime = lastTimeOf(recentRecords[blocks[blockIndex].exerciseId])
        return lastTime && (lastTime.weightKg !== target.weightKg || lastTime.reps !== target.reps) ? [lastTime, target] : [target]
    }
    const correctionSheet = lastSet && correctionOpen && (
        <Sheet
            open
            onClose={() => setCorrectionOpen(false)}
            title="방금 한 세트 고치기"
            description={`${lastSet.block.exerciseName} ${lastSet.setIndex + 1}세트`}
            footer={
                <Button variant="primary" size="lg" block line={line} onClick={() => setCorrectionOpen(false)}>
                    확인
                </Button>
            }
        >
            <SetLogger
                bodyweight={isBodyweightSet(lastSet.block, lastSet.setIndex)}
                actual={lastSet.actual}
                unit={weightUnit}
                line={line}
                presets={presetsFor(lastSet.blockIndex, lastSet.setIndex)}
                onChange={(next) =>
                    setActuals((prev) => recarryWeights(lastSet.block, lastSet.blockIndex, checkedSets, { ...prev, [lastSet.key]: next }))
                }
            />
            <p className="mt-3 text-center text-body-sm text-ink-2">고치면 바로 반영돼요. 무게를 따로 정하지 않은 다음 세트도 같이 바뀌어요.</p>
        </Sheet>
    )

    if (allSetsComplete || finishing) {
        const days = workoutDayChoice(clock.startedAt)
        return (
            <main className="work-area absolute inset-0 flex flex-col bg-ground">
                <div className="flex flex-1 flex-col justify-safe-center gap-6 overflow-y-auto p-6">
                    <div>
                        <LineBadge line={line} />
                        <h1 className="mt-3 text-headline font-bold text-ink">{allSetsComplete ? "모든 세트를 마쳤어요" : "여기까지 기록할까요?"}</h1>
                        <p className="mt-1 text-body text-ink-2 tabular-nums">
                            {allSetsComplete
                                ? `${blocks.length}개 운동 · ${totalSets}세트를 모두 마쳤어요.`
                                : `${totalSets}세트 중 ${doneCount}세트를 마쳤어요. 완료한 세트만 기록돼요.`}
                        </p>
                        {lastSet && (
                            <Button variant="ghost" className="-ml-3 mt-1 tabular-nums" disabled={isSaving} onClick={() => setCorrectionOpen(true)}>
                                마지막 세트 {formatWeight(lastSet.actual.weightKg, weightUnit, isBodyweightSet(lastSet.block, lastSet.setIndex))} × {lastSet.actual.reps}회 고치기
                            </Button>
                        )}
                    </div>
                    {days && (
                        <fieldset className="flex flex-col gap-2" disabled={isSaving}>
                            <legend className="text-title-sm font-bold text-ink">어느 날 운동으로 저장할까요?</legend>
                            <p className="text-body-sm text-ink-2">날짜가 바뀌기 전에 시작한 운동이에요. 고르지 않으면 시작한 날로 저장해요.</p>
                            <div className="grid grid-cols-2 gap-2">
                                <ToggleChip pressed={!saveAsToday} line={line} className="min-h-14 tabular-nums" onClick={() => setSaveAsToday(false)}>
                                    시작한 날 {koreanDay(days.startDay)}
                                </ToggleChip>
                                <ToggleChip pressed={saveAsToday} line={line} className="min-h-14 tabular-nums" onClick={() => setSaveAsToday(true)}>
                                    오늘 {koreanDay(days.today)}
                                </ToggleChip>
                            </div>
                        </fieldset>
                    )}
                    <TextAreaField
                        label="메모"
                        optional
                        rows={2}
                        maxLength={SESSION_NOTE_MAX}
                        value={sessionNote}
                        onChange={(e) => setSessionNote(e.target.value)}
                        disabled={isSaving}
                        placeholder="예: 어깨 컨디션 좋음, 다음엔 스쿼트 증량"
                    />
                    <fieldset className="flex flex-col gap-2" disabled={isSaving}>
                        <legend className="text-title-sm font-bold text-ink">오늘 강도는 어땠나요?</legend>
                        <p className="mb-2 text-body-sm text-ink-2">고르면 바로 기록이 저장돼요.</p>
                        {EFFORT_OPTIONS.map((option) => (
                            <button
                                key={option.score}
                                type="button"
                                onClick={() => handleFinishRPE(option.score)}
                                className="flex min-h-14 items-center justify-between rounded-control border border-rail bg-ground px-4 text-left transition-colors duration-150 hover:border-ink-3 hover:bg-surface disabled:opacity-40"
                            >
                                <span className="text-body font-bold text-ink">{option.label}</span>
                                <span className="text-body-sm text-ink-2">{option.hint}</span>
                            </button>
                        ))}
                    </fieldset>
                    {isSaving && (
                        <p role="status" className="text-body-sm text-ink-2">
                            기록을 저장하는 중…
                        </p>
                    )}
                    {!allSetsComplete && (
                        <Button variant="ghost" size="lg" block disabled={isSaving} onClick={() => setFinishing(false)}>
                            운동 계속하기
                        </Button>
                    )}
                </div>
                {correctionSheet}
            </main>
        )
    }

    const restRunning = rest !== null
    const isPaused = rest?.pausedAt != null
    const lastTenSeconds = restRunning && !isPaused && timeLeft <= 10

    const stations: StationData[] = blocks.map((block, bi) => {
        const blockDone = block.prescription.filter((_, si) => checkedSets.has(setKey(bi, si))).length
        const status = bi < currentBlockIndex ? "done" : bi === currentBlockIndex ? "current" : "upcoming"
        const weights = block.prescription.map((set) => set.targetWeightKg).filter((kg): kg is number => Number.isFinite(kg) && kg !== null && kg > 0)
        const minW = Math.min(...weights)
        const maxW = Math.max(...weights)
        const weightRange =
            weights.length === 0
                ? formatWeight(null, weightUnit, block.prescription.every((_, si) => isBodyweightSet(block, si)))
                : minW === maxW
                  ? formatWeight(minW, weightUnit)
                  : `${toDisplayWeight(minW, weightUnit)}–${toDisplayWeight(maxW, weightUnit)}${u}`

        if (status !== "current") {
            return {
                key: block.clientBlockId ?? `${block.exerciseId}-${bi}`,
                title: block.exerciseName,
                status,
                meta:
                    status === "done"
                        ? `${blockDone}세트 완료`
                        : `${block.prescription.length}세트 · ${weightRange} · ${block.prescription[0]?.targetReps ?? 0}회`,
            }
        }

        const set = block.prescription[currentSetIndex]
        const bodyweight = isBodyweightSet(block, currentSetIndex)
        const actual = actualFor(actuals, block, bi, currentSetIndex)
        const lastTime = lastTimeOf(recentRecords[block.exerciseId])
        const lastTimeText = lastTime && `지난번 ${formatWeight(lastTime.weightKg, weightUnit, block.equipmentType === "BODYWEIGHT")} × ${lastTime.reps}회`
        // A record without a weight says nothing about the weight, so only its reps are taken.
        const asLastTime = lastTime && (lastTime.weightKg === null ? { ...actual, reps: lastTime.reps } : withWeight({ ...actual, reps: lastTime.reps }, lastTime.weightKg))
        const setActual = (next: ActualSet) => setActuals((prev) => ({ ...prev, [setKey(bi, currentSetIndex)]: next }))
        // Signed out there is nobody to ask for; a mark for pain still stops the exercise.
        const weightCard = (weightAccountId || suggestion.view.kind === "pain") && (
            <WeightCard
                key={setKey(bi, currentSetIndex)}
                weights={suggestion}
                unit={weightUnit}
                conditionOn={weightProgress.condition !== null}
                onCondition={() => setConditionOpen(true)}
                onEnd={() => setEndOpen(true)}
            />
        )

        return {
            key: block.clientBlockId ?? `${block.exerciseId}-${bi}`,
            title: block.exerciseName,
            status,
            content: (
                <div className="flex min-w-0 flex-col gap-4 short:gap-2">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                        <p className="text-title-sm font-bold tabular-nums text-brand">
                            {restRunning ? "다음 " : ""}세트 {currentSetIndex + 1}
                            <span className="font-normal text-ink-2"> / {block.prescription.length}</span>
                        </p>
                        {asLastTime &&
                            (asLastTime.weightKg === actual.weightKg && asLastTime.reps === actual.reps ? (
                                <p className="text-body-sm text-ink-2 tabular-nums">{lastTimeText}</p>
                            ) : (
                                <Button className="tabular-nums" onClick={() => setActual(asLastTime)}>
                                    {lastTimeText} 적용
                                </Button>
                            ))}
                    </div>
                    {restRunning ? (
                        <div className="rounded-panel bg-tint px-4 py-3 sm:px-6 sm:py-5">
                            <div className="flex items-center justify-between gap-2">
                                <p className="text-body-sm text-ink-2">{isPaused ? "휴식 일시정지" : "휴식"}</p>
                                <button
                                    type="button"
                                    onClick={() => setRestSoundMuted(!restSoundMuted)}
                                    aria-pressed={!restSoundMuted}
                                    aria-label="휴식 끝 알림음"
                                    className="inline-flex size-11 items-center justify-center rounded-control text-ink-2 hover:bg-surface"
                                >
                                    {restSoundMuted ? <VolumeX className="size-5" aria-hidden /> : <Volume2 className="size-5" aria-hidden />}
                                </button>
                            </div>
                            <p
                                role="timer"
                                aria-label="남은 휴식 시간"
                                className={`text-center text-[clamp(4rem,10vw,5.75rem)] leading-none font-extrabold tracking-tight tabular-nums ${lastTenSeconds ? "text-danger" : isPaused ? "text-ink-2" : "text-ink"}`}
                            >
                                {formatTime(timeLeft)}
                            </p>
                            <div className="mt-5 grid grid-cols-2 gap-3 short:mt-2">
                                <Button variant="secondary" size="lg" onClick={() => handleAdjustRest(-REST_ADJUST_SEC)}>
                                    −30초
                                </Button>
                                <Button variant="secondary" size="lg" onClick={() => handleAdjustRest(REST_ADJUST_SEC)}>
                                    +30초
                                </Button>
                            </div>
                            <p className="mt-4 flex items-baseline justify-center gap-1.5 short:mt-2 tabular-nums text-ink">
                                <span className="text-body-sm text-ink-2">다음</span>
                                <span className="text-title font-bold">
                                    {formatWeight(actual.weightKg, weightUnit, bodyweight)} × {actual.reps}회
                                </span>
                            </p>
                            {lastSet && (
                                <Button variant="ghost" block className="mt-2 tabular-nums" onClick={() => setCorrectionOpen(true)}>
                                    방금 {lastSet.blockIndex === bi ? "" : `${lastSet.block.exerciseName} `}
                                    {lastSet.setIndex + 1}세트 {formatWeight(lastSet.actual.weightKg, weightUnit, isBodyweightSet(lastSet.block, lastSet.setIndex))} × {lastSet.actual.reps}회 고치기
                                </Button>
                            )}
                        </div>
                    ) : (
                        <div className="flex flex-col gap-3">
                            {weightCard}
                            <SetLogger
                                // Not the bare set key: the weight card next to it already has that one.
                                key={`log-${setKey(bi, currentSetIndex)}`}
                                bodyweight={bodyweight}
                                actual={actual}
                                unit={weightUnit}
                                line={line}
                                presets={presetsFor(bi, currentSetIndex)}
                                onChange={setActual}
                            />
                            <p className="text-center text-body-sm text-ink-2 tabular-nums">
                                목표 {formatWeight(set.targetWeightKg, weightUnit, bodyweight)} × {set.targetReps}회
                                {Number.isFinite(set.targetRir) && ` · 여유 ${set.targetRir}회`}
                                {Number.isFinite(set.targetRestSec) && ` · 휴식 ${formatTime(set.targetRestSec)}`}
                            </p>
                        </div>
                    )}
                    {/* During rest there is time to load the bar for the next set. */}
                    {restRunning && weightCard}
                    <ol aria-label="세트" className="flex flex-wrap justify-center gap-2">
                        {block.prescription.map((s, si) => {
                            const done = checkedSets.has(setKey(bi, si))
                            const isNext = si === currentSetIndex
                            const chipActual = actualFor(actuals, block, bi, si)
                            return (
                                <li key={si}>
                                    <button
                                        type="button"
                                        onClick={() => toggleSet(bi, si, s.targetRestSec)}
                                        aria-pressed={done}
                                        aria-label={`${si + 1}세트 ${formatWeight(chipActual.weightKg, weightUnit, isBodyweightSet(block, si))} ${chipActual.reps}회 ${done ? "완료 취소" : "완료"}`}
                                        className="flex min-h-11 min-w-11 items-center justify-center gap-1 rounded-full border-2 px-2.5 text-body-sm font-bold tabular-nums transition-colors duration-150"
                                        style={{
                                            borderColor: done || isNext ? ROUTE_LINE_COLOR_VAR[line] : "var(--color-rail)",
                                            background: done ? ROUTE_LINE_COLOR_VAR[line] : "var(--color-ground)",
                                            color: done ? "#fff" : "var(--color-ink)",
                                        }}
                                    >
                                        {done && <Check className="size-4" aria-hidden />}
                                        {si + 1}
                                    </button>
                                </li>
                            )
                        })}
                    </ol>
                    {block.exerciseRationale && (
                        <details className="group border-t border-hairline pt-1 text-body-sm text-ink-2">
                            <summary className="inline-flex min-h-11 cursor-pointer list-none items-center gap-1 font-medium text-ink [&::-webkit-details-marker]:hidden">
                                이 운동을 고른 이유
                                <ChevronDown className="size-4 text-ink-2 transition-transform duration-150 group-open:rotate-180" aria-hidden />
                            </summary>
                            <p className="mt-1">{block.exerciseRationale}</p>
                        </details>
                    )}
                </div>
            ),
        }
    })

    const currentActual = currentSet ? actualFor(actuals, blocks[currentBlockIndex], currentBlockIndex, currentSetIndex) : null

    return (
        <main className="page-width absolute inset-0 flex flex-col overflow-hidden bg-ground">
            <p role="status" aria-live="polite" className="sr-only">
                {announcement}
            </p>
            <header className="shrink-0 py-2 sm:py-4">
                <div className="flex items-center gap-1 sm:gap-2">
                    <button
                        type="button"
                        onClick={() => setExitOpen(true)}
                        aria-label="운동 나가기"
                        className="inline-flex size-11 shrink-0 items-center justify-center rounded-control text-ink-2 hover:bg-surface"
                    >
                        <X className="size-5" aria-hidden />
                    </button>
                    <LineBadge line={line} className="max-[360px]:hidden" />
                    <h1 className="line-clamp-2 min-w-0 flex-1 text-body-sm font-bold text-ink sm:text-body">{routine.summaryTitle || "오늘의 루틴"}</h1>
                    <span className="shrink-0 text-body-sm text-ink-2 tabular-nums">
                        <span className="font-bold text-ink">{doneCount}</span> / {totalSets}
                        <span className="sr-only"> 세트 완료</span>
                    </span>
                    <button
                        type="button"
                        onClick={() => setEndOpen(true)}
                        className="inline-flex min-h-11 shrink-0 items-center rounded-control px-2.5 text-body-sm font-bold text-ink hover:bg-surface"
                    >
                        운동 종료
                    </button>
                </div>
                <div
                    className="mt-2 h-1.5 overflow-hidden rounded-full bg-hairline"
                    role="progressbar"
                    aria-label="전체 진행률"
                    aria-valuemin={0}
                    aria-valuemax={100}
                    aria-valuenow={progressPercent}
                >
                    <div
                        className="h-full rounded-full transition-[width] duration-300 motion-reduce:transition-none"
                        style={{ width: `${progressPercent}%`, background: ROUTE_LINE_COLOR_VAR[line] }}
                    />
                </div>
            </header>

            <div ref={currentStationRef} className="min-h-0 flex-1 overflow-y-auto">
                <div className="mx-auto grid max-w-xl items-start gap-6 py-4 short:py-2 min-[896px]:max-w-none min-[896px]:grid-cols-[1.55fr_1fr] min-[896px]:gap-14 min-[896px]:py-8">
                    <section className="min-w-0" aria-label="현재 운동">
                        <h2 className="page-title mb-1.5">{stations[currentBlockIndex]?.title}</h2>
                        {stations[currentBlockIndex]?.content}
                    </section>
                    <section className="min-w-0 border-t border-hairline py-5 min-[896px]:rounded-panel min-[896px]:border-0 min-[896px]:bg-surface min-[896px]:p-6">
                        <h2 className="mb-5 flex items-baseline justify-between gap-3 text-title-sm font-bold">
                            운동 순서
                            <span className="text-body-sm text-ink-2 tabular-nums">{currentBlockIndex + 1} / {blocks.length}</span>
                        </h2>
                        <Route label="오늘의 운동 순서" line={line} mode="progress"
                            stations={stations.map(({key, title, meta, status}) => ({
                                key, title, status, meta: status === "current" ? "진행 중" : meta,
                            }))} />
                    </section>
                </div>
            </div>

            <footer className="mx-auto w-full max-w-xl shrink-0 border-t border-hairline bg-ground pb-[max(1rem,env(safe-area-inset-bottom))] pt-3">
                <div className={restRunning ? "grid grid-cols-[auto_1fr] gap-2" : undefined}>
                    {restRunning && (
                        <Button
                            variant="secondary"
                            size="lg"
                            onClick={isPaused ? handleResume : handlePause}
                            icon={isPaused ? <Play className="size-5" aria-hidden /> : <Pause className="size-5" aria-hidden />}
                        >
                            {isPaused ? "재개" : "일시정지"}
                        </Button>
                    )}
                    <Button
                        variant="primary"
                        size="lg"
                        block
                        className={restRunning ? undefined : "min-h-16 text-[1.125rem]"}
                        icon={restRunning ? undefined : <Check size={22} aria-hidden />}
                        onClick={restRunning ? () => endRest(false) : completeCurrentSet}
                        disabled={!restRunning && !currentSet}
                    >
                        {restRunning
                            ? "휴식 끝내기"
                            : currentSet && currentActual
                              ? `세트 ${currentSetIndex + 1} 완료 · ${formatWeight(currentActual.weightKg, weightUnit, isBodyweightSet(blocks[currentBlockIndex], currentSetIndex))} × ${currentActual.reps}`
                              : "완료"}
                    </Button>
                </div>
            </footer>

            {correctionSheet}

            {conditionOpen && (
                <ConditionSheet
                    condition={weightProgress.condition}
                    muscles={[...new Set(blocks.flatMap((block) => block.primaryMuscles ?? []))]}
                    onClose={() => setConditionOpen(false)}
                    onSave={(condition) => {
                        suggestion.saveCondition(condition)
                        setConditionOpen(false)
                    }}
                />
            )}

            <Sheet
                open={exitOpen}
                onClose={() => setExitOpen(false)}
                title="운동을 멈출까요?"
                description="완료한 세트를 지금 저장하거나, 이 기기에 남겨 두고 나중에 이어서 할 수 있어요."
                footer={
                    <div className="flex flex-col gap-2">
                        <Button
                            variant="primary"
                            size="lg"
                            block
                            line={line}
                            disabled={doneCount === 0}
                            onClick={() => {
                                setExitOpen(false)
                                setRest(null)
                                setFinishing(true)
                            }}
                        >
                            저장하고 종료
                        </Button>
                        <Button variant="secondary" size="lg" block onClick={leavePlayer}>
                            나중에 이어서 하기
                        </Button>
                        <Button variant="danger-ghost" size="lg" block onClick={handleLeaveWithoutSaving}>
                            저장하지 않고 나가기
                        </Button>
                    </div>
                }
            >
                <p className="text-body-sm text-ink-2 tabular-nums">
                    {doneCount} / {totalSets} 세트 완료
                    {doneCount === 0 ? " · 저장할 세트가 아직 없어요" : ""}
                </p>
            </Sheet>

            <Sheet
                open={endOpen}
                onClose={() => setEndOpen(false)}
                title="운동을 끝낼까요?"
                description={
                    doneCount > 0
                        ? `완료한 ${doneCount}세트만 기록돼요. 남은 ${totalSets - doneCount}세트는 기록되지 않아요.`
                        : "아직 완료한 세트가 없어 저장할 기록이 없어요."
                }
                footer={
                    <div className="grid grid-cols-2 gap-2">
                        <Button variant="secondary" size="lg" onClick={() => setEndOpen(false)}>
                            계속하기
                        </Button>
                        {doneCount > 0 ? (
                            <Button
                                variant="primary"
                                size="lg"
                                line={line}
                                onClick={() => {
                                    setEndOpen(false)
                                    setRest(null)
                                    setFinishing(true)
                                }}
                            >
                                종료하고 저장
                            </Button>
                        ) : (
                            <Button variant="danger" size="lg" onClick={handleLeaveWithoutSaving}>
                                나가기
                            </Button>
                        )}
                    </div>
                }
            >
                <p className="text-body-sm text-ink-2 tabular-nums">
                    {doneCount} / {totalSets} 세트 완료
                </p>
            </Sheet>
        </main>
    )
}
