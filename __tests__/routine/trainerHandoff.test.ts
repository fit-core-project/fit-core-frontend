import { afterEach, describe, expect, it, vi } from "vitest"
import { demoRoutineFinals } from "../fixtures/demoRoutine"
import { draftInvalidReason } from "@/app/routine/draft/draftEditing"
import { finalRoutineToDraft } from "@/utils/routinePlay"
import { buildSetsPayload, formatWeight, isBodyweightSet } from "@/utils/workoutSets"
import trainerApi from "@/app/trainer/api"
import AxiosController from "@/lib/axios/AxiosController"
import { SessionChangedError } from "@/app/trainer/session"

vi.mock("@/lib/axios/AxiosController", () => ({ default: { post: vi.fn(), get: vi.fn() } }))

function session(sub: string) {
    const token = "test." + Buffer.from(JSON.stringify({ sub, auth: "ROLE_USER" })).toString("base64url") + ".test"
    vi.stubGlobal("window", { localStorage: { getItem: () => JSON.stringify({ state: { token } }) } })
}

afterEach(() => {
    vi.unstubAllGlobals()
    vi.resetAllMocks()
})

describe("invitation handoff to the existing editor and player", () => {
    it("uses the current account, redacts previews, and starts the accepted copy without an invented weight", async () => {
        const trainer = "trainer@example.invalid"
        const member = "member@example.invalid"
        const saved = structuredClone(demoRoutineFinals[0])
        const routine = { ...saved, routineFinalId: "member-final", routineDraftId: "member-draft", userId: "member" }
        const blocks = routine.finalRoutinePayload.routineBlocks
        blocks[0].equipmentType = "BARBELL"
        const code = "SYNTHETIC"
        const inviteId = "invite"
        const expiresAt = "2030-01-01T00:00:00Z"
        const post = vi.mocked(AxiosController.post)
        session(trainer)
        vi.mocked(AxiosController.get).mockResolvedValueOnce({ role: "TRAINER", applicationStatus: "APPROVED" })
        expect((await trainerApi.getMe(trainer)).role).toBe("TRAINER")
        post.mockResolvedValueOnce({ inviteId, code, expiresAt })
        await trainerApi.createInvite(trainer, saved.routineFinalId)
        expect(post).toHaveBeenCalledWith("/api/trainer/invites", { routineFinalId: saved.routineFinalId })

        session(member)
        post.mockResolvedValueOnce({ inviteId, expiresAt, trainerAlias: "코치", routineBlocks: blocks, notes: "private" })
        const preview = await trainerApi.previewInvite(member, code)
        expect(JSON.stringify(preview)).not.toMatch(/targetWeightKg|exerciseRationale|private|SYNTHETIC/)
        expect(post).toHaveBeenCalledTimes(2)
        for (const block of blocks) for (const set of block.prescription) Reflect.deleteProperty(set, "targetWeightKg")
        post.mockResolvedValueOnce({ linkId: "link", routine })
        const accepted = await trainerApi.acceptInvite(member, { inviteId: preview.inviteId, code })
        expect(post).toHaveBeenCalledWith("/api/trainer/invites/accept", { inviteId, code, confirmed: true })
        expect(accepted.routine.routineFinalId).not.toBe(saved.routineFinalId)
        const draft = finalRoutineToDraft(accepted.routine)
        expect(draft.routineDraftId).toBe("member-draft")
        expect(draftInvalidReason(draft.routineBlocks)).toBeNull()
        const first = draft.routineBlocks[0]
        expect(formatWeight(first.prescription[0].targetWeightKg, "kg", isBodyweightSet(first, 0))).toBe("중량 미지정")
        const sets = buildSetsPayload(draft.routineBlocks, new Set(["0-0"]), { "0-0": { weightKg: 25, reps: 8 } }, null)
        expect(sets).toMatchObject([{ setIndex: 1, weightKg: 25, reps: 8 }])
    })

    it("refuses to copy a preview after the request account changed", async () => {
        session("member2@example.invalid")
        await expect(trainerApi.acceptInvite("member1@example.invalid", { code: "SYNTHETIC", inviteId: "i" })).rejects.toBeInstanceOf(SessionChangedError)
        expect(AxiosController.post).not.toHaveBeenCalled()
    })
})
