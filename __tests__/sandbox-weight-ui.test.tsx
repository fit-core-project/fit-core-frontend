import { act } from "react"
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest"
import type { SandboxFrame as Frame } from "@/app/admin/sandbox/_components/SandboxFrame"
import type { SandboxHome as Home } from "@/app/admin/sandbox/_components/SandboxHome"
import { BASE, deferred, LINK_1, LINK_2, me, sandboxServer, type Reply, type Sent } from "./admin-sandbox-server"
import { button, check, click, dialog, has, input, installDom, mount, names, OWNER, press, screen, settle, signIn, type } from "./sandbox-pt-dom"

/*
 * The weight area from choosing a role to the request, with the real session and transport. The backend is a small model
 * of WEIGHT-api.md with the link ids of WEIGHT-links.md. All data is synthetic.
 */
vi.mock("@/lib/axios/AxiosController", () => {
    throw new Error("the real account's HTTP client was loaded")
})

const LINK_OF = { MEMBER_1: LINK_1, MEMBER_2: LINK_2 } as const
type Member = keyof typeof LINK_OF
type Fields = Record<string, unknown>

const RECOMMEND = "POST /api/weight/recommend"
const FEEDBACK = "POST /api/weight/feedback"
const READ_SHARING = "GET /api/weight/sharing"
const SET_SHARING = "PUT /api/weight/sharing"
const memberPath = (member: Member, rest: string) => `/api/weight/members/${LINK_OF[member]}/${rest}`

const OPEN_MEMBER = "중량 추천 열기"
const OPEN_TRAINER = "회원 중량 관리 열기"
const SHOW = "공유된 중량 결과 보기"
const ASK = "추천 중량 받기"
const AGREE = "위 내용을 확인했고 공유에 동의해요. (선택)"
const SHARE = "중량 결과 공유 켜기"
const STOP = "중량 결과 공유 끄기"
const RESET = "테스트 데이터 초기화"

const { storage } = installDom()
let SandboxFrame: typeof Frame
let SandboxHome: typeof Home
let server: ReturnType<typeof sandboxServer>
let shared: Record<Member, boolean>
let stored: Record<Member, { feedback: Fields[]; constraints: Fields[] }>
let advice: Fields

const links = [
    { linkId: LINK_1, partnerAlias: "샌드박스 회원 1", createdAt: "2026-12-29T03:00:00Z" },
    { linkId: LINK_2, partnerAlias: "샌드박스 회원 2", createdAt: "2026-12-29T03:00:00Z" },
]

/** Members only reach their own data, and the trainer only what is shared at that moment. */
function weightBackend() {
    let count = 0
    const own = ({ persona }: Sent) => stored[persona as Member]
    server.on("GET /api/exercises/catalog", { body: [{ id: 17, nameKr: "벤치프레스", nameEn: "Bench Press" }, { id: 18, nameKr: "스쿼트", nameEn: "Squat" }] })
    server.on(RECOMMEND, ({ body }) => ({ body: { ...advice, recommendationId: `rec-${++count}`, exerciseId: (body as Fields).exerciseId } }))
    server.on(FEEDBACK, (sent) => {
        const row: Fields = { ...(sent.body as Fields), exerciseId: "17", recommendedWeightKg: 60, recordedAt: "2026-12-29T10:00:00" }
        const rows = own(sent)
        rows.feedback = [row, ...rows.feedback.filter(({ recommendationId }) => recommendationId !== row.recommendationId)]
        return { body: row }
    })
    server.on(READ_SHARING, ({ persona }) => ({ body: { enabled: shared[persona as Member], trainerId: null } }))
    server.on(SET_SHARING, ({ persona, body }) => {
        shared[persona as Member] = (body as { enabled: boolean }).enabled
        return { body: { enabled: shared[persona as Member], trainerId: null } }
    })
    for (const member of ["MEMBER_1", "MEMBER_2"] as const) {
        const visible = (reply: () => Reply) => () => (shared[member] ? reply() : { status: 404 })
        const rows = () => stored[member]
        server.on(`GET ${memberPath(member, "feedback")}`, visible(() => ({ body: rows().feedback })))
        server.on(`GET ${memberPath(member, "prescriptions")}`, visible(() => ({ body: rows().constraints })))
        for (const exerciseId of ["17", "18"]) {
            const path = memberPath(member, `prescriptions/${exerciseId}`)
            const others = () => rows().constraints.filter((row) => row.exerciseId !== exerciseId)
            server.on(`PUT ${path}`, ({ body }) => {
                const row = { ...(body as Fields), exerciseId }
                rows().constraints = [...others(), row]
                return { body: row }
            })
            server.on(`DELETE ${path}`, () => {
                rows().constraints = others()
                return { status: 204 }
            })
        }
    }
    server.on("GET /api/trainer/links", ({ persona }) => ({
        body: persona === "TRAINER" ? links : [{ ...links[0], partnerAlias: "샌드박스 트레이너" }],
    }))
}

beforeAll(async () => {
    vi.stubEnv("NEXT_PUBLIC_BASE_URL", BASE)
    vi.stubEnv("NEXT_PUBLIC_API_BASE_URL", "")
    SandboxFrame = (await import("@/app/admin/sandbox/_components/SandboxFrame")).SandboxFrame
    SandboxHome = (await import("@/app/admin/sandbox/_components/SandboxHome")).SandboxHome
})
afterAll(() => vi.unstubAllEnvs())
beforeEach(() => {
    server = sandboxServer()
    vi.stubGlobal("fetch", server.fetch)
    signIn()
    shared = { MEMBER_1: false, MEMBER_2: false }
    stored = { MEMBER_1: { feedback: [], constraints: [] }, MEMBER_2: { feedback: [], constraints: [] } }
    advice = {
        weightKg: 60,
        confidence: "MEDIUM",
        reasons: ["최근 3회 모두 목표 횟수를 채웠어요", "트레이너가 정한 최대 중량 안이에요"],
        exploration: false,
        recent: [{ date: "2026-12-20", weightKg: 57.5, reps: 8, rir: 2 }],
        version: "v1",
        blocked: false,
    }
    weightBackend()
})
afterEach(() => {
    // In every test: each weight request names a persona that was confirmed before it, and a write directly before it.
    const trail = server.trail()
    server.sent.forEach(({ call, persona, init }, index) => {
        if (!call.includes("/api/weight/")) return
        expect(persona, call).toMatch(/^(TRAINER|MEMBER_[12])$/)
        const confirmed = `${persona} GET /api/trainer/me`
        expect(init.method === "GET" ? trail.slice(0, index) : [trail[index - 1]], call).toContain(confirmed)
    })
    // The browser keeps nothing.
    expect([...storage.keys()]).toEqual(["auth-storage"])
})

const weight = () => server.sent.filter(({ call }) => call.includes("/api/weight/"))
const sentTo = (call: string) => server.sent.filter((item) => item.call === call)
const role = () => ["트레이너", "회원 1", "회원 2"].find((name) => button(name).getAttribute("aria-pressed") === "true") ?? null

async function open(persona: "트레이너" | "회원 1" | "회원 2") {
    await mount(
        <SandboxFrame>
            <SandboxHome owner={OWNER} />
        </SandboxFrame>,
    )
    await enter(persona)
}
async function enter(persona: "트레이너" | "회원 1" | "회원 2") {
    await press(persona)
    if (button("루틴").getAttribute("aria-selected") !== "true") await press("루틴")
    await press(persona === "트레이너" ? OPEN_TRAINER : OPEN_MEMBER)
}
async function pickBench() {
    await type("운동 찾기", "벤치")
    await press("벤치프레스Bench Press")
}
async function recommend() {
    await pickBench()
    await press(ASK)
}
async function openShared(member: "샌드박스 회원 1" | "샌드박스 회원 2" = "샌드박스 회원 1") {
    await press(member)
    await press(SHOW)
}

describe("opening", () => {
    it.each(["회원 1", "트레이너"] as const)("asks for nothing about weights as %s until it is opened", async (persona) => {
        await mount(
            <SandboxFrame>
                <SandboxHome owner={OWNER} />
            </SandboxFrame>,
        )
        await press(persona)
        await press("루틴")
        expect(weight()).toEqual([])
        await press(persona === "트레이너" ? OPEN_TRAINER : OPEN_MEMBER)
        expect(weight().map(({ call, persona: as }) => [call, as])).toEqual(persona === "트레이너" ? [] : [[READ_SHARING, "MEMBER_1"]])
    })
})

describe("a recommendation", () => {
    it("is asked for the chosen exercise as this member, and shows the weight, the reasons and the confidence", async () => {
        await open("회원 2")
        expect(button(ASK).disabled).toBe(true)
        await pickBench()
        await type("목표 횟수(선택)", "8")
        await press("낮음")
        await check("이 운동을 할 때 통증이 있어요")
        await press(ASK)
        expect(sentTo(RECOMMEND).map(({ persona, body }) => [persona, body])).toEqual([
            ["MEMBER_2", { exerciseId: "17", exerciseName: "벤치프레스", targetReps: 8, readiness: "LOW", pain: true }],
        ])
        expect(server.trail().slice(-2)).toEqual(["MEMBER_2 GET /api/trainer/me", `MEMBER_2 ${RECOMMEND}`])
        for (const line of ["벤치프레스 추천 중량", "60kg", "신뢰도 보통", "최근 3회 모두 목표 횟수를 채웠어요", "12월 20일 · 57.5kg · 8회 · RIR 2"]) {
            expect(screen()).toContain(line)
        }
        // Nothing is decided for the member.
        expect(sentTo(FEEDBACK)).toEqual([])
        expect(["추천대로", "중량 바꾸기", "쓰지 않기"].map((name) => button(name).getAttribute("aria-pressed"))).toEqual(["false", "false", "false"])
    })

    it("sends one request for two quick presses, and none for a wrong repetition count", async () => {
        await open("회원 1")
        await pickBench()
        await type("목표 횟수(선택)", "51")
        expect(button(ASK).disabled).toBe(true)
        await type("목표 횟수(선택)", "")
        const ask = button(ASK)
        await act(async () => {
            click(ask)
            click(ask)
        })
        await settle()
        expect(sentTo(RECOMMEND).map(({ body }) => body)).toEqual([{ exerciseId: "17", exerciseName: "벤치프레스", pain: false }])
    })

    it("is accepted first and completed with the result later, for the same recommendation", async () => {
        await open("회원 1")
        await recommend()
        await press("추천대로")
        await press("선택 저장")
        expect(screen()).toContain("운동한 뒤 결과를 적어 다시 저장할 수 있어요")
        await type("실제 횟수(선택)", "8")
        await type("남은 여유 횟수(선택)", "1")
        await check("자세가 무너졌어요")
        expect(["추천대로", "중량 바꾸기", "쓰지 않기"].map((name) => button(name).disabled)).toEqual([true, true, true])
        await press("결과 다시 저장")
        const flags = { failed: false, formIssue: false, pain: false }
        expect(sentTo(FEEDBACK).map(({ body }) => body)).toEqual([
            { recommendationId: "rec-1", decision: "ACCEPTED", ...flags },
            { recommendationId: "rec-1", decision: "ACCEPTED", actualWeightKg: 60, actualReps: 8, actualRir: 1, ...flags, formIssue: true },
        ])
        expect(stored.MEMBER_1.feedback).toHaveLength(1)
    })

    it("needs another weight when it is changed", async () => {
        await open("회원 1")
        await recommend()
        await press("중량 바꾸기")
        await press("선택 저장")
        expect(screen()).toContain("0보다 크고")
        await type("바꾼 중량", "60")
        expect(screen()).toContain("추천과 같은 중량이에요")
        await press("선택 저장")
        expect(sentTo(FEEDBACK)).toEqual([])
        await type("바꾼 중량", "55.5")
        await type("이유(선택)", " 어깨가 불편해요 ")
        await press("선택 저장")
        expect(sentTo(FEEDBACK)[0].body).toMatchObject({ decision: "MODIFIED", actualWeightKg: 55.5, reason: "어깨가 불편해요" })
    })

    it("is rejected without a result", async () => {
        await open("회원 1")
        await recommend()
        await press("쓰지 않기")
        expect(names("INPUT")).not.toContain("실제 횟수(선택)")
        await press("선택 저장")
        expect(sentTo(FEEDBACK).map(({ body }) => body)).toEqual([{ recommendationId: "rec-1", decision: "REJECTED" }])
    })

    it.each<[string, Fields, string[], string]>([
        // A weight that comes with a block is not shown either.
        ["is blocked", { blocked: true, weightKg: 40, confidence: "LOW" }, ["쓰지 않기"], "지금은 이 운동의 중량을 추천하지 않아요"],
        ["has no weight", { weightKg: null, exploration: true }, ["중량 바꾸기", "쓰지 않기"], "추천할 중량을 정하지 못했어요"],
    ])("cannot be accepted when it %s", async (_name, patch, offered, title) => {
        advice = { ...advice, ...patch }
        await open("회원 1")
        await recommend()
        expect(screen()).toContain(title)
        expect(screen()).not.toContain("40kg")
        expect(["추천대로", "중량 바꾸기", "쓰지 않기"].filter(has)).toEqual(offered)
    })

    it.each<[string, Reply | (() => Promise<Reply>)]>([
        ["about another exercise", { body: { recommendationId: "x", exerciseId: "18", weightKg: 90, confidence: "HIGH", reasons: [], exploration: false, recent: [], blocked: false } }],
        ["unreadable", { body: { weightKg: 90 } }],
        ["lost", () => Promise.reject(new TypeError("network"))],
    ])("is not shown when the answer is %s, and is not asked for again by itself", async (_name, reply) => {
        server.on(RECOMMEND, reply)
        await open("회원 1")
        await recommend()
        expect(screen()).toContain("추천을 받지 못했어요")
        expect(screen()).not.toContain("90kg")
        expect(sentTo(RECOMMEND)).toHaveLength(1)
        expect(button(ASK).disabled).toBe(false)
    })

    it("keeps the decision when its answer was lost, so a second save cannot contradict the first", async () => {
        await open("회원 1")
        await recommend()
        await press("추천대로")
        server.on(FEEDBACK, () => Promise.reject(new TypeError("network")))
        await press("선택 저장")
        expect(screen()).toContain("저장됐는지 확인하지 못했어요")
        expect(button("쓰지 않기").disabled).toBe(true)
        expect(sentTo(FEEDBACK)).toHaveLength(1)
    })

    it("keeps the choice open when the server refused it", async () => {
        await open("회원 1")
        await recommend()
        await press("추천대로")
        server.on(FEEDBACK, { status: 400 })
        await press("선택 저장")
        expect(screen()).toContain("저장되지 않았어요")
        expect(button("쓰지 않기").disabled).toBe(false)
    })

    it("leaves nothing behind for another one", async () => {
        await open("회원 1")
        await recommend()
        await press("중량 바꾸기")
        await type("바꾼 중량", "55")
        await press("조건 바꿔 다시 추천받기")
        expect(screen()).not.toContain("60kg")
        await press(ASK)
        expect(has("선택 저장")).toBe(false)
        await press("중량 바꾸기")
        expect(input("바꾼 중량").value).toBe("")
        await type("바꾼 중량", "50")
        await press("선택 저장")
        expect(sentTo(FEEDBACK).map(({ body }) => (body as Fields).recommendationId)).toEqual(["rec-2"])
    })
})

describe("sharing with the trainer", () => {
    it("is off until the member agrees, and is turned off again with one press", async () => {
        await open("회원 1")
        expect(screen()).toContain("지금은 공유하지 않아요")
        expect([button(SHARE).disabled, has(STOP)]).toEqual([true, false])
        await check(AGREE)
        await press(SHARE)
        expect(shared).toEqual({ MEMBER_1: true, MEMBER_2: false })
        expect(screen()).toContain("지금 공유하고 있어요")
        await press(STOP)
        expect(shared.MEMBER_1).toBe(false)
        expect(sentTo(SET_SHARING).map(({ persona, body }) => [persona, body])).toEqual([
            ["MEMBER_1", { enabled: true }],
            ["MEMBER_1", { enabled: false }],
        ])
        // The tick does not carry over to the next agreement.
        expect(button(SHARE).disabled).toBe(true)
    })

    it("can be turned off when its state cannot be loaded", async () => {
        shared.MEMBER_1 = true
        server.on(READ_SHARING, { status: 500 })
        await open("회원 1")
        expect(screen()).toContain("공유 상태를 확인하지 못했어요")
        expect(has(SHARE)).toBe(false)
        await press(STOP)
        expect(shared.MEMBER_1).toBe(false)
    })

    it.each<[string, Reply | (() => Promise<Reply>)]>([
        ["is lost", () => Promise.reject(new TypeError("network"))],
        ["still says on", { body: { enabled: true, trainerId: null } }],
        ["is a refusal", { status: 409 }],
    ])("never claims to be off when the answer %s", async (_name, reply) => {
        shared.MEMBER_1 = true
        await open("회원 1")
        server.on(SET_SHARING, reply)
        await press(STOP)
        expect(screen()).toContain("트레이너에게 아직 보일 수 있으니 다시 꺼 주세요")
        expect(screen()).not.toContain("공유를 껐어요")
        expect(button(STOP).disabled).toBe(false)
    })

    it.each<[string, Reply, string]>([
        ["no workout is shared yet", { status: 409, body: { code: "WEIGHT_WORKOUT_SHARE_REQUIRED" } }, "이 트레이너에게 운동 기록을 먼저 공유해 주세요"],
        ["the link ended", { status: 404 }, "연결 탭에서 트레이너와 연결돼 있는지 확인해 주세요"],
    ])("says what is missing when %s, and stays off", async (_name, reply, hint) => {
        server.on(SET_SHARING, reply)
        await open("회원 1")
        await check(AGREE)
        await press(SHARE)
        expect(screen()).toContain(hint)
        expect(screen()).toContain("지금은 공유하지 않아요")
        expect(role()).toBe("회원 1")
    })
})

describe("the trainer", () => {
    const LIMITS = { exerciseId: "17", weightKg: 50, fixed: false, maxWeightKg: 80, unitKg: 2.5, targetRir: 2, deloadUntil: "2027-01-05", deloadPercent: 10, note: "천천히" }
    const PATH = memberPath("MEMBER_1", "prescriptions/17")

    it("reads what the chosen member shared, only after asking for it", async () => {
        shared.MEMBER_1 = true
        stored.MEMBER_1 = {
            feedback: [
                { recommendationId: "r1", exerciseId: "17", decision: "MODIFIED", recommendedWeightKg: 60, actualWeightKg: 55, actualReps: 6, actualRir: 0, failed: true, reason: "무거웠어요", recordedAt: "2026-12-28T23:30:00" },
            ],
            constraints: [LIMITS],
        }
        await open("트레이너")
        expect(has(SHOW)).toBe(false)
        await press("샌드박스 회원 1")
        expect(weight()).toEqual([])
        await press(SHOW)
        expect(weight().map(({ call, persona }) => [call, persona])).toEqual([
            [`GET ${memberPath("MEMBER_1", "feedback")}`, "TRAINER"],
            [`GET ${memberPath("MEMBER_1", "prescriptions")}`, "TRAINER"],
        ])
        for (const line of ["운동 번호 17 · 12월 28일", "추천 60kg · 중량을 바꿈", "실제 55kg · 6회 · RIR 0", "실패", "이유: 무거웠어요", "지정 50kg · 최대 80kg · RIR 2 · 2.5kg 단위 · 디로드 10% · 디로드 1월 5일까지 · 메모 천천히"]) {
            expect(screen()).toContain(line)
        }
        // Another member starts closed.
        await press("샌드박스 회원 2")
        expect(screen()).not.toContain("무거웠어요")
        expect(has(SHOW)).toBe(true)
    })

    it("sees nothing while the member does not share, and nothing any more once it ended", async () => {
        await open("트레이너")
        await openShared()
        expect(screen()).toContain("회원이 공유를 켰는지 확인해 주세요")
        expect(has("이 운동에 제한 정하기")).toBe(false)

        shared.MEMBER_1 = true
        stored.MEMBER_1.constraints = [LIMITS]
        await press("다시 불러오기")
        expect(screen()).toContain("최대 80kg")
        shared.MEMBER_1 = false
        await press("공유된 중량 결과 새로고침")
        expect(screen()).not.toContain("최대 80kg")
        expect(role()).toBe("트레이너")
    })

    it("sets a limit for an exercise from a result, for this member only", async () => {
        shared.MEMBER_1 = true
        await open("트레이너")
        await openShared()
        await type("운동 번호", "17")
        await press("이 운동에 제한 정하기")
        await press("제한 저장")
        expect(screen()).toContain("제한을 하나 이상 입력해 주세요")
        await check("지정 중량으로 고정해요")
        expect(screen()).toContain("고정하려면 지정 중량을 입력해 주세요")
        await type("지정 중량(선택)", "50")
        await type("최대 중량(선택)", "45")
        expect(screen()).toContain("지정 중량보다 작을 수 없어요")
        await type("최대 중량(선택)", "")
        await type("최소 횟수(선택)", "10")
        await type("최대 횟수(선택)", "8")
        expect(screen()).toContain("최소 횟수보다 작을 수 없어요")
        await type("최대 횟수(선택)", "12")
        expect(sentTo(`PUT ${PATH}`)).toEqual([])
        await press("제한 저장")
        expect(sentTo(`PUT ${PATH}`).map(({ persona, body }) => [persona, body])).toEqual([["TRAINER", { weightKg: 50, fixed: true, minReps: 10, maxReps: 12 }]])
        expect(screen()).toContain("지정 50kg 고정 · 10~12회")
        expect(stored.MEMBER_2.constraints).toEqual([])
    })

    it("keeps what the form has no field for, because saving replaces everything", async () => {
        shared.MEMBER_1 = true
        stored.MEMBER_1.constraints = [LIMITS]
        await open("트레이너")
        await openShared()
        await press("운동 번호 17 제한 고치기")
        expect(screen()).toContain("그대로 두는 설정: 2.5kg 단위 · 디로드 10% · 디로드 1월 5일까지 · 메모 천천히")
        await type("최대 중량(선택)", "70")
        await press("제한 저장")
        expect(stored.MEMBER_1.constraints).toEqual([{ ...LIMITS, maxWeightKg: 70 }])
    })

    it("withdraws a limit after a confirmation", async () => {
        shared.MEMBER_1 = true
        stored.MEMBER_1.constraints = [LIMITS]
        await open("트레이너")
        await openShared()
        await press("운동 번호 17 제한 해제")
        expect(dialog()).toContain("샌드박스 회원 1 · 운동 번호 17")
        expect(sentTo(`DELETE ${PATH}`)).toEqual([])
        await press("제한 해제하기")
        expect(sentTo(`DELETE ${PATH}`)).toHaveLength(1)
        expect(screen()).toContain("걸어 둔 제한이 없어요")
    })

    it("does not say that a limit was saved when the answer was lost, and reads the list again", async () => {
        shared.MEMBER_1 = true
        stored.MEMBER_1.constraints = [LIMITS]
        await open("트레이너")
        await openShared()
        await press("운동 번호 17 제한 고치기")
        server.on(`PUT ${PATH}`, () => Promise.reject(new TypeError("network")))
        const reads = sentTo(`GET ${memberPath("MEMBER_1", "prescriptions")}`).length
        await press("제한 저장")
        expect(screen()).toContain("처리됐는지 확인하지 못했어요")
        expect(sentTo(`PUT ${PATH}`)).toHaveLength(1)
        expect(sentTo(`GET ${memberPath("MEMBER_1", "prescriptions")}`)).toHaveLength(reads + 1)
        expect(has("제한 저장")).toBe(false)
    })

    it("starts again when a link ends, and never asks with the ended one", async () => {
        const NEW_LINK = "0a1b2c3d-0000-4000-8000-0000000000c1"
        shared.MEMBER_1 = true
        stored.MEMBER_1.constraints = [LIMITS]
        await open("트레이너")
        await openShared()
        expect(screen()).toContain("최대 80kg")
        await press("연결")
        await press("연결 끊기")
        server.on("GET /api/trainer/links", { body: [{ ...links[0], linkId: NEW_LINK }] })
        await press("연결 끊기")
        const before = weight().length
        await press("루틴")
        expect(screen()).not.toContain("최대 80kg")
        await press(OPEN_TRAINER)
        await press(SHOW)
        const paths = weight().slice(before).map(({ call }) => call)
        expect(paths).toEqual([`GET /api/weight/members/${NEW_LINK}/feedback`, `GET /api/weight/members/${NEW_LINK}/prescriptions`])
    })
})

describe("the guards of the sandbox", () => {
    it("closes the role when an answer does not name it, and shows nothing of that answer", async () => {
        server.on(RECOMMEND, { body: { ...advice, recommendationId: "real", exerciseId: "17" }, echo: null })
        await open("회원 1")
        await recommend()
        expect(screen()).toContain("테스트 역할이 적용됐는지 확인하지 못해 닫았어요")
        expect(screen()).not.toContain("60kg")
        expect(role()).toBeNull()
    })

    it("changes nothing when the server stops answering as the member", async () => {
        await open("회원 1")
        await check(AGREE)
        server.on("GET /api/trainer/me", { body: me(null), echo: null })
        await press(SHARE)
        expect(sentTo(SET_SHARING)).toEqual([])
        expect(role()).toBeNull()
    })

    it("closes the trainer's role on a 403, like every other request of the sandbox", async () => {
        server.on(`GET ${memberPath("MEMBER_1", "feedback")}`, { status: 403 })
        await open("트레이너")
        await openShared()
        expect(screen()).toContain("서버가 요청을 거절해 닫았어요")
        expect(role()).toBeNull()
    })

    it.each<[string, string, () => Promise<void>]>([
        ["a recommendation", RECOMMEND, recommend],
        ["a sharing change", SET_SHARING, async () => (await check(AGREE), await press(SHARE))],
    ])("keeps the roles and the reset locked while %s is pending", async (_name, call, start) => {
        await open("회원 1")
        const late = deferred<Reply>()
        server.on(call, () => late.promise)
        await start()
        const locks = () => ["트레이너", "회원 1", "회원 2", RESET].map((name) => button(name).disabled)
        expect(locks()).toEqual([true, true, true, true])
        late.resolve({ status: 500 })
        await settle()
        expect(locks()).toEqual([false, false, false, false])
    })

    it("shows the next role nothing of the last one", async () => {
        shared.MEMBER_1 = true
        await open("회원 1")
        await recommend()
        await press("중량 바꾸기")
        await type("바꾼 중량", "55")
        await enter("회원 2")
        expect(screen()).not.toMatch(/60kg|추천 이유|지금 공유하고 있어요/)
        expect(names("INPUT")).not.toContain("바꾼 중량")
        expect(screen()).toContain("지금은 공유하지 않아요")
    })

    it("closes the role before a reset, and starts closed afterwards", async () => {
        await open("회원 1")
        await recommend()
        await press(RESET)
        await check("테스트 데이터만 지우는 것을 확인했어요")
        await press("초기화")
        expect(role()).toBeNull()
        expect(screen()).not.toContain("60kg")
        const before = weight().length
        await press("회원 1")
        expect(has(OPEN_MEMBER)).toBe(true)
        expect(weight()).toHaveLength(before)
    })

    it("carries a result and a limit from one side to the other through the server only", async () => {
        await open("회원 1")
        await check(AGREE)
        await press(SHARE)
        await recommend()
        await press("추천대로")
        await type("실제 횟수(선택)", "8")
        await press("선택 저장")

        await enter("트레이너")
        await openShared()
        expect(screen()).toContain("추천 60kg · 추천대로 함")
        await press("운동 번호 17 12월 29일 결과로 제한 정하기")
        await type("최대 중량(선택)", "50")
        await press("제한 저장")
        expect(stored.MEMBER_1.constraints).toEqual([{ exerciseId: "17", fixed: false, maxWeightKg: 50 }])

        await enter("회원 1")
        await press(STOP)
        await enter("트레이너")
        await openShared()
        expect(screen()).toContain("회원이 공유를 켰는지 확인해 주세요")
        expect(screen()).not.toContain("추천대로 함")
        expect(server.sent.filter(({ persona, init }) => persona === null && init.method !== "GET")).toEqual([])
    })
})
