import type { ComponentType } from "react"
import { renderToStaticMarkup } from "react-dom/server"
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest"
import generated from "../../docs/ops/golden-examples/generate.response.success.golden.json"
import { button, closePage, isPressed, location, openBrowser, press, render, rerender, settle, storage, text, type } from "../fixtures/fakeBrowser"

/*
 * What a member does on a phone: set up → AI routine → edit → save, and a trainer's routine → edit → save. Pages, stores and
 * API clients are the real ones. Only the HTTP client, the router, the toast, drag and drop, the AI budget and the pictures
 * are stand-ins. All data is synthetic.
 */
const http = vi.hoisted(() => ({ get: vi.fn(), post: vi.fn(), put: vi.fn(), delete: vi.fn() }))
const nav = vi.hoisted(() => ({ push: vi.fn(), replace: vi.fn() }))

vi.mock("@/lib/axios/AxiosController", () => ({ default: http, redirectToLogin: vi.fn() }))
vi.mock("next/navigation", () => ({ useRouter: () => nav }))
vi.mock("next/link", () => ({ default: () => null }))
vi.mock("sonner", () => ({ toast: { error: vi.fn(), success: vi.fn() } }))
vi.mock("@/app/ai-budget/AiBudgetStatus", () => ({ AiBudgetStatus: () => null, useAiBudget: () => ({ canUse: () => true, reload: () => {} }) }))
vi.mock("@/app/ai-budget/AiOutageNotice", () => ({ AiOutageNotice: () => null }))
vi.mock("@/app/components/AnatomyModel", () => ({ default: () => null }))
vi.mock("@/app/components/TrainingPhoto", () => ({ default: () => null }))
vi.mock("@dnd-kit/core", () => ({ DndContext: ({ children }: { children: unknown }) => children, closestCenter: null, PointerSensor: null, useSensor: () => null, useSensors: () => [] }))
vi.mock("@dnd-kit/sortable", () => ({
    SortableContext: ({ children }: { children: unknown }) => children,
    useSortable: () => ({ attributes: {}, listeners: {}, setNodeRef: () => {}, transform: null, transition: undefined, isDragging: false }),
    verticalListSortingStrategy: null,
    arrayMove: (items: unknown[]) => items,
}))
vi.mock("@dnd-kit/utilities", () => ({ CSS: { Transform: { toString: () => undefined } } }))

const encode = (value: unknown) => Buffer.from(JSON.stringify(value)).toString("base64url")
const UID = "0b6f1c1e-3a52-4c0e-9d0a-5b1f0f6c7a01"
const TOKEN = `${encode({ alg: "none" })}.${encode({ sub: "member@example.invalid", uid: UID, auth: "ROLE_USER", exp: 4102444800 })}.sig`

const exercise = (id: string, nameKr: string, equipment: string) => ({ id, nameKr, nameEn: id, primaryMuscle: "chest", secondaryMuscles: [], equipment, tier: "A" })
const CATALOG = [
    exercise("barbell_bench_press", "바벨 벤치프레스", "BARBELL"),
    exercise("dumbbell_flat_press", "덤벨 체스트프레스", "DUMBBELL"),
    exercise("push_up", "푸시업", "BODYWEIGHT"),
]

/* ---------- the server: a value, a function of the body, or an HTTP status to fail with ---------- */

let server: Record<string, unknown>
let profile: Record<string, unknown>

async function reply(key: string, body?: unknown) {
    const known = server[key]
    const value = await (typeof known === "function" ? known(body) : known)
    if (typeof value === "number") throw Object.assign(new Error(key), { response: { status: value } })
    if (value === undefined) throw Object.assign(new Error(`not mocked: ${key}`), { response: { status: 404 } })
    return value
}

/** Holds the answer of an endpoint until release() is called. */
function hold(key: string, answer: unknown = server[key]) {
    let open!: () => void
    const gate = new Promise<void>((resolve) => (open = resolve))
    server[key] = (body: unknown) => gate.then(() => (typeof answer === "function" ? answer(body) : answer))
    return async () => {
        open()
        await settle()
    }
}

const sent = (url: string | RegExp) => http.post.mock.calls.filter(([path]) => (typeof url === "string" ? path === url : url.test(path))).map(([, body]) => body)
const GENERATE = "/api/routines/generate"
const finalized = () => sent(/\/finalize$/)

/* ---------- the phone ---------- */

let Page: Record<string, ComponentType>
const Screen = () => {
    const Current = Page[location.pathname]
    return Current ? <Current key={location.pathname} /> : <p>{location.pathname}</p>
}
const goTo = (path: string) => {
    const [pathname, search = ""] = path.split("?")
    Object.assign(location, { pathname, search: search && `?${search}` })
}
async function open(path: string) {
    goTo(path)
    await render(<Screen />)
}
const stored = (key: string) => JSON.parse(storage.getItem(key) ?? "null")
const store = (values: Record<string, unknown>) => {
    for (const [key, value] of Object.entries(values)) storage.setItem(key, typeof value === "string" ? value : JSON.stringify(value))
}
const ACCOUNT = { userId: UID, email: "member@example.invalid" }
const SAVED = { goalType: "strength", experienceLevel: "advanced", equipmentAccess: ["BARBELL"], trainingDaysPerWeek: 5 }
const CONDITION = { fitcore_pain_areas: ["front-deltoids"], fitcore_doms_data: { chest: 2 } }
/** One set was done, then "나중에 이어서 하기". */
const UNFINISHED = {
    fitcore_active_routine: generated,
    fitcore_routine_final_id: "final-old",
    fitcore_player_progress: { routineId: "final-old", checkedSets: ["0-0"], actuals: {}, startedAt: 1, rest: null },
}

beforeAll(async () => {
    vi.stubEnv("NEXT_PUBLIC_TRAINER_ENABLED", "true")
    await openBrowser()
    const { useAuthStore } = await import("@/store/authStore")
    useAuthStore.setState({ token: TOKEN, user: { id: UID, email: "member@example.invalid" }, isLoading: false } as never)
    const { MemberPanel } = await import("@/app/trainer/MemberPanel")
    const { default: StepWorkout } = await import("@/app/onboarding/StepWorkout")
    Page = {
        "/": (await import("@/app/components/TodayWorkoutCard")).default,
        "/onboarding": () => <StepWorkout onNext={() => nav.push("/set-up")} />,
        "/ai_routine/generator": (await import("@/app/ai_routine/generator/page")).default,
        "/routine/draft": (await import("@/app/routine/draft/page")).default,
        "/trainer": () => <MemberPanel accountId={UID} onForbidden={() => nav.push("/forbidden")} />,
    }
})
afterAll(() => {
    vi.unstubAllGlobals()
    vi.unstubAllEnvs()
})

beforeEach(() => {
    vi.clearAllMocks()
    storage.data.clear()
    store({ "auth-storage": { state: { token: TOKEN }, version: 0 } })
    vi.spyOn(console, "error").mockImplementation(() => {})
    profile = { ...ACCOUNT }
    server = {
        "GET /api/profile/me": () => profile,
        "PUT /api/profile/me": (body: object) => (profile = { ...profile, ...body }),
        "GET /api/users/preferences": () => ({
            timeAvailable: 45,
            goal: profile.goalType ?? "strength",
            equipment: profile.equipmentAccess ?? ["DUMBBELL", "BODYWEIGHT"],
        }),
        "GET /api/exercises/catalog": CATALOG,
        "GET /api/workouts/recent": { content: [] },
        "GET /api/routines/finals": { content: [] },
        [`POST ${GENERATE}`]: generated,
        [`POST /api/routines/drafts/${generated.routineDraftId}/finalize`]: { routineFinalId: "final-new" },
    }
    const keyOf = (method: string, url: string) => `${method} ${url.split("?")[0]}`
    http.get.mockImplementation((url: string) => reply(keyOf("GET", url)))
    http.post.mockImplementation((url: string, body: unknown) => reply(keyOf("POST", url), body))
    http.put.mockImplementation((url: string, body: unknown) => reply(keyOf("PUT", url), body))
    for (const go of [nav.push, nav.replace]) {
        go.mockImplementation((path: string) => {
            goTo(path)
            rerender(<Screen />)
        })
    }
})
afterEach(closePage)

async function swap(from: string, to: string) {
    await press(from)
    await press("운동 교체")
    await press(`${to}…`)
}

describe("from the set-up to a saved routine", () => {
    it("plans with the member's own answers and saves what was edited", async () => {
        await open("/onboarding")
        for (const answer of ["근비대", "초급…", "덤벨", "맨몸", "하루 늘리기", "다음"]) await press(answer)
        expect(http.put.mock.calls).toEqual([
            ["/api/profile/me", { goalType: "hypertrophy", experienceLevel: "beginner", equipmentAccess: ["DUMBBELL", "BODYWEIGHT"], trainingDaysPerWeek: 4 }],
        ])
        expect(location.pathname).toBe("/set-up")

        store(CONDITION)
        await open("/ai_routine/generator")
        await press("밀기")
        await press("루틴 만들기")
        expect(sent(GENERATE)).toHaveLength(1)
        expect(sent(GENERATE)[0]).toMatchObject({
            goal: "hypertrophy",
            timeAvailableMin: 45,
            targetSplitLabel: "push",
            currentPainAreas: ["front-deltoids"],
            currentDoms: [{ bodyPart: "chest", level: "moderate" }],
            unavailableEquipment: ["BARBELL", "MACHINE", "CABLE"],
        })

        expect(location.pathname).toBe("/routine/draft")
        await swap("바벨 벤치프레스", "푸시업")
        await press("운동 시작")
        expect(location.pathname).toBe("/ai_routine/player")
        const [body] = finalized()
        expect(body).toMatchObject({ acceptedWithoutEdits: false, userEditSummary: ["바벨 벤치프레스 → 푸시업 교체"] })
        expect(body.finalRoutinePayload.routineBlocks[0]).toMatchObject({ order: 1, exerciseId: "push_up", equipmentType: "BODYWEIGHT", primaryMuscles: ["chest"] })
        expect(stored("fitcore_active_routine").routineBlocks[0].exerciseId).toBe("push_up")
        expect(storage.getItem("fitcore_routine_final_id")).toBe("final-new")
    })
})

describe("the workout step of the set-up", () => {
    it("shows the saved answers again after a reload", async () => {
        profile = { ...ACCOUNT, ...SAVED }
        await open("/onboarding")
        expect([isPressed("근력"), isPressed("바벨"), isPressed("덤벨")]).toEqual([true, true, false])
        expect(text()).toContain("주 5일")
        await press("다음")
        expect(http.put.mock.calls).toEqual([["/api/profile/me", SAVED]])
    })

    it("keeps what was chosen before the saved answers arrived", async () => {
        const release = hold("GET /api/profile/me", { ...ACCOUNT, ...SAVED })
        await open("/onboarding")
        for (const answer of ["근비대", "덤벨", "하루 줄이기"]) await press(answer)
        await release()
        expect([isPressed("근비대"), isPressed("덤벨"), isPressed("바벨")]).toEqual([true, true, false])
        expect(text()).toContain("주 2일")
        // The one question still open was answered by the profile.
        expect(isPressed("상급…")).toBe(true)
    })
})

describe("the routine form", () => {
    it("does not send anything before the settings arrived, and keeps what was chosen meanwhile", async () => {
        store(CONDITION)
        const release = hold("GET /api/users/preferences")
        await open("/ai_routine/generator")
        await press("밀기")
        await press("체지방 감량")
        await press("덤벨")
        expect(button("루틴 만들기").disabled).toBe(true)
        await release()
        await press("루틴 만들기")
        expect(sent(GENERATE)).toHaveLength(1)
        expect(sent(GENERATE)[0]).toMatchObject({
            goal: "fatLoss",
            currentPainAreas: ["front-deltoids"],
            unavailableEquipment: ["BARBELL", "DUMBBELL", "MACHINE", "CABLE"],
        })
    })

    it("sends the member to the condition check when there is none", async () => {
        await open("/ai_routine/generator")
        expect(location.pathname).toBe("/ai_routine")
    })

    it("lets a split be switched off again", async () => {
        store(CONDITION)
        await open("/ai_routine/generator")
        await press("밀기")
        expect(isPressed("밀기")).toBe(true)
        await press("밀기")
        expect([isPressed("밀기"), button("루틴 만들기").disabled]).toEqual([false, true])
    })

    it("ignores a routine that arrives after the phone's back button", async () => {
        const before = { ...generated, routineDraftId: "mine" }
        store({ ...CONDITION, fitcore_active_routine: before })
        const release = hold(`POST ${GENERATE}`)
        await open("/ai_routine/generator")
        await press("밀기")
        await press("루틴 만들기")
        await open("/ai_routine")
        await release()
        expect(location.pathname).toBe("/ai_routine")
        expect(stored("fitcore_active_routine")).toEqual(before)
    })

    it("stops asking whether to leave once the generation failed", async () => {
        store(CONDITION)
        const release = hold(`POST ${GENERATE}`, 500)
        await open("/ai_routine/generator")
        await press("밀기")
        await press("루틴 만들기")
        await press("그만두기")
        expect(text()).toContain("루틴 만들기를 그만둘까요?")
        await release()
        expect(text()).not.toContain("루틴 만들기를 그만둘까요?")
        expect(text()).toContain("고른 조건은 그대로 남아 있어요.")
    })
})

describe("the routine editor", () => {
    it("asks before it replaces an unfinished workout, and resumes it untouched", async () => {
        store(UNFINISHED)
        await open("/routine/draft")
        await press("운동 시작")
        expect(text()).toContain("진행 중인 운동이 있어요")
        await press("이어서 하기")
        expect(location.pathname).toBe("/ai_routine/player")
        expect(finalized()).toEqual([])
        expect(stored("fitcore_player_progress")).toEqual(UNFINISHED.fitcore_player_progress)
    })

    it("starts from zero when the member chose to replace it", async () => {
        store(UNFINISHED)
        await open("/routine/draft")
        await press("운동 시작")
        await press("새로 시작")
        expect(location.pathname).toBe("/ai_routine/player")
        expect([storage.getItem("fitcore_routine_final_id"), storage.getItem("fitcore_player_progress")]).toEqual(["final-new", null])
    })

    it("leaves the unfinished workout as it was when the replacement cannot be saved", async () => {
        store(UNFINISHED)
        server[`POST /api/routines/drafts/${generated.routineDraftId}/finalize`] = 500
        await open("/routine/draft")
        await swap("바벨 벤치프레스", "푸시업")
        await press("루틴 저장")
        await press("새로 저장")
        // A 500 does not say whether the routine was saved.
        expect(text()).toContain("저장됐는지 확인하지 못했어요.")
        for (const [key, value] of Object.entries(UNFINISHED)) expect(typeof value === "string" ? storage.getItem(key) : stored(key)).toEqual(value)
    })

    it("does not change the exercise after the picker was closed", async () => {
        store({ fitcore_active_routine: generated })
        const release = hold("GET /api/exercises/push_up/recent-record", 404)
        await open("/routine/draft")
        await swap("바벨 벤치프레스", "푸시업")
        await press("닫기")
        await release()
        expect(text()).toContain("바벨 벤치프레스")
        expect(text()).not.toContain("푸시업")
    })

    it("adds an exercise under its own title and numbers the list again", async () => {
        store({ fitcore_active_routine: generated })
        await open("/routine/draft")
        await press("인클라인 덤벨 체스트프레스")
        await press("이 운동 빼기")
        await press("빼기")
        await press("운동 추가")
        expect(text()).not.toContain("다른 운동으로 교체")
        await press("푸시업…")
        await press("루틴 저장")
        const [body] = finalized()
        expect(body.finalRoutinePayload.routineBlocks.map((block: { order: number }) => block.order)).toEqual([1, 2, 3])
        expect(body.userEditSummary).toEqual(["인클라인 덤벨 체스트프레스 제거", "푸시업 추가"])
    })
})

describe("a routine made by hand", () => {
    it("keeps the program of the current routine when it cannot be created", async () => {
        const program = { programId: "p-1", programItemId: "i-1", routineFinalId: "final-old" }
        store({ fitcore_active_routine: generated, fitcore_routine_final_id: "final-old", fitcore_program_context: program })
        server["POST /api/routines/drafts/manual"] = 500
        await open("/")
        await press("직접 만들기")
        expect([location.pathname, stored("fitcore_program_context")]).toEqual(["/", program])
    })
})

describe("the saved workout", () => {
    it.each([
        ["kg", "12,500<wbr/>kg"],
        ["lbs", "27,558<wbr/>lb<"],
    ] as const)("lets a long volume wrap only before its unit (%s)", async (weightUnit, volume) => {
        const { WorkoutSummaryScreen } = await import("@/app/ai_routine/player/WorkoutSummaryScreen")
        const summary = { durationMin: 65, completedSets: 20, totalVolumeKg: 12_500, exercises: [], newPrs: [] }
        const html = renderToStaticMarkup(
            <WorkoutSummaryScreen blocks={[]} summary={summary} title="밀기" line="push" weightUnit={weightUnit} doneLabel="운동 탭으로" onDone={() => {}} />,
        )
        expect(html).toContain(volume)
        expect(html).toContain("20세트")
    })
})

describe("a trainer's routine", () => {
    it("is accepted once, edited as a new routine, and saved without invented weights", async () => {
        const blocks = generated.routineBlocks.map(({ order, exerciseId, exerciseName, equipmentType, prescription }) => ({
            order,
            exerciseId,
            exerciseName,
            equipmentType,
            prescription: prescription.map(({ setIndex, setType, targetReps, targetRestSec }) => ({ setIndex, setType, targetReps, targetRestSec })),
        }))
        server["POST /api/trainer/invites/preview"] = { inviteId: "invite-1", trainerAlias: "김코치", expiresAt: "2026-12-30T01:00:00Z", routineBlocks: blocks, totalEstimatedTime: 45 }
        server["POST /api/trainer/invites/accept"] = {
            linkId: "link-1",
            routine: { routineFinalId: "copy", routineDraftId: "copy-draft", finalRoutinePayload: { summaryTitle: "받은 루틴", totalEstimatedTime: 45, routineBlocks: blocks } },
        }
        server["POST /api/routines/drafts/manual"] = { ...generated, routineDraftId: "manual-1", routineBlocks: [] }
        server["POST /api/routines/drafts/manual-1/finalize"] = { routineFinalId: "final-manual" }

        await open("/trainer")
        await type("QA-CODE-0001")
        await press("루틴 미리보기")
        expect(text()).toContain("보낸 트레이너: 김코치")
        await press("내 루틴으로 저장")
        expect(text()).toContain("이 루틴을 저장할까요?")
        expect(sent(/\/accept$/)).toEqual([])
        await press("내 루틴으로 저장")
        expect(sent(/\/accept$/)).toEqual([{ code: "QA-CODE-0001", inviteId: "invite-1", confirmed: true }])

        await press("편집하기")
        expect([location.pathname, location.search]).toEqual(["/routine/draft", "?mode=manual"])
        await swap("바벨 벤치프레스", "덤벨 체스트프레스")
        await press("루틴 저장")
        expect(text()).toContain("루틴을 저장했어요")
        // The received copy was finalized by the server already; the edits go to a draft of their own.
        expect(http.post.mock.calls.filter(([url]) => url.includes("copy"))).toEqual([])
        const { routineBlocks } = finalized()[0].finalRoutinePayload
        expect(routineBlocks[0]).toMatchObject({ exerciseId: "dumbbell_flat_press", equipmentType: "DUMBBELL" })
        const weights = routineBlocks.flatMap((block: { prescription: { targetWeightKg: unknown }[] }) => block.prescription.map((set) => set.targetWeightKg))
        expect(new Set(weights)).toEqual(new Set([null]))
        expect(storage.getItem("fitcore_routine_final_id")).toBe("final-manual")
    })
})
