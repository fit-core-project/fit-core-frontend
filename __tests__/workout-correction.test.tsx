import type { ReactNode } from "react"
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest"
import WorkoutPlayer from "@/app/ai_routine/player/page"
import TodayWorkoutCard from "@/app/components/TodayWorkoutCard"
import { useSettingsStore } from "@/store/settingsStore"
import { WAITING_SAVES_KEY } from "@/utils/accountScopedStorage"
import { ACTIVE_ROUTINE_KEY, FAILED_SAVE_KEY, PLAYER_PROGRESS_KEY, ROUTINE_FINAL_ID_KEY } from "@/utils/activeWorkout"
import { clearRecentRecordCache } from "@/utils/recentRecordCache"
import { goAbroad } from "./abroad"
import { bodiesOf, buttons, countOf, inTurn, installDom, local, ME, mount, press, resetServer, server, status, text, timeout, TOKEN, unmount } from "./flow-harness"

/* A wrong weight, a workout past midnight and an older workout that was never saved, on the real screens. */

const nav = vi.hoisted(() => ({ push: vi.fn(), back: vi.fn(), replace: vi.fn() }))
const toast = vi.hoisted(() => Object.assign(vi.fn(), { success: vi.fn(), error: vi.fn(), warning: vi.fn(), info: vi.fn() }))
const auth = vi.hoisted(() => ({ token: null as string | null, isLoading: false, user: { email: "me@example.invalid" }, logout: vi.fn() }))
const recent = vi.hoisted(() => ({ record: null as object | null }))
vi.mock("next/navigation", () => ({ useRouter: () => nav }))
vi.mock("next/image", () => ({ default: () => null }))
vi.mock("next/link", () => ({ default: ({ href, children }: { href: string; children: ReactNode }) => <a href={href}>{children}</a> }))
vi.mock("sonner", () => ({ toast }))
vi.mock("@/store/authStore", () => ({
    useAuthStore: Object.assign((selector: (state: typeof auth) => unknown) => selector(auth), { getState: () => auth }),
}))
vi.mock("@/services/exerciseService", () => ({ getExerciseCatalog: async () => [], getRecentRecord: async () => recent.record }))

const WORKOUT = "post /api/workouts"
const RECENT = "get /api/workouts/recent"
const EASY = "적당했어요지금 강도를 유지해요"
const kst = (value: string) => new Date(`${value.replace(" ", "T")}:00+09:00`)
/** Only the calendar is set. Timers stay real, which the screens and the harness need. */
function setClock(value: string) {
    vi.useFakeTimers({ toFake: ["Date"] })
    // Not `now` above: a clock that is already faked ignores it, and midnight would never pass.
    vi.setSystemTime(kst(value))
    expect(Date.now()).toBe(kst(value).getTime())
}

type Body = { workoutDate: string; durationMin: number; sets: { weightKg: number | null; reps: number }[] }
const saved = () => bodiesOf(WORKOUT) as Body[]

function startWorkout({ rest = 0, sets = 3, id = "final-1" } = {}) {
    local.set(
        ACTIVE_ROUTINE_KEY,
        JSON.stringify({
            routineDraftId: `draft-${id}`,
            summaryTitle: "가슴 루틴",
            totalEstimatedTime: 40,
            routineBlocks: [
                {
                    order: 1,
                    exerciseId: "bench",
                    exerciseName: "벤치프레스",
                    exerciseRationale: "",
                    prescription: Array.from({ length: sets }, (_, i) => ({ setIndex: i + 1, setType: "working", targetReps: 8, targetWeightKg: 60, targetRir: 2, targetRestSec: rest })),
                },
            ],
        }),
    )
    local.set(ROUTINE_FINAL_ID_KEY, id)
    server["get /api/workouts/prs"] = () => []
    server[WORKOUT] ??= () => ({})
    server[RECENT] ??= () => ({ content: [], last: true })
}

const keys = async (digits: string) => {
    for (const digit of digits) await press(digit === "." ? "소수점" : digit)
}
async function typeWeight(from: string, to: string) {
    await press(`무게 ${from} 직접 입력`)
    await keys(to)
    await press("적용")
}

goAbroad()
beforeAll(installDom)
afterAll(() => vi.unstubAllGlobals())
beforeEach(() => {
    resetServer()
    auth.token = TOKEN
    recent.record = null
    clearRecentRecordCache()
    useSettingsStore.setState({ weightUnit: "kg" })
})
afterEach(async () => {
    await unmount()
    vi.useRealTimers()
    vi.unstubAllEnvs()
    vi.restoreAllMocks()
    vi.clearAllMocks()
})

describe("a wrong weight", () => {
    it("is corrected on every set that only copied it", async () => {
        startWorkout()
        await mount(<WorkoutPlayer />)
        await typeWeight("60kg", "80")
        await press("세트 1 완료 · 80kg × 8")
        expect(buttons("세트 2 완료 · 80kg × 8")).toHaveLength(1)
        await press("1세트 80kg 8회 완료 취소")
        await typeWeight("80kg", "70")
        await press("세트 1 완료 · 70kg × 8")
        await press("세트 2 완료 · 70kg × 8")
        await press("세트 3 완료 · 70kg × 8")
        await press(EASY)
        expect(saved()[0].sets.map((set) => set.weightKg)).toEqual([70, 70, 70])
    })

    it("can be corrected during the rest, without cancelling the set", async () => {
        startWorkout({ rest: 90 })
        await mount(<WorkoutPlayer />)
        await typeWeight("60kg", "80")
        await press("세트 1 완료 · 80kg × 8")
        await press("방금 1세트 80kg × 8회 고치기")
        await typeWeight("80kg", "72.5")
        await press("확인")
        expect(text()).toContain("다음72.5kg × 8회")
        expect(buttons("1세트 72.5kg 8회 완료 취소")).toHaveLength(1)
        expect(buttons("휴식 끝내기")).toHaveLength(1)
    })

    it("can still be corrected after the very last set", async () => {
        startWorkout({ sets: 1 })
        await mount(<WorkoutPlayer />)
        await press("세트 1 완료 · 60kg × 8")
        await press("마지막 세트 60kg × 8회 고치기")
        await press("횟수 8회 직접 입력")
        await keys("6")
        await press("적용")
        await press("확인")
        await press(EASY)
        expect(saved()[0].sets).toMatchObject([{ weightKg: 60, reps: 6 }])
    })

    it("stays corrected after the page was reloaded in between", async () => {
        startWorkout()
        await mount(<WorkoutPlayer />)
        await typeWeight("60kg", "80")
        await press("세트 1 완료 · 80kg × 8")
        await unmount()
        await mount(<WorkoutPlayer />)
        await press("1세트 80kg 8회 완료 취소")
        await typeWeight("80kg", "70")
        await press("세트 1 완료 · 70kg × 8")
        expect(buttons("세트 2 완료 · 70kg × 8")).toHaveLength(1)
    })
})

describe("the keypad", () => {
    it("says what is wrong and keeps the old weight", async () => {
        startWorkout()
        await mount(<WorkoutPlayer />)
        await press("무게 60kg 직접 입력")
        await keys("600")
        await press("적용")
        expect(text()).toContain("무게는 500kg까지 입력할 수 있어요")
        await press("닫기")
        expect(buttons("세트 1 완료 · 60kg × 8")).toHaveLength(1)
    })

    it("does not move a weight in pounds that was only confirmed", async () => {
        useSettingsStore.setState({ weightUnit: "lbs" })
        startWorkout({ sets: 1 })
        await mount(<WorkoutPlayer />)
        await press("무게 132.3lb 직접 입력")
        await press("적용")
        await press("세트 1 완료 · 132.3lb × 8")
        await press(EASY)
        expect(saved()[0].sets[0].weightKg).toBe(60)
    })

    it("takes over the last time with one tap", async () => {
        recent.record = { exerciseId: "bench", defaultWeight: 62.5, defaultReps: 10 }
        startWorkout()
        await mount(<WorkoutPlayer />)
        await press("지난번 62.5kg × 10회 적용")
        expect(buttons("세트 1 완료 · 62.5kg × 10")).toHaveLength(1)
        expect(buttons("지난번 62.5kg × 10회 적용")).toHaveLength(0)
    })
})

describe("a workout past midnight", () => {
    async function trainPastMidnight() {
        setClock("2026-12-28 23:50")
        startWorkout({ sets: 1 })
        await mount(<WorkoutPlayer />)
        setClock("2026-12-29 00:05")
        await press("세트 1 완료 · 60kg × 8")
        setClock("2026-12-29 00:10")
    }

    it("belongs to the day it began", async () => {
        await trainPastMidnight()
        expect(text()).toContain("어느 날 운동으로 저장할까요?")
        await press(EASY)
        expect(saved()[0]).toMatchObject({ workoutDate: "2026-12-28", durationMin: 20 })
    })

    it("belongs to today when the member says so", async () => {
        await trainPastMidnight()
        await press("오늘 12월 29일")
        await press(EASY)
        expect(saved()[0].workoutDate).toBe("2026-12-29")
    })

    it("keeps its day when only the last tap comes after midnight", async () => {
        setClock("2026-12-28 23:20")
        startWorkout({ sets: 1 })
        await mount(<WorkoutPlayer />)
        setClock("2026-12-28 23:59")
        await press("세트 1 완료 · 60kg × 8")
        expect(text()).not.toContain("어느 날 운동으로 저장할까요?")
        setClock("2026-12-29 00:01")
        await press(EASY)
        expect(saved()[0].workoutDate).toBe("2026-12-28")
    })

    it("sends the same day and length again after a lost answer, however late", async () => {
        await trainPastMidnight()
        server[WORKOUT] = inTurn(timeout(), {})
        await press(EASY)
        setClock("2026-12-30 09:00")
        await press("다시 저장")
        const [first, second] = saved()
        expect(second).toEqual(first)
        expect(second.workoutDate).toBe("2026-12-28")
    })

    it("can be continued the next day, and the night is not training time", async () => {
        setClock("2026-12-28 21:00")
        startWorkout({ sets: 2 })
        await mount(<WorkoutPlayer />)
        setClock("2026-12-28 21:20")
        await press("세트 1 완료 · 60kg × 8")
        await unmount()

        setClock("2026-12-29 07:00")
        await mount(<WorkoutPlayer />)
        await press("세트 2 완료 · 60kg × 8")
        expect(text()).toContain("시작한 날 12월 28일")
        setClock("2026-12-29 07:10")
        await press(EASY)
        expect(saved()[0]).toMatchObject({ workoutDate: "2026-12-28", durationMin: 30 })
    })

    it("does not ask on an ordinary day", async () => {
        setClock("2026-12-29 10:00")
        startWorkout({ sets: 1 })
        await mount(<WorkoutPlayer />)
        await press("세트 1 완료 · 60kg × 8")
        expect(text()).not.toContain("어느 날 운동으로 저장할까요?")
        await press(EASY)
        expect(saved()[0].workoutDate).toBe("2026-12-29")
    })

    it("shows on the home card when it began", async () => {
        setClock("2026-12-29 07:00")
        startWorkout({ sets: 2 })
        const began = (at: string) =>
            local.set(PLAYER_PROGRESS_KEY, JSON.stringify({ routineId: "final-1", checkedSets: ["0-0"], actuals: {}, startedAt: kst(at).getTime(), rest: null }))
        local.set("fitcore_account_owner", ME)
        server["get /api/routines/finals"] = () => ({ content: [], last: true })
        began("2026-12-28 21:00")
        await mount(<TodayWorkoutCard />)
        expect(text()).toContain("12월 28일 시작 · 1 / 2 세트 완료")
        await unmount()
        began("2026-12-29 06:30")
        await mount(<TodayWorkoutCard />)
        expect(text()).toContain("오늘 시작 · 1 / 2 세트 완료")
    })
})

describe("an older workout that was never saved", () => {
    const older = { payload: { workoutDate: "2026-12-20", splitLabel: "하체 루틴", durationMin: 30, sets: [{ exerciseOrder: 1, exerciseId: "squat", setIndex: 1, reps: 5, weightKg: 100 }] }, reason: "network", routineId: "old", programId: null, failedAt: 1, ownerSub: ME }
    const slot = () => JSON.parse(local.get(FAILED_SAVE_KEY) ?? "null") as typeof older | null

    async function finishAnother(answer: unknown) {
        local.set(FAILED_SAVE_KEY, JSON.stringify(older))
        startWorkout({ sets: 1 })
        server[WORKOUT] = inTurn(answer, {})
        await mount(<WorkoutPlayer />)
        await press("세트 1 완료 · 60kg × 8")
        await press(EASY)
    }

    it("is still there after another workout was saved", async () => {
        await finishAnother({})
        expect(slot()).toEqual(older)
        expect(local.has(WAITING_SAVES_KEY)).toBe(false)
    })

    it("is not overwritten when another workout fails too, and both can be saved from home", async () => {
        await finishAnother(status(502))
        expect(slot()?.routineId).toBe("final-1")
        await unmount()

        server["get /api/routines/finals"] = () => ({ content: [], last: true })
        await mount(<TodayWorkoutCard />)
        expect(text()).toContain("저장하지 못한 기록이 1개 더 있어요")
        await press("다시 저장")
        expect(text()).toContain("하체 루틴 · 2026-12-20 · 1세트")
        await press("다시 저장")
        expect(countOf(WORKOUT)).toBe(3)
        expect(saved()[2]).toEqual(older.payload)
        expect([local.has(FAILED_SAVE_KEY), local.has(WAITING_SAVES_KEY)]).toEqual([false, false])
        expect(text()).not.toContain("저장하지 못한 운동 기록이 있어요")
    })
})
