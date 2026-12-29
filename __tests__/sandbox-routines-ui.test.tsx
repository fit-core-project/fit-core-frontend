import { act, type ReactElement } from "react"
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest"
import type { Persona } from "@/app/admin/sandbox/_lib/sandboxContract"
import { openPersonaSession, type PersonaSession } from "@/app/admin/sandbox/_lib/sandboxSession"
import failedGolden from "@/docs/ops/golden-examples/generate.response.failed.empty-candidate.golden.json"
import { sandboxAnswer } from "./ai-budget-fixtures"
import { dispatch, fakePage, walk, type FakeElement } from "./sandbox-routines-dom"
import { DRAFT_ID, fakeServer, final, FINAL_ID, generated, lost, NOON, OWNER, ownerStorage, page as listPage, refused, type FakeServer } from "./sandbox-routines-fixtures"

/*
 * The screen from the first tap to the read-back, with the real session, shared UI and React DOM. Only the last step before
 * the network is replaced. All data is synthetic.
 */
vi.mock("@/lib/axios/AxiosController", () => {
    throw new Error("the real account's HTTP client was loaded")
})
vi.mock("@/store/authStore", () => {
    throw new Error("the real account's store was loaded")
})
// Stands in for the integrator's wiring and stays correct after it.
vi.mock("@/app/admin/sandbox/_lib/sandboxContract", async (original) => {
    const contract = await original<typeof import("@/app/admin/sandbox/_lib/sandboxContract")>()
    const { permits } = await import("@/app/admin/sandbox/routines/allow")
    return {
        ...contract,
        isAllowed: (...[persona, method, path]: Parameters<typeof contract.isAllowed>) =>
            contract.isAllowed(persona, method, path) || permits(method, path, persona),
    }
})

const GENERATE = "AI 루틴 만들기"
const SAVE = "루틴 저장"
const DRAFT_TITLE = generated().summaryTitle

type Root = { render: (element: ReactElement) => void; unmount: () => void }
let createRoot: (container: Element) => Root
let SandboxRoutines: typeof import("@/app/admin/sandbox/routines").default
let root: Root | null = null
let session: PersonaSession
let server: FakeServer
const owner = ownerStorage()
const { page, fakeWindow } = fakePage(owner.storage)
const fetchSpy = vi.fn()

const flush = async () => {
    for (let i = 0; i < 12; i++) await new Promise((resolve) => setImmediate(resolve))
}
const settle = () => act(flush)
const text = () => page.body.textContent
const all = (tag: string) => walk(page.body).filter((el) => el.tagName === tag)
const nameOf = (el: FakeElement) => el.attributes.get("aria-label") ?? el.textContent

function button(name: string, group?: string): FakeElement {
    const scope = group ? walk(page.body).find((el) => el.attributes.get("aria-label") === group) : page.body
    const found = scope && walk(scope).find((el) => el.tagName === "BUTTON" && nameOf(el) === name)
    if (!found) throw new Error(`no "${name}" in: ${all("BUTTON").map(nameOf).join(" | ")}`)
    return found
}
const has = (name: string) => all("BUTTON").some((el) => nameOf(el) === name)
async function press(name: string, group?: string) {
    const target = button(name, group)
    if (target.disabled) throw new Error(`"${name}" is disabled`)
    await act(async () => dispatch("click", target))
    await settle()
}
async function type(tag: "INPUT" | "TEXTAREA", value: string) {
    const [field] = all(tag)
    field.value = value
    await act(async () => dispatch("input", field))
}
/** The rows of the saved list, not of a routine's exercises. */
const savedRows = () => all("BUTTON").map(nameOf).filter((name) => /운동 \d+개/.test(name))

async function open(persona: Persona = "MEMBER_1") {
    session?.close()
    session = openPersonaSession({ owner: OWNER, persona, onClosed: () => {}, send: server.send })
    root ??= createRoot(page.body.appendChild(page.createElement("div")) as unknown as Element)
    await act(async () => root!.render(<SandboxRoutines session={session} persona={persona} />))
    await settle()
}
/** Chooses 밀기 and generates. */
async function make() {
    await press("밀기")
    await press(GENERATE)
}

beforeAll(async () => {
    vi.stubGlobal("window", fakeWindow)
    vi.stubGlobal("document", page)
    vi.stubGlobal("localStorage", owner.storage)
    vi.stubGlobal("fetch", fetchSpy)
    vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true)
    // React DOM looks for the browser while it loads, so it comes after the globals.
    createRoot = (await import("react-dom/client")).createRoot as unknown as typeof createRoot
    SandboxRoutines = (await import("@/app/admin/sandbox/routines")).default
})
afterAll(() => vi.unstubAllGlobals())

beforeEach(() => {
    vi.useFakeTimers({ toFake: ["Date", "setTimeout", "clearTimeout", "setInterval", "clearInterval"], now: NOON })
    server = fakeServer()
    page.focused = []
})
afterEach(async () => {
    await act(async () => root?.unmount())
    root = null
    page.body.textContent = ""
    vi.useRealTimers()
    expect(fetchSpy).not.toHaveBeenCalled()
    expect(owner.log.writes).toEqual([])
    expect(new Set(owner.log.reads)).toEqual(new Set(["auth-storage"]))
})

describe("before anything is pressed", () => {
    it.each<[Persona, string]>([
        ["TRAINER", "트레이너"],
        ["MEMBER_1", "회원 1"],
        ["MEMBER_2", "회원 2"],
    ])("only reads as %s, and says whose count and which budget it uses", async (persona, label) => {
        await open(persona)
        expect(new Set(server.requests.map((request) => request.method))).toEqual(new Set(["GET"]))
        expect(new Set(server.requests.map((request) => request.persona))).toEqual(new Set([persona]))
        const lines = [`${label}의 하루 횟수를 쓰고`, "실제 선불 공용 예산에서 나가요", "역할마다 따로 세요", `${label}의 저장한 루틴`, "3회 남음", "12월 29일 기준"]
        for (const line of lines) expect(text()).toContain(line)
        expect(text()).not.toMatch(/소유자|무제한/)
        expect(savedRows()).toEqual(["저장된 old-12026년 12월 20일 · 운동 1개", "저장된 old-22026년 12월 20일 · 운동 1개"])
    })

    it("needs a body part and a confirmed allowance", async () => {
        server.answers.budget = () => lost()
        await open()
        await press("밀기")
        expect(button(GENERATE).disabled).toBe(true)
        expect(text()).toContain("오늘 남은 AI 횟수를 확인하지 못했어요")

        server.answers.budget = () => sandboxAnswer()
        await press("오늘 남은 AI 횟수 새로고침")
        expect(button(GENERATE).disabled).toBe(false)
        await press("밀기")
        expect(button(GENERATE).disabled).toBe(true)
        expect(server.count("generate")).toBe(0)
    })

    it.each<[string, object, string]>([
        ["none is left", { limits: [{ feature: "ROUTINE", limit: 5, used: 5, remaining: 0 }] }, "오늘은 다 썼어요"],
        ["AI is paused", { blockReason: "BUDGET_STOP" }, "지금은 AI를 쓸 수 없어요"],
        ["the day's limit is reached", { blockReason: "AI_RATE_LIMIT" }, "오늘의 AI 한도에 도달했어요"],
    ])("stays locked when %s", async (_, patch, copy) => {
        server.answers.budget = () => sandboxAnswer(patch)
        await open()
        await press("밀기")
        expect(button(GENERATE).disabled).toBe(true)
        expect(text()).toContain(copy)
    })
})

describe("generating", () => {
    it("sends the settings the owner chose", async () => {
        await open()
        await press("밀기")
        await press("복부")
        await type("INPUT", "90")
        await press("체지방 감량")
        await press("머신")
        await press("피곤함")
        await press("무릎", "통증이 있는 부위")
        await press("가슴· 정상", "근육통이 있는 부위")
        await type("TEXTAREA", "스쿼트 제외")
        await press(GENERATE)
        expect(server.of("generate")[0].body).toEqual({
            targetSplitLabel: "custom",
            targetMuscles: ["chest", "front-deltoids", "triceps", "abs"],
            readinessLevel: "low",
            timeAvailableMin: 90,
            currentPainAreas: ["knees"],
            currentDoms: [{ bodyPart: "chest", level: "mild" }],
            unavailableEquipment: ["MACHINE"],
            goal: "fatLoss",
            userNote: "스쿼트 제외",
        })
    })

    it("shows the routine without saving it, moves there, and asks for the new count", async () => {
        await open()
        const before = server.count("budget")
        await make()
        for (const line of [DRAFT_TITLE, "AI 추천 루틴", "58분", "1세트 · 70kg · 8회 · 휴식 120초", generated().warnings[0]]) expect(text()).toContain(line)
        expect(page.focused.at(-1)?.textContent).toBe(DRAFT_TITLE)
        expect(server.count("budget")).toBe(before + 2)
        expect(server.count("finalize")).toBe(0)
        expect(text()).toContain("저장을 눌러야 서버에 남아요")
    })

    it("sends one paid request for two quick taps", async () => {
        await open()
        await press("밀기")
        const target = button(GENERATE)
        await act(async () => {
            dispatch("click", target)
            dispatch("click", target)
            await flush()
        })
        expect(server.count("generate")).toBe(1)
    })

    it("sends nothing paid when the allowance ran out after the screen was opened", async () => {
        await open()
        server.answers.budget = () => sandboxAnswer({ blockReason: "AI_RATE_LIMIT" })
        await make()
        expect(server.count("generate")).toBe(0)
        expect(text()).toContain("오늘의 AI 한도에 도달했어요")
    })

    it("keeps the earlier routine and list on 503 AI_NOT_READY, and never sends again by itself", async () => {
        await open()
        await make()
        const rows = savedRows()
        server.answers.generate = () => refused(503, "AI_NOT_READY")
        await press(GENERATE)
        await act(async () => void (await vi.advanceTimersByTimeAsync(3_600_000)))
        await settle()
        expect(server.count("generate")).toBe(2)
        for (const line of ["AI가 아직 준비되지 않았어요", "앞서 만든 루틴은 아래에 그대로 있어요", DRAFT_TITLE]) expect(text()).toContain(line)
        expect(savedRows()).toEqual(rows)
        expect(button(SAVE).disabled).toBe(false)

        server.answers.generate = () => generated({ routineDraftId: "draft-2", summaryTitle: "두 번째" })
        await press(GENERATE)
        expect(server.count("generate")).toBe(3)
        expect(text()).toContain("두 번째")
        expect(text()).not.toMatch(/아직 준비되지 않았어요|앞서 만든 루틴/)
    })

    it.each<[string, () => unknown, string]>([
        ["the server finds no exercise", () => failedGolden, "루틴을 만들 수 없어요"],
        ["the answer is unreadable", () => generated({ routineBlocks: [{}] }), "받은 루틴을 읽지 못했어요"],
        ["the connection breaks", () => lost(), "서버에 연결하지 못했어요"],
    ])("keeps the earlier routine when %s", async (_, answer, copy) => {
        await open()
        await make()
        server.answers.generate = answer
        await press(GENERATE)
        expect(text()).toContain(copy)
        expect(text()).toContain(DRAFT_TITLE)
        expect(server.count("generate")).toBe(2)
    })

    it("says when the routine is not from the AI", async () => {
        server.answers.generate = () => generated({ isFallback: true, generationStatus: "fallback", statusReasonCode: "ai_timeout" })
        await open()
        await make()
        for (const line of ["기본 규칙 루틴", "AI 응답이 늦어 기본 규칙으로 만들었어요"]) expect(text()).toContain(line)
    })

    it("stops waiting when asked, and when the screen goes away", async () => {
        const signals: AbortSignal[] = []
        server.answers.generate = ({ signal }) =>
            new Promise((_, reject) => {
                signals.push(signal!)
                signal!.addEventListener("abort", () => reject(lost()))
            })
        await open()
        await make()
        expect(button(GENERATE).disabled).toBe(true)
        await press("그만 기다리기")
        expect(signals[0].aborted).toBe(true)
        expect(text()).toContain("더 기다리지 않기로 했어요")
        expect(text()).toContain("비용이 들었을 수 있어요")
        expect(has(SAVE)).toBe(false)

        await press(GENERATE)
        await act(async () => root!.unmount())
        root = null
        await settle()
        expect(signals[1].aborted).toBe(true)
        expect(server.count("generate")).toBe(2)
    })
})

describe("saving", () => {
    const savedDraft = () => final(FINAL_ID, { routineDraftId: DRAFT_ID }, { summaryTitle: "서버에 저장된 제목" })

    it("saves once when pressed and shows what the server has now", async () => {
        await open()
        await make()
        server.answers.finals = () => listPage([savedDraft(), final("old-1")])
        server.answers.final = savedDraft
        await press(SAVE)
        expect(server.of("finalize").map((request) => request.path)).toEqual([`/api/routines/drafts/${DRAFT_ID}/finalize`])
        expect(server.of("final").map((request) => request.path)).toEqual([`/api/routines/finals/${FINAL_ID}`])
        expect(all("DIALOG")[0].textContent).toContain("서버에 저장된 제목")
        expect(savedRows()[0]).toContain("서버에 저장된 제목")
        expect(has(SAVE)).toBe(false)
        expect(text()).not.toContain("사라져요")

        await press("닫기")
        expect(all("DIALOG")).toEqual([])
        await press("저장된 내용 보기")
        expect(server.count("final")).toBe(2)
    })

    it("keeps the routine when the server refuses it, and saves again only when pressed", async () => {
        await open()
        await make()
        const lists = server.count("finals")
        server.answers.finalize = () => refused(429)
        await press(SAVE)
        for (const line of ["저장하지 못했어요", "잠시 뒤 다시 저장해 주세요", DRAFT_TITLE]) expect(text()).toContain(line)
        expect([server.count("finalize"), server.count("finals"), all("DIALOG").length]).toEqual([1, lists, 0])
        await press(SAVE)
        expect(server.count("finalize")).toBe(2)
    })

    it("finds a save whose answer was lost in the list instead of saving twice", async () => {
        await open()
        await make()
        server.answers.finalize = () => {
            server.answers.finals = () => listPage([savedDraft()])
            return lost()
        }
        await press(SAVE)
        expect(text()).toContain("저장 응답은 받지 못했지만 저장한 루틴 목록에 있어요")
        expect(has(SAVE)).toBe(false)
        expect(server.count("finalize")).toBe(1)
    })

    it("offers a second save only after the list shows that the first one is missing", async () => {
        await open()
        await make()
        server.answers.finalize = () => refused(500)
        server.answers.finals = () => lost()
        await press(SAVE)
        expect(text()).toContain("저장됐는지 확인하지 못했어요")
        expect(button(SAVE).disabled).toBe(true)
        expect(savedRows()).toHaveLength(2)

        server.answers.finals = () => listPage([final("old-1")])
        await press("목록 다시 확인")
        expect(text()).toContain("저장되지 않은 것으로 보여요")
        expect(text()).toContain(DRAFT_TITLE)
        expect(button(SAVE).disabled).toBe(false)
        expect(server.count("finalize")).toBe(1)
    })

    it("does not send a routine that cannot be saved", async () => {
        const [block] = generated().routineBlocks
        server.answers.generate = () => generated({ routineBlocks: [{ ...block, prescription: [{ ...block.prescription[0], targetReps: 60 }] }] })
        await open()
        await make()
        expect(text()).toContain("이 루틴은 저장할 수 없어요")
        expect(button(SAVE).disabled).toBe(true)
    })
})

describe("saved routines", () => {
    it("keeps the rows when a reload fails, and says so", async () => {
        await open()
        const rows = savedRows()
        server.answers.finals = () => refused(503)
        await press("저장한 루틴 새로고침")
        expect(text()).toContain("저장한 루틴을 불러오지 못했어요")
        expect(savedRows()).toEqual(rows)
    })

    it("reads one routine again on each opening, and retries only when pressed", async () => {
        await open()
        server.answers.final = () => lost()
        await press(savedRows()[0])
        expect(all("DIALOG")[0].textContent).toContain("저장한 루틴을 불러오지 못했어요")
        expect(server.count("final")).toBe(1)
        server.answers.final = () => final("old-1", {}, { summaryTitle: "지금 제목" })
        await press("다시 불러오기")
        expect(all("DIALOG")[0].textContent).toContain("지금 제목")
        expect(server.count("final")).toBe(2)
    })

    it("shows more on request", async () => {
        server.answers.finals = ({ path }) => (path.includes("page=0") ? listPage([final("a")], false) : listPage([final("b")]))
        await open()
        expect(savedRows()).toHaveLength(1)
        await press("더 보기")
        expect(savedRows()).toHaveLength(2)
        expect(has("더 보기")).toBe(false)
    })

    it("says when there are none", async () => {
        server.answers.finals = () => listPage([])
        await open()
        expect(text()).toContain("저장한 루틴이 아직 없어요")
    })
})

it("carries nothing over to the next persona", async () => {
    await open("MEMBER_1")
    await make()
    expect(text()).toContain(DRAFT_TITLE)
    server.answers.finals = () => listPage([])
    await open("MEMBER_2")
    expect(text()).not.toMatch(new RegExp(`${DRAFT_TITLE}|저장된 old-1|고른 부위`))
    expect(text()).toContain("회원 2의 저장한 루틴")
    expect(server.count("generate")).toBe(1)
})
