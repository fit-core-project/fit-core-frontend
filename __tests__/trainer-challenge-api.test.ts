import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import AxiosController from "@/lib/axios/AxiosController"
import { isDemoMode } from "@/utils/demoMode"
import challengeApi from "@/app/challenge/challengeApi"
import {
    DELTA_NOTICE_VERSION,
    EMPTY_PROFILE,
    JOIN_NOTICE_VERSION,
    challengeErrorMessage,
    formatDay,
    formatDelta,
    isTrainerEnabled,
    profileFrom,
    validateProfile,
    type ChallengeProfile,
} from "@/app/challenge/challengeModel"

vi.mock("@/lib/axios/AxiosController", () => ({
    default: { get: vi.fn(), post: vi.fn(), put: vi.fn(), delete: vi.fn() },
}))
vi.mock("@/utils/demoMode", () => ({ isDemoMode: vi.fn(() => false) }))

const http = AxiosController as unknown as Record<"get" | "post" | "put" | "delete", ReturnType<typeof vi.fn>>
const profile: ChallengeProfile = { ...EMPTY_PROFILE, alias: "산책왕", visibility: "GROUP" }

beforeEach(() => {
    vi.clearAllMocks()
    vi.mocked(isDemoMode).mockReturnValue(false)
})

describe("challengeApi", () => {
    it("reads groups from the link contract and the board by linkId", async () => {
        http.get.mockResolvedValue([])
        const { signal } = new AbortController()

        await challengeApi.groups(signal)
        await challengeApi.board("link 1/../x", signal)

        expect(http.get).toHaveBeenNthCalledWith(1, "/api/trainer/links", { signal })
        expect(http.get).toHaveBeenNthCalledWith(2, "/api/trainer/challenges/link%201%2F..%2Fx", { signal })
    })

    it("joins with explicit consent to the notice version this build shows", async () => {
        await challengeApi.join("l1", profile)

        expect(http.post).toHaveBeenCalledWith("/api/trainer/challenges/l1/participation", {
            alias: "산책왕",
            color: "BLUE",
            avatar: "DUMBBELL",
            intro: null,
            weeklyGoal: 3,
            visibility: "GROUP",
            noticeVersion: JOIN_NOTICE_VERSION,
            confirmed: true,
        })
    })

    it("keeps score sharing on its own consent endpoint", async () => {
        await challengeApi.update("l1", profile)
        expect(http.put).toHaveBeenLastCalledWith("/api/trainer/challenges/l1/participation", profile)

        await challengeApi.shareDelta("l1")
        expect(http.put).toHaveBeenLastCalledWith("/api/trainer/challenges/l1/delta-consent", {
            noticeVersion: DELTA_NOTICE_VERSION,
            confirmed: true,
        })
        expect(DELTA_NOTICE_VERSION).not.toBe(JOIN_NOTICE_VERSION)
    })

    it("revokes through DELETE and reports by entry id only", async () => {
        await challengeApi.stopDelta("l1")
        await challengeApi.leave("l1")
        await challengeApi.report("l1", "entry-1")

        expect(http.delete.mock.calls).toEqual([
            ["/api/trainer/challenges/l1/delta-consent"],
            ["/api/trainer/challenges/l1/participation"],
        ])
        expect(http.post).toHaveBeenCalledWith("/api/trainer/challenges/l1/reports", { entryId: "entry-1" })
    })

    it("never calls the server in demo mode", async () => {
        vi.mocked(isDemoMode).mockReturnValue(true)

        await expect(challengeApi.groups()).rejects.toThrow()
        await expect(challengeApi.board("l1")).rejects.toThrow()
        await expect(challengeApi.join("l1", profile)).rejects.toThrow()
        await expect(challengeApi.shareDelta("l1")).rejects.toThrow()

        for (const call of Object.values(http)) expect(call).not.toHaveBeenCalled()
    })
})

describe("challenge rules", () => {
    afterEach(() => vi.unstubAllEnvs())

    it("is on only for the exact flag value", () => {
        for (const value of ["", "false", "TRUE", "1", "true "]) {
            vi.stubEnv("NEXT_PUBLIC_TRAINER_ENABLED", value)
            expect(isTrainerEnabled()).toBe(false)
        }
        vi.stubEnv("NEXT_PUBLIC_TRAINER_ENABLED", "true")
        expect(isTrainerEnabled()).toBe(true)
    })

    it("starts private and without a pre-filled alias", () => {
        expect(EMPTY_PROFILE.visibility).toBe("PRIVATE")
        expect(EMPTY_PROFILE.alias).toBe("")
    })

    it("requires a safe alias and an explicit confirmation", () => {
        expect(validateProfile(profile, true)).toEqual({})
        expect(validateProfile(profile, false).confirmed).toBeDefined()
        for (const alias of ["", "가", "열세글자를넘는아주긴별칭입니다", "a@b.co", "01012345678", "왕!", "헬\u200B스"]) {
            expect(validateProfile({ ...profile, alias }, true).alias).toBeDefined()
        }
    })

    it("rejects contacts and long text in the intro", () => {
        for (const intro of ["010-1234-5678", "０１０１２３４５６７８", "www.a.com", "가".repeat(41)]) {
            expect(validateProfile({ ...profile, intro }, true).intro).toBeDefined()
        }
        expect(validateProfile({ ...profile, intro: "천천히 갑니다 ㅋㅋ" }, true)).toEqual({})
    })

    it("edits start from next week's goal, not the fixed one", () => {
        const me = {
            alias: "산책왕",
            color: "BLUE" as const,
            avatar: "LEAF" as const,
            intro: null,
            visibility: "GROUP" as const,
            weeklyGoal: 3,
            nextWeeklyGoal: 5,
            completedDays: 1,
            achievementPercent: 33,
            profileHidden: false,
        }
        expect(profileFrom(me).weeklyGoal).toBe(5)
    })

    it("formats dates without a time zone shift and changes without judgement", () => {
        expect(formatDay("2026-12-28")).toBe("12/28")
        expect([formatDelta(3), formatDelta(-2), formatDelta(0)]).toEqual(["+3점", "−2점", "변화 없음"])
    })

    it("explains known failures and never echoes server text", () => {
        const fail = (status: number, code?: string) =>
            challengeErrorMessage({ response: { status, data: { code, message: "raw server text" } } })

        expect(fail(409, "CHALLENGE_ALIAS_TAKEN")).toContain("이미 쓰는 별칭")
        expect(fail(404, "CHALLENGE_NOT_FOUND")).toContain("연결이 끊겼거나")
        expect(fail(403)).toContain("회원 계정")
        expect(fail(429)).toContain("잠시 후")
        expect(fail(500, "constructor")).toContain("다시 시도")
        expect(challengeErrorMessage(new Error("network"))).toContain("다시 시도")
        expect(fail(500)).not.toContain("raw server text")
    })
})
