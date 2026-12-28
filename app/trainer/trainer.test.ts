import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { draftInvalidReason } from "@/app/routine/draft/draftEditing"
import AxiosController from "@/lib/axios/AxiosController"
import routineApiClient from "@/lib/api/routine/routineApiClient"
import { ACTIVE_ROUTINE_KEY, PLAYER_PROGRESS_KEY, ROUTINE_FINAL_ID_KEY } from "@/utils/activeWorkout"
import { PROGRAM_CONTEXT_STORAGE_KEY } from "@/utils/programContext"
import { PLAYER_PATH } from "@/utils/routinePlay"
import trainerApi from "./api"
import { ContractError, isShareable, parseAccepted, parseInvites, parseLinks, parseMe, parsePreview, utcInstant } from "./contract"
import { classifyTrainerError, INVALID_CODE_MESSAGE, trainerErrorMessage } from "./errors"
import { isTrainerEnabled } from "./flag"
import { copyText, describeSets, normalizeInviteCode } from "./format"
import { INITIAL_MEMBER_FLOW, type MemberFlow, memberFlowReducer } from "./memberFlow"
import { decodeSession, readRequestAccountId, resolveGate, SessionChangedError } from "./session"
import { EDIT_PATH, startOwnedRoutine } from "./startRoutine"

vi.mock("@/lib/axios/AxiosController", () => ({
    default: { get: vi.fn(), post: vi.fn(), delete: vi.fn() },
}))
vi.mock("@/lib/api/routine/routineApiClient", () => ({
    default: { getMyFinals: vi.fn(), createManualDraft: vi.fn() },
}))

type Mocks<K extends string> = Record<K, ReturnType<typeof vi.fn>>
const axiosMock = AxiosController as unknown as Mocks<"get" | "post" | "delete">
const routineMock = routineApiClient as unknown as Mocks<"getMyFinals" | "createManualDraft">

const MEMBER_A = "member-a@example.invalid"
const MEMBER_B = "member-b@example.invalid"
const CODE = "SeCrEt-Code_123"
const EXPIRES_AT = "2026-12-29T14:00:00Z"

const encode = (value: unknown) => Buffer.from(JSON.stringify(value)).toString("base64url")
const tokenFor = (sub: string, claims: object = {}) => `${encode({ alg: "none" })}.${encode({ sub, ...claims })}.sig`

let store: Map<string, string>

function login(sub: string) {
    store.set("auth-storage", JSON.stringify({ state: { token: tokenFor(sub), user: null }, version: 0 }))
}

beforeEach(() => {
    vi.resetAllMocks()
    store = new Map()
    const localStorage = {
        getItem: (k: string) => store.get(k) ?? null,
        setItem: (k: string, v: string) => void store.set(k, v),
        removeItem: (k: string) => void store.delete(k),
    }
    ;(globalThis as unknown as { window: unknown }).window = { localStorage }
    ;(globalThis as unknown as { localStorage: unknown }).localStorage = localStorage
    login(MEMBER_A)
})
afterEach(() => {
    vi.unstubAllGlobals()
    delete (globalThis as { window?: unknown }).window
    delete (globalThis as { localStorage?: unknown }).localStorage
})

const set = (setIndex: number, extra: object = {}) => ({ setIndex, setType: "working", targetReps: 10, targetRestSec: 90, ...extra })

const previewResponse = (blocks: unknown[] = [{ order: 1, exerciseId: "30", exerciseName: "벤치프레스", prescription: [set(1), set(2)] }]) => ({
    inviteId: "inv-1",
    trainerAlias: "코치",
    expiresAt: EXPIRES_AT,
    routineBlocks: blocks,
    totalEstimatedTime: 40,
})

/** The accepted copy as the contract allows it: no weights, no rationale. */
const acceptedResponse = () => ({
    linkId: "link-1",
    routine: {
        routineFinalId: "final-new",
        routineDraftId: "draft-new",
        userId: "u-1",
        targetSplitLabel: "push",
        finalRoutinePayload: {
            totalEstimatedTime: 40,
            routineBlocks: [{ order: 1, exerciseId: "30", exerciseName: "벤치프레스", prescription: [set(1), set(2)] }],
        },
    },
})

const httpError = (status: number) => Object.assign(new Error("http"), { response: { status } })

describe("feature flag", () => {
    it.each(["", "false", "TRUE", "1", " true"])("is off for %j", (value) => {
        expect(isTrainerEnabled(value)).toBe(false)
    })

    it("is off when unset and on only for exactly true", () => {
        delete process.env.NEXT_PUBLIC_TRAINER_ENABLED
        expect(isTrainerEnabled()).toBe(false)
        vi.stubEnv("NEXT_PUBLIC_TRAINER_ENABLED", "true")
        expect(isTrainerEnabled()).toBe(true)
        vi.unstubAllEnvs()
    })
})

describe("account gate", () => {
    const session = { accountId: MEMBER_A, demo: false }
    const base = { isLoading: false, session, demoMode: false, requestAccountId: MEMBER_A }

    it("is ready only for one real, verified account", () => {
        expect(resolveGate(base)).toBe("ready")
        expect(resolveGate({ ...base, isLoading: true })).toBe("loading")
        expect(resolveGate({ ...base, session: null })).toBe("login")
        expect(resolveGate({ ...base, demoMode: true })).toBe("demo")
        expect(resolveGate({ ...base, session: { ...session, demo: true } })).toBe("demo")
        expect(resolveGate({ ...base, requestAccountId: MEMBER_B })).toBe("switched")
        // Logged out in another tab: /login would bounce back on this tab's old token, so it needs its own state.
        expect(resolveGate({ ...base, requestAccountId: null })).toBe("signedOut")
    })

    it("takes identity from the token but never a role", () => {
        expect(decodeSession(tokenFor(" Member-A@Example.invalid ", { auth: "ROLE_ADMIN" }))).toEqual({ accountId: MEMBER_A, demo: false })
        expect(decodeSession(tokenFor("x@example.invalid", { demo: true }))?.demo).toBe(true)
        expect(decodeSession("broken")).toBeNull()
        expect(decodeSession(null)).toBeNull()
    })

    it("reads the account the next request will use from storage", () => {
        expect(readRequestAccountId()).toBe(MEMBER_A)
        login(MEMBER_B)
        expect(readRequestAccountId()).toBe(MEMBER_B)
        store.set("auth-storage", "{broken")
        expect(readRequestAccountId()).toBeNull()
    })
})

describe("account isolation of requests", () => {
    it("sends nothing after another tab logged in as someone else", async () => {
        login(MEMBER_B)
        await expect(trainerApi.acceptInvite(MEMBER_A, { code: CODE, inviteId: "inv-1" })).rejects.toBeInstanceOf(SessionChangedError)
        await expect(trainerApi.listOwnRoutines(MEMBER_A)).rejects.toBeInstanceOf(SessionChangedError)
        expect(axiosMock.post).not.toHaveBeenCalled()
        expect(routineMock.getMyFinals).not.toHaveBeenCalled()
    })

    it("drops a result or an error that arrives after the account changed", async () => {
        axiosMock.get.mockImplementationOnce(async () => {
            login(MEMBER_B)
            return []
        })
        await expect(trainerApi.listLinks(MEMBER_A)).rejects.toBeInstanceOf(SessionChangedError)

        login(MEMBER_A)
        axiosMock.get.mockImplementationOnce(async () => {
            store.delete("auth-storage")
            throw httpError(401)
        })
        await expect(trainerApi.listLinks(MEMBER_A)).rejects.toBeInstanceOf(SessionChangedError)
    })
})

describe("API contract", () => {
    it("uses the fixed endpoints and bodies", async () => {
        axiosMock.get.mockResolvedValueOnce({ role: "MEMBER", applicationStatus: "NONE" })
        await expect(trainerApi.getMe(MEMBER_A)).resolves.toEqual({ role: "MEMBER", applicationStatus: "NONE" })
        expect(axiosMock.get).toHaveBeenLastCalledWith("/api/trainer/me")

        axiosMock.post.mockResolvedValueOnce({ inviteId: "inv-1", code: CODE, expiresAt: EXPIRES_AT })
        await trainerApi.createInvite(MEMBER_A, "final-1")
        expect(axiosMock.post).toHaveBeenLastCalledWith("/api/trainer/invites", { routineFinalId: "final-1" })

        axiosMock.post.mockResolvedValueOnce(previewResponse())
        await trainerApi.previewInvite(MEMBER_A, CODE)
        expect(axiosMock.post).toHaveBeenLastCalledWith("/api/trainer/invites/preview", { code: CODE })

        axiosMock.post.mockResolvedValueOnce(acceptedResponse())
        await trainerApi.acceptInvite(MEMBER_A, { code: CODE, inviteId: "inv-1" })
        expect(axiosMock.post).toHaveBeenLastCalledWith("/api/trainer/invites/accept", { code: CODE, inviteId: "inv-1", confirmed: true })
    })

    it("encodes ids in revoke paths and accepts an empty 204 body", async () => {
        axiosMock.delete.mockResolvedValue("")
        await expect(trainerApi.revokeInvite(MEMBER_A, "a/../b")).resolves.toBeUndefined()
        expect(axiosMock.delete).toHaveBeenLastCalledWith("/api/trainer/invites/a%2F..%2Fb")
        await trainerApi.revokeLink(MEMBER_A, "link-1")
        expect(axiosMock.delete).toHaveBeenLastCalledWith("/api/trainer/links/link-1")
    })

    it("leaves no trace of the code in storage, URLs or logs, also when a call fails", async () => {
        const logs = [vi.spyOn(console, "error"), vi.spyOn(console, "warn"), vi.spyOn(console, "log")]
        const before = [...store.entries()]
        axiosMock.post.mockResolvedValueOnce({ inviteId: "inv-1", code: CODE, expiresAt: EXPIRES_AT })
        await trainerApi.createInvite(MEMBER_A, "final-1")
        axiosMock.post.mockRejectedValueOnce(httpError(404))
        await expect(trainerApi.previewInvite(MEMBER_A, CODE)).rejects.toThrow()
        axiosMock.post.mockResolvedValueOnce(acceptedResponse())
        await trainerApi.acceptInvite(MEMBER_A, { code: CODE, inviteId: "inv-1" })

        expect([...store.entries()]).toEqual(before)
        for (const [url] of axiosMock.post.mock.calls) expect(url).not.toContain(CODE)
        for (const log of logs) expect(log).not.toHaveBeenCalled()
    })
})

describe("response guards", () => {
    it("accepts only the three contract roles", () => {
        expect(() => parseMe({ role: "ROLE_MANAGER", applicationStatus: "APPROVED" })).toThrow(ContractError)
        expect(() => parseMe({ role: "trainer", applicationStatus: "APPROVED" })).toThrow(ContractError)
        expect(() => parseMe(null)).toThrow(ContractError)
    })

    it("strips everything from a preview except the shareable fields", () => {
        const preview = parsePreview({
            ...previewResponse([
                {
                    order: 1,
                    exerciseId: "30",
                    exerciseName: "벤치프레스",
                    exerciseRationale: "PRIVATE-NOTE",
                    prescription: [set(1, { targetWeightKg: 987, note: "PRIVATE-NOTE" })],
                },
            ]),
            routineFinalId: "PRIVATE-ID",
            summaryTitle: "PRIVATE-TITLE",
        })
        expect(preview.blocks).toEqual([
            { exerciseName: "벤치프레스", primaryMuscles: [], sets: [{ setType: "working", targetReps: 10, targetRestSec: 90 }] },
        ])
        expect(JSON.stringify(preview)).not.toMatch(/PRIVATE|987/)
    })

    it("rejects 0-based sets and routines that cannot be played", () => {
        const withSets = (prescription: unknown[]) => previewResponse([{ exerciseName: "스쿼트", prescription }])
        expect(() => parsePreview(withSets([set(0), set(1)]))).toThrow("setIndex")
        expect(() => parsePreview(withSets([]))).toThrow("prescription")
        expect(() => parsePreview(previewResponse([]))).toThrow("routineBlocks")
    })

    it("never puts a value into an error message", () => {
        expect(() => parseInvites([{ inviteId: "i", routineFinalId: "r", expiresAt: CODE, status: "ACTIVE" }])).toThrow(
            expect.not.objectContaining({ message: expect.stringContaining(CODE) }),
        )
    })

    it("falls back to a neutral alias", () => {
        const [link] = parseLinks([{ linkId: "l", partnerAlias: "  ", createdAt: EXPIRES_AT }])
        expect(link.partnerAlias).toBe("이름 없는 사용자")
    })

    it("reads a zone-less instant as UTC, not local time", () => {
        expect(utcInstant("2026-12-28T14:00:00", "t")).toBe("2026-12-28T14:00:00.000Z")
        expect(utcInstant("2026-12-28T14:00:00.123456789Z", "t")).toBe("2026-12-28T14:00:00.123Z")
        expect(utcInstant("2026-12-28T23:00:00+09:00", "t")).toBe("2026-12-28T14:00:00.000Z")
        expect(() => utcInstant("soon", "t")).toThrow(ContractError)
    })

    it("completes the accepted copy so the draft editor can save it", () => {
        const { routine } = parseAccepted(acceptedResponse())
        const blocks = routine.finalRoutinePayload.routineBlocks
        expect(blocks[0].prescription[0].targetWeightKg).toBeNull()
        expect(draftInvalidReason(blocks)).toBeNull()
        expect(routine.finalRoutinePayload).toMatchObject({ summaryTitle: "받은 루틴", rationaleSummary: [], warnings: [], generationStatus: "success" })
    })

    it("does not offer an unplayable routine for sharing", () => {
        const { routine } = parseAccepted(acceptedResponse())
        const withBlocks = (routineBlocks: typeof routine.finalRoutinePayload.routineBlocks) => ({
            ...routine,
            finalRoutinePayload: { ...routine.finalRoutinePayload, routineBlocks },
        })
        const [block] = routine.finalRoutinePayload.routineBlocks
        expect(isShareable(routine)).toBe(true)
        expect(isShareable(withBlocks([]))).toBe(false)
        expect(isShareable(withBlocks([block, { ...block, prescription: [] }]))).toBe(false)
    })
})

describe("errors", () => {
    it("does not reveal why a code was refused", () => {
        for (const action of ["preview", "accept"] as const) {
            expect(trainerErrorMessage(action, classifyTrainerError(httpError(404)))).toBe(INVALID_CODE_MESSAGE)
            expect(trainerErrorMessage(action, classifyTrainerError(httpError(400)))).toBe(INVALID_CODE_MESSAGE)
        }
    })

    it.each([
        [401, "unauthorized"],
        [403, "forbidden"],
        [429, "rateLimited"],
        [500, "unavailable"],
    ])("classifies %d as %s", (status, kind) => {
        expect(classifyTrainerError(httpError(status))).toBe(kind)
    })
})

describe("member flow", () => {
    const preview = () => parsePreview(previewResponse())
    const previewing = (): MemberFlow => memberFlowReducer(INITIAL_MEMBER_FLOW, { type: "previewed", code: CODE, preview: preview() })

    it("drops the code after saving, after a refused code and on reset", () => {
        const accepted = parseAccepted(acceptedResponse())
        for (const next of [
            memberFlowReducer(previewing(), { type: "accepted", accepted }),
            memberFlowReducer(previewing(), { type: "acceptFailed", kind: "notFound" }),
            memberFlowReducer(previewing(), { type: "acceptFailed", kind: "malformed" }),
            memberFlowReducer(previewing(), { type: "reset" }),
        ]) {
            expect(JSON.stringify(next)).not.toContain(CODE)
        }
    })

    it("keeps the preview for a retry when the answer was lost", () => {
        const next = memberFlowReducer(previewing(), { type: "acceptFailed", kind: "unavailable" })
        expect(next).toMatchObject({ step: "preview", code: CODE, preview: { inviteId: "inv-1" } })
        expect(next).toHaveProperty("message", trainerErrorMessage("accept", "unavailable"))
    })

    it("does not claim a failure when only the answer was unreadable", () => {
        expect(memberFlowReducer(previewing(), { type: "acceptFailed", kind: "malformed" })).toEqual({ step: "unverified" })
    })
})

describe("starting the member's copy", () => {
    const routine = () => parseAccepted(acceptedResponse()).routine
    const here = { confirmed: false, isCurrent: () => true }
    const manualDraft = {
        routineDraftId: "manual-1",
        generationStatus: "success",
        statusReasonCode: "none",
        isFallback: false,
        totalEstimatedTime: 0,
        summaryTitle: "받은 루틴",
        rationaleSummary: [],
        warnings: [],
        routineBlocks: [],
    }

    function startUnfinishedWorkout() {
        const old = { ...manualDraft, routineDraftId: "old", routineBlocks: routine().finalRoutinePayload.routineBlocks }
        store.set(ACTIVE_ROUTINE_KEY, JSON.stringify(old))
        store.set(ROUTINE_FINAL_ID_KEY, "old-final")
        store.set(PLAYER_PROGRESS_KEY, JSON.stringify({ routineId: "old-final", checkedSets: ["0-0"], actuals: {}, startedAt: 1, rest: null }))
    }

    it("plays the member's own copy", async () => {
        await expect(startOwnedRoutine(MEMBER_A, "play", routine(), here)).resolves.toEqual({ status: "ready", path: PLAYER_PATH })
        expect(store.get(ROUTINE_FINAL_ID_KEY)).toBe("final-new")
        expect(JSON.parse(store.get(ACTIVE_ROUTINE_KEY)!)).toMatchObject({ routineDraftId: "draft-new" })
    })

    it.each(["play", "edit"] as const)("%s asks before replacing an unfinished workout and changes nothing until then", async (kind) => {
        startUnfinishedWorkout()
        const before = [...store.entries()]
        await expect(startOwnedRoutine(MEMBER_A, kind, routine(), here)).resolves.toEqual({ status: "needsConfirm" })
        expect([...store.entries()]).toEqual(before)
        expect(routineMock.createManualDraft).not.toHaveBeenCalled()
    })

    it("replaces it once confirmed", async () => {
        startUnfinishedWorkout()
        await startOwnedRoutine(MEMBER_A, "play", routine(), { ...here, confirmed: true })
        expect(store.get(ROUTINE_FINAL_ID_KEY)).toBe("final-new")
        expect(store.has(PLAYER_PROGRESS_KEY)).toBe(false)
    })

    it("edits in a new draft, not the finalized one, and drops links to the previous routine", async () => {
        store.set(ROUTINE_FINAL_ID_KEY, "stale")
        store.set(PROGRAM_CONTEXT_STORAGE_KEY, "{}")
        routineMock.createManualDraft.mockResolvedValueOnce(manualDraft)
        await expect(startOwnedRoutine(MEMBER_A, "edit", routine(), here)).resolves.toEqual({ status: "ready", path: EDIT_PATH })
        const active = JSON.parse(store.get(ACTIVE_ROUTINE_KEY)!)
        expect(active).toMatchObject({ routineDraftId: "manual-1", totalEstimatedTime: 40 })
        expect(active.routineBlocks).toHaveLength(1)
        expect(store.has(ROUTINE_FINAL_ID_KEY)).toBe(false)
        expect(store.has(PROGRAM_CONTEXT_STORAGE_KEY)).toBe(false)
    })

    it("does not touch a workout started in another tab while the draft was being created", async () => {
        routineMock.createManualDraft.mockImplementationOnce(async () => {
            startUnfinishedWorkout()
            return manualDraft
        })
        await expect(startOwnedRoutine(MEMBER_A, "edit", routine(), here)).resolves.toEqual({ status: "needsConfirm" })
        expect(store.get(ROUTINE_FINAL_ID_KEY)).toBe("old-final")
    })

    it("writes nothing after the member left the screen or the account changed", async () => {
        routineMock.createManualDraft.mockResolvedValueOnce(manualDraft)
        await expect(startOwnedRoutine(MEMBER_A, "edit", routine(), { confirmed: true, isCurrent: () => false })).resolves.toEqual({
            status: "abandoned",
        })
        login(MEMBER_B)
        await expect(startOwnedRoutine(MEMBER_A, "play", routine(), here)).rejects.toBeInstanceOf(SessionChangedError)
        expect(store.has(ACTIVE_ROUTINE_KEY)).toBe(false)
    })
})

describe("formatting", () => {
    it("cleans a pasted code without changing its case", () => {
        expect(normalizeInviteCode("  SeCr Et\n-1\u200B2 ")).toBe("SeCrEt-12")
    })

    it("folds equal sets and lists different ones", () => {
        const a = { setType: "working", targetReps: 10, targetRestSec: 90 }
        expect(describeSets([a, a, a])).toEqual(["3세트 · 10회 · 휴식 90초"])
        expect(describeSets([a, { ...a, targetReps: 8, targetRestSec: 0 }])).toEqual(["1세트 · 본세트 10회 · 휴식 90초", "2세트 · 본세트 8회 · 휴식 없음"])
    })

    it("reports a copy only when it happened", async () => {
        vi.stubGlobal("navigator", {})
        await expect(copyText(CODE)).resolves.toBe(false)
        const writeText = vi.fn().mockResolvedValue(undefined)
        vi.stubGlobal("navigator", { clipboard: { writeText } })
        await expect(copyText(CODE)).resolves.toBe(true)
        expect(writeText).toHaveBeenCalledWith(CODE)
    })
})
