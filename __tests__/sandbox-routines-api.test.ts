import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import type { Persona } from "@/app/admin/sandbox/_lib/sandboxContract"
import { openPersonaSession, type CloseReason } from "@/app/admin/sandbox/_lib/sandboxSession"
import { generateDraft, loadSaved, loadSavedOne, parseDraft, parseSaved, saveDraft } from "@/app/admin/sandbox/routines/routinesApi"
import {
    cancelledMessage,
    DEFAULT_SETTINGS,
    describeBlock,
    generateFailure,
    nextSoreness,
    PRESETS,
    saveRefusal,
    togglePreset,
    toRequest,
} from "@/app/admin/sandbox/routines/routinesModel"
import { ContractError } from "@/app/trainer/contract"
import failedGolden from "@/docs/ops/golden-examples/generate.response.failed.empty-candidate.golden.json"
import fallbackGolden from "@/docs/ops/golden-examples/generate.response.fallback.golden.json"
import finalizeGolden from "@/docs/ops/golden-examples/finalize.response.golden.json"
import { masterAnswer, memberAnswer, sandboxAnswer } from "./ai-budget-fixtures"
import { DRAFT_ID, fakeServer, final, FINAL_ID, generated, lost, NOON, OWNER, ownerStorage, page, refused, TODAY, type FakeServer } from "./sandbox-routines-fixtures"

/* The real session and the real screen code. Only `send`, the last step before the network, is replaced. */

vi.mock("@/lib/axios/AxiosController", () => {
    throw new Error("the real account's HTTP client was loaded")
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

let server: FakeServer
let owner: ReturnType<typeof ownerStorage>
let closed: CloseReason[]
const fetchSpy = vi.fn()

const open = (persona: Persona = "MEMBER_1") => openPersonaSession({ owner: OWNER, persona, onClosed: (reason) => closed.push(reason), send: server.send })
const request = toRequest({ ...DEFAULT_SETTINGS, targetMuscles: ["chest"] })
const generate = (session = open(), signal = new AbortController().signal, onSend = () => {}) => generateDraft(session, request, signal, onSend)
const sent = () => server.requests.map(({ endpoint }) => endpoint)

beforeEach(() => {
    vi.useFakeTimers({ toFake: ["Date"], now: NOON })
    server = fakeServer()
    owner = ownerStorage()
    closed = []
    vi.stubGlobal("window", { localStorage: owner.storage })
    vi.stubGlobal("localStorage", owner.storage)
    vi.stubGlobal("fetch", fetchSpy)
})
afterEach(() => {
    expect(fetchSpy).not.toHaveBeenCalled()
    expect(owner.log.writes).toEqual([])
    expect(new Set(owner.log.reads)).toEqual(new Set(owner.log.reads.length > 0 ? ["auth-storage"] : []))
    vi.unstubAllGlobals()
    vi.useRealTimers()
})

describe("generating", () => {
    it.each<Persona>(["TRAINER", "MEMBER_1", "MEMBER_2"])("asks for the allowance of %s and then sends one paid request as that role", async (persona) => {
        const onSend = vi.fn()
        await generate(open(persona), undefined, onSend)
        expect(sent()).toEqual(["me", "budget", "me", "generate"])
        expect(new Set(server.requests.map((item) => item.persona))).toEqual(new Set([persona]))
        expect(server.of("generate")[0]).toMatchObject({ ai: true, body: request })
        expect(onSend).toHaveBeenCalledTimes(1)
    })

    it.each<[string, () => unknown]>([
        ["no routine left", () => sandboxAnswer({ limits: [{ feature: "ROUTINE", limit: 5, used: 5, remaining: 0 }] })],
        ["AI is paused", () => sandboxAnswer({ blockReason: "BUDGET_STOP" })],
        ["AI is off", () => sandboxAnswer({ enabled: false })],
        ["the counts are of another day", () => sandboxAnswer({ dayKst: "2026-12-28" })],
        ["the counts are unreadable", () => ({})],
        ["the counts are the unlimited owner's", () => masterAnswer()],
        ["the server does not say whose counts they are", () => memberAnswer()],
        ["the check fails", () => lost()],
    ])("sends no paid request when %s", async (_, answer) => {
        server.answers.budget = answer
        const onSend = vi.fn()
        await expect(generate(open(), undefined, onSend)).rejects.toThrow()
        expect(server.count("generate")).toBe(0)
        expect(onSend).not.toHaveBeenCalled()
    })

    it.each([refused(503, "AI_NOT_READY"), refused(503), refused(429), lost()])("sends a paid request once when it fails: %s", async (failure) => {
        server.answers.generate = () => failure
        await expect(generate()).rejects.toBe(failure)
        expect(server.count("generate")).toBe(1)
    })

    it("sends nothing paid after the owner stopped waiting, and drops an answer that still comes", async () => {
        const early = new AbortController()
        server.answers.budget = () => (early.abort(), sandboxAnswer())
        await expect(generate(open(), early.signal)).rejects.toThrow()
        expect(server.count("generate")).toBe(0)

        const late = new AbortController()
        server.answers.budget = () => sandboxAnswer()
        server.answers.generate = () => (late.abort(), generated())
        await expect(generate(open(), late.signal)).rejects.toThrow()
    })

    it("closes and pays nothing when the server stops answering as the persona", async () => {
        const session = open()
        server.answers.budget = (sentRequest) => {
            server.answers.me = () => ({ role: "ADMIN", owner: true })
            return sandboxAnswer({ approved: sentRequest.persona !== null })
        }
        await expect(generate(session)).rejects.toThrow("[Sandbox] closed")
        expect(closed).toEqual(["notSandboxed"])
        expect(server.count("generate")).toBe(0)
    })
})

describe("saving and reading back", () => {
    it("sends every block back unchanged", async () => {
        const draft = await generate()
        await expect(saveDraft(open(), draft)).resolves.toBe(FINAL_ID)
        const [save] = server.of("finalize")
        expect(save.path).toBe(`/api/routines/drafts/${DRAFT_ID}/finalize`)
        expect(save.body).toEqual({
            targetWorkoutDate: TODAY,
            finalRoutinePayload: { routineBlocks: generated().routineBlocks },
            acceptedWithoutEdits: true,
            userEditSummary: [],
        })
    })

    it.each([{}, null, { routineFinalId: "" }, { routineFinalId: "a/b" }, { routineFinalId: FINAL_ID, routineDraftId: "another" }])(
        "does not take %j as a saved routine",
        async (answer) => {
            server.answers.finalize = () => answer
            await expect(saveDraft(open(), parseDraft(generated()))).rejects.toBeInstanceOf(ContractError)
            expect(server.count("finalize")).toBe(1)
        },
    )

    it("does not show another routine as the one that was asked for", async () => {
        await expect(loadSavedOne(open(), "old-1")).resolves.toMatchObject({ finalId: "old-1", title: "저장된 old-1" })
        server.answers.final = () => final("old-2")
        await expect(loadSavedOne(open(), "old-1")).rejects.toBeInstanceOf(ContractError)
    })

    it("reads the pages again in order, stops at the last one and lists a routine once", async () => {
        const pages = [page([final("a"), final("b")], false), page([final("b"), final("c")], true)]
        server.answers.finals = ({ path }) => pages[Number(new URL(path, "https://x.invalid").searchParams.get("page"))]
        const saved = await loadSaved(open(), 3)
        expect([saved.items.map((item) => item.finalId), saved.hasMore]).toEqual([["a", "b", "c"], false])
        expect(server.of("finals").map((item) => item.path)).toEqual(["/api/routines/finals?page=0&size=20", "/api/routines/finals?page=1&size=20"])
        await expect(loadSaved(open(), 1)).resolves.toMatchObject({ hasMore: true })
    })
})

describe("answers", () => {
    it("drops private recommendation details and stale AI load text before a persona can save", () => {
        const [block] = generated().routineBlocks
        const prescription = [{ ...block.prescription[0], targetWeightKg: 40, weightRecommendation: { recent: [{ reps: 9 }] } }]
        const routineBlocks = [{ ...block, exerciseRationale: "60 kg", prescription }]
        const draft = parseDraft(generated({ routineBlocks, rationaleSummary: ["60kg", "유지"] }))
        expect(draft.rationaleSummary).toEqual(["유지"])
        expect(draft.routineBlocks[0].exerciseRationale).toBe("")
        expect(draft.routineBlocks[0].prescription[0]).not.toHaveProperty("weightRecommendation")
        expect(draft.routineBlocks[0].prescription[0].targetWeightKg).toBe(40)
    })


    it("reads the golden generate answers", () => {
        expect(parseDraft(generated())).toEqual(generated())
        expect(parseDraft(fallbackGolden)).toMatchObject({ isFallback: true, generationStatus: "fallback" })
        expect(parseDraft(failedGolden)).toMatchObject({ generationStatus: "failed", routineBlocks: [] })
    })

    it("reads the golden saved routine, which has only blocks in its payload", () => {
        expect(parseSaved(finalizeGolden)).toEqual({
            finalId: FINAL_ID,
            draftId: DRAFT_ID,
            title: "밀기 루틴",
            workoutDate: "2026-05-14",
            minutes: null,
            fallback: false,
            warnings: [],
            blocks: finalizeGolden.finalRoutinePayload.routineBlocks,
        })
    })

    it("takes a left-out weight as none and refuses other broken blocks without repeating their values", () => {
        const [block] = generated().routineBlocks
        const withSet = (patch: object) => generated({ routineBlocks: [{ ...block, prescription: [{ ...block.prescription[0], ...patch }] }] })
        expect(parseDraft(withSet({ targetWeightKg: undefined })).routineBlocks[0].prescription[0].targetWeightKg).toBeNull()
        for (const patch of [{ targetReps: "SECRET" }, { targetRestSec: null }, { targetWeightKg: "SECRET" }, { targetWeightKg: -1 }]) {
            expect(() => parseDraft(withSet(patch))).toThrow(ContractError)
            expect(() => parseDraft(withSet(patch))).not.toThrow(/SECRET/)
        }
        for (const patch of [{ prescription: null }, { exerciseName: " " }]) {
            expect(() => parseDraft(generated({ routineBlocks: [{ ...block, ...patch }] }))).toThrow(ContractError)
        }
        for (const patch of [{ routineBlocks: [] }, { routineBlocks: null }, { routineDraftId: "" }, { routineDraftId: "../finals" }]) {
            expect(() => parseDraft(generated(patch))).toThrow()
        }
    })

    it("shows every difference between sets", () => {
        const [block] = parseDraft(generated()).routineBlocks
        expect(describeBlock(block)).toEqual(["1세트 · 70kg · 8회 · 휴식 120초", "2세트 · 72.5kg · 8회 · 휴식 120초", "3세트 · 72.5kg · 8회 · 휴식 120초"])
        expect(describeBlock({ ...block, prescription: block.prescription.slice(1) })).toEqual(["2세트 · 72.5kg · 8회 · 휴식 120초"])
    })
})

describe("settings", () => {
    it("sends every setting", () => {
        const [push] = PRESETS
        const settings = {
            ...DEFAULT_SETTINGS,
            targetMuscles: togglePreset([], push.muscles),
            timeAvailable: 90,
            equipment: ["BARBELL", "DUMBBELL"],
            goal: "strength" as const,
            readinessLevel: "low",
            painAreas: ["knees"],
            domsData: nextSoreness(nextSoreness(nextSoreness({}, "chest"), "chest"), "abs"),
            userNote: " 스쿼트 제외 ",
        }
        expect(toRequest(settings)).toEqual({
            targetSplitLabel: "push",
            targetMuscles: ["chest", "front-deltoids", "triceps"],
            readinessLevel: "low",
            timeAvailableMin: 90,
            currentPainAreas: ["knees"],
            currentDoms: [
                { bodyPart: "chest", level: "moderate" },
                { bodyPart: "abs", level: "mild" },
            ],
            unavailableEquipment: ["MACHINE", "CABLE"],
            goal: "strength",
            userNote: "스쿼트 제외",
        })
    })

    it("names a split only while it is exactly the choice, and takes a preset back", () => {
        const split = (targetMuscles: string[]) => toRequest({ ...DEFAULT_SETTINGS, targetMuscles }).targetSplitLabel
        const [push, pull] = PRESETS
        expect(split([...push.muscles].reverse())).toBe("push")
        expect(split(["chest"])).toBe("custom")
        const both = togglePreset(togglePreset([], push.muscles), pull.muscles)
        expect(split(both)).toBe("custom")
        expect(togglePreset(both, push.muscles)).toEqual(pull.muscles)
    })

    it("blocks all gear when none is chosen, and clears soreness on the third tap", () => {
        expect(toRequest({ ...DEFAULT_SETTINGS, equipment: [] }).unavailableEquipment).toEqual(["BARBELL", "DUMBBELL", "MACHINE", "CABLE"])
        expect(toRequest(DEFAULT_SETTINGS).unavailableEquipment).toEqual([])
        expect(nextSoreness({ chest: 2, abs: 1 }, "chest")).toEqual({ abs: 1 })
    })
})

describe("wording of a failure", () => {
    const text = (cause: unknown, sentAlready = true) => {
        const { title, body } = generateFailure(cause, sentAlready)
        return `${title} ${body}`
    }

    it("tells that AI is not ready apart from a server error, and leaves the retry to the owner", () => {
        expect(text(refused(503, "AI_NOT_READY"))).toMatch(/아직 준비되지 않았어요.*자동으로 다시 보내지 않아요/)
        expect(text(refused(503))).toMatch(/서버에 문제가 생겼어요.*비용이 들었을 수 있어요.*자동으로 다시 보내지 않아요/)
    })

    it("asks for the test accounts, not for other settings, when they are not ready", () => {
        for (const sentAlready of [true, false]) {
            expect(text(refused(409, "SANDBOX_NOT_READY"), sentAlready)).toMatch(/테스트 계정이 준비되지 않았어요.*AI에는 요청이 가지 않았어요/)
            expect(text(refused(409, "SANDBOX_NOT_READY"), sentAlready)).not.toContain("조건")
        }
    })

    it("says that the count may be used after a lost, late or unreadable answer", () => {
        for (const cause of [lost(), refused(504), new ContractError("sandbox json"), new Error("[Runtime Guard] x")]) {
            expect(text(cause)).toContain("비용이 들었을 수 있어요")
        }
    })

    it("never claims a cost when nothing was sent", () => {
        for (const cause of [lost(), refused(503), refused(500)]) {
            expect(text(cause, false)).toContain("AI 요청은 보내지 않았어요")
            expect(text(cause, false)).not.toContain("비용이 들었을")
        }
        expect(cancelledMessage(false).body).toContain("보내지 않았어요")
        expect(cancelledMessage(true).body).toContain("비용이 들었을 수 있어요")
    })

    it("names the limits the server reports late", () => {
        expect(text(refused(429, "AI_RATE_LIMIT"))).toContain("오늘의 AI 한도에 도달했어요")
        expect(text(refused(503, "AI_PAID_UNAVAILABLE"))).toContain("지금은 AI를 쓸 수 없어요")
    })

    it("treats only a clear refusal as not saved", () => {
        for (const status of [400, 404, 422, 429]) expect(saveRefusal(refused(status))).toEqual(expect.any(String))
        for (const cause of [lost(), refused(408), refused(409), refused(500), refused(503), new ContractError("x")]) expect(saveRefusal(cause)).toBeNull()
    })
})
