import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import AxiosController from "@/lib/axios/AxiosController"
import privacyApi, { type ConsentPurpose, type ConsentState } from "@/app/privacy/trainer/privacyApi"
import {
    NOTICE_ROWS,
    cardKey,
    consentErrorMessage,
    formatKst,
    grantStatus,
    isTrainerEnabled,
    statusLabel,
} from "@/app/privacy/trainer/privacyView"

vi.mock("@/lib/axios/AxiosController", () => ({
    default: { get: vi.fn(), post: vi.fn(), put: vi.fn(), patch: vi.fn(), delete: vi.fn() },
}))

const axios = AxiosController as unknown as Record<"get" | "put" | "delete", ReturnType<typeof vi.fn>>

const state = (purpose: ConsentPurpose, patch: Partial<ConsentState> = {}): ConsentState => ({
    purpose,
    granted: false,
    available: true,
    reconsentRequired: false,
    version: "v1",
    grantedAt: null,
    withdrawnAt: null,
    notice: {
        title: "t",
        purpose: "p",
        items: "i",
        recipient: "r",
        retention: "k",
        refusal: "f",
        withdrawal: "w",
    },
    ...patch,
})

describe("trainer privacy flag", () => {
    afterEach(() => vi.unstubAllEnvs())

    it("is on only for exactly \"true\"", () => {
        for (const value of ["", "false", "TRUE", "1"]) {
            vi.stubEnv("NEXT_PUBLIC_TRAINER_ENABLED", value)
            expect(isTrainerEnabled()).toBe(false)
        }
        vi.stubEnv("NEXT_PUBLIC_TRAINER_ENABLED", "true")
        expect(isTrainerEnabled()).toBe(true)
    })
})

describe("trainer privacy API", () => {
    beforeEach(() => vi.clearAllMocks())

    it("grants one purpose at a time with the notice version the member saw", () => {
        privacyApi.grant("SENSITIVE", "v1")
        expect(axios.put).toHaveBeenCalledTimes(1)
        expect(axios.put).toHaveBeenCalledWith("/api/trainer/privacy/consents/SENSITIVE", {
            version: "v1",
            confirmed: true,
        })
    })

    it("withdraws without sending anything else", () => {
        privacyApi.withdraw("QUALITY")
        expect(axios.delete).toHaveBeenCalledWith("/api/trainer/privacy/consents/QUALITY")
    })
})

describe("consent choices", () => {
    it("keeps the purposes independent except that sensitive sharing needs the service", () => {
        const all = [state("SERVICE"), state("SENSITIVE"), state("QUALITY")]
        expect(all.map((item) => grantStatus(item, all))).toEqual(["open", "blocked", "open"])

        const withService = [state("SERVICE", { granted: true }), state("SENSITIVE"), state("QUALITY")]
        expect(withService.map((item) => grantStatus(item, withService))).toEqual(["granted", "open", "open"])
    })

    it("does not offer a purpose the server is not collecting", () => {
        const quality = state("QUALITY", { available: false })
        expect(grantStatus(quality, [quality])).toBe("closed")
    })

    it("asks again instead of showing an outdated consent as given", () => {
        const outdated = state("SERVICE", { reconsentRequired: true, grantedAt: "2026-12-28T00:00:00Z" })
        expect(statusLabel(outdated)).toBe("다시 동의 필요")
        expect(grantStatus(outdated, [outdated])).toBe("open")
        expect(statusLabel({ ...outdated, available: false })).toBe("효력 없음")
    })

    it("starts with a new, unticked card when the notice, the choices or the consent change", () => {
        const sensitive = state("SENSITIVE")
        const key = cardKey(sensitive, [state("SERVICE", { granted: true }), sensitive])
        expect(cardKey(sensitive, [state("SERVICE"), sensitive])).not.toBe(key)

        const service = state("SERVICE")
        expect(cardKey({ ...service, version: "v2" }, [service])).not.toBe(cardKey(service, [service]))
        expect(cardKey({ ...service, reconsentRequired: true }, [service])).not.toBe(cardKey(service, [service]))
    })

    it("shows every part of the notice except the title, which is the heading", () => {
        const { title, ...rest } = state("SERVICE").notice
        expect(title).toBeTruthy()
        expect(NOTICE_ROWS.map(([key]) => key).sort()).toEqual(Object.keys(rest).sort())
    })

    it("explains a changed notice, a wrong role and the daily limit", () => {
        const messages = [403, 409, 429, 500].map((status) => consentErrorMessage({ response: { status } }))
        expect(new Set(messages).size).toBe(4)
        expect(consentErrorMessage(new Error("network"))).toBe(messages[3])
    })

    it("shows times in Korea", () => {
        expect(formatKst("2026-12-28T15:30:00Z")).toContain("29")
    })
})
