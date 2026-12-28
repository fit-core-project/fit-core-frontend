import { createElement } from "react"
import { renderToStaticMarkup } from "react-dom/server"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import AxiosController from "@/lib/axios/AxiosController"
import ApprovalForm from "@/app/trainer/shares/ApprovalForm"
import ConsentForm from "@/app/trainer/shares/ConsentForm"
import ShareContentView from "@/app/trainer/shares/ShareContentView"
import { trainerSharesEnabled } from "@/app/trainer/shares/enabled"
import { sharesApi, type ShareConsent, type ShareContent, type SharePreview } from "@/app/trainer/shares/sharesApi"
import {
    dayText,
    instantDayText,
    isLiveShare,
    needsConsentReload,
    setText,
    shareErrorText,
} from "@/app/trainer/shares/shareText"

vi.mock("@/lib/axios/AxiosController", () => ({
    default: { get: vi.fn(), post: vi.fn(), put: vi.fn(), delete: vi.fn() },
}))

const http = AxiosController as unknown as Record<"get" | "post" | "put" | "delete", ReturnType<typeof vi.fn>>
const LINK = "11111111-1111-4111-8111-111111111111"
const ITEM = "22222222-2222-4222-8222-222222222222"
const SHARE = "33333333-3333-4333-8333-333333333333"

it("rejects stale, expired or unrelated share details", () => {
    const detail = { shareId: SHARE, expiresAt: "2027-02-01T00:00:00Z" }
    const expiry = Date.parse(detail.expiresAt)
    expect(isLiveShare(detail, SHARE, expiry - 1)).toBe(true)
    expect(isLiveShare(detail, ITEM, expiry - 1)).toBe(false)
    expect(isLiveShare(detail, SHARE, expiry)).toBe(false)
    expect(isLiveShare({ ...detail, expiresAt: "unknown" }, SHARE, expiry - 1)).toBe(false)
})

const diet: ShareContent = {
    date: "2026-12-01",
    minutes: null,
    exercises: null,
    food: { mealType: "lunch", name: "현미밥", amountG: 150, kcal: 210, proteinG: 4.5, carbsG: null, fatG: 1 },
}
const preview: SharePreview = {
    linkId: LINK,
    itemType: "DIET",
    itemId: ITEM,
    previewHash: "a".repeat(64),
    noticeVersion: "trainer-share-v1",
    shareDays: 30,
    content: diet,
}
const consent: ShareConsent = {
    linkId: LINK,
    granted: false,
    grantedAt: null,
    sensitiveAllowed: true,
    noticeVersion: "trainer-share-v1",
    notice: [
        { title: "받는 사람", text: "이 연결의 트레이너 한 명" },
        { title: "철회", text: "언제든지 멈출 수 있어요" },
    ],
}
const httpError = (status: number, code?: string) => ({ response: { status, data: { code, message: "raw server text" } } })

beforeEach(() => vi.clearAllMocks())

describe("feature switch", () => {
    afterEach(() => vi.unstubAllEnvs())

    it.each([undefined, "", "false", "TRUE", "1", " true"])("stays off for %j", (value) => {
        vi.stubEnv("NEXT_PUBLIC_TRAINER_ENABLED", value as string)
        expect(trainerSharesEnabled()).toBe(false)
    })

    it("turns on for exactly true", () => {
        vi.stubEnv("NEXT_PUBLIC_TRAINER_ENABLED", "true")
        expect(trainerSharesEnabled()).toBe(true)
    })
})

describe("sharesApi", () => {
    it("keeps record ids and the preview hash out of every address", async () => {
        await sharesApi.preview(LINK, "DIET", ITEM)
        await sharesApi.share(preview, true)
        for (const [url] of http.post.mock.calls) {
            expect(url).not.toContain(ITEM)
            expect(url).not.toContain(preview.previewHash)
            expect(url).not.toContain("?")
        }
    })

    it("approves with exactly the previewed item, hash, version and an explicit yes", async () => {
        await sharesApi.share(preview, true)
        expect(http.post).toHaveBeenCalledWith("/api/trainer/shares", {
            linkId: LINK,
            itemType: "DIET",
            itemId: ITEM,
            previewHash: preview.previewHash,
            noticeVersion: "trainer-share-v1",
            confirmed: true,
        })
    })

    it("matches the backend routes", async () => {
        await sharesApi.consent(LINK)
        await sharesApi.mine(LINK)
        await sharesApi.received(LINK)
        await sharesApi.receivedOne(LINK, SHARE)
        expect(http.get.mock.calls.map(([url]) => url)).toEqual([
            `/api/trainer/shares/links/${LINK}/consent`,
            `/api/trainer/shares/links/${LINK}`,
            `/api/trainer/shares/received/${LINK}`,
            `/api/trainer/shares/received/${LINK}/${SHARE}`,
        ])
        await sharesApi.grant(LINK, "trainer-share-v1", true)
        expect(http.put).toHaveBeenCalledWith(`/api/trainer/shares/links/${LINK}/consent`, {
            noticeVersion: "trainer-share-v1",
            confirmed: true,
        })
        await sharesApi.withdraw(LINK)
        await sharesApi.revoke(SHARE)
        expect(http.delete.mock.calls.map(([url]) => url)).toEqual([
            `/api/trainer/shares/links/${LINK}/consent`,
            `/api/trainer/shares/${SHARE}`,
        ])
    })
})

describe("consent and approval start unchecked", () => {
    const noop = () => {}

    it("shows the whole notice and cannot be submitted before checking", () => {
        const html = renderToStaticMarkup(createElement(ConsentForm, { alias: "튼튼", consent, busy: false, onAgree: noop }))
        for (const line of consent.notice) {
            expect(html).toContain(line.title)
            expect(html).toContain(line.text)
        }
        expect(html).not.toContain("checked")
        expect(html).toMatch(/<button[^>]*disabled=""/)
    })

    it("blocks the checkbox while the sensitive-data consent is missing", () => {
        const html = renderToStaticMarkup(
            createElement(ConsentForm, {
                alias: "튼튼",
                consent: { ...consent, sensitiveAllowed: false },
                busy: false,
                onAgree: noop,
            }),
        )
        expect(html).toContain("민감정보 처리 동의가 먼저 필요해요")
        expect(html).toMatch(/<input[^>]*disabled=""/)
    })

    it("names the recipient, the content and the period of one item", () => {
        const html = renderToStaticMarkup(
            createElement(ApprovalForm, { alias: "튼튼", preview, busy: false, error: null, onApprove: noop }),
        )
        expect(html).toContain("튼튼")
        expect(html).toContain("현미밥")
        expect(html).toContain("30일")
        expect(html).not.toContain("checked")
        expect(html).toMatch(/<button[^>]*disabled=""/)
    })
})

describe("ShareContentView", () => {
    it("ignores fields outside the agreed shape", () => {
        const html = renderToStaticMarkup(
            createElement(ShareContentView, {
                content: {
                    date: "2026-12-01",
                    minutes: 45,
                    food: null,
                    exercises: [
                        {
                            name: "푸시업",
                            sets: [{ setIndex: 1, setType: "working", reps: 5, weightKg: 70, restSec: 90, setNote: "SECRET" }],
                            exerciseId: "SECRET",
                        },
                    ],
                    sessionNote: "SECRET",
                    userId: "SECRET",
                } as unknown as ShareContent,
            }),
        )
        expect(html).toContain("푸시업")
        expect(html).toContain("70kg · 5회 · 휴식 90초")
        expect(html).not.toContain("SECRET")
    })

    it("says a missing macro is not recorded instead of showing 0", () => {
        const html = renderToStaticMarkup(createElement(ShareContentView, { content: diet }))
        expect(html).toContain("탄수화물 기록 없음")
        expect(html).not.toContain("탄수화물 0g")
    })
})

describe("share texts", () => {
    it("never shows raw server messages", () => {
        for (const error of [httpError(500), httpError(409, "SOMETHING_NEW"), httpError(404), new Error("socket"), null]) {
            expect(shareErrorText(error)).not.toContain("raw server text")
            expect(shareErrorText(error).length).toBeGreaterThan(0)
        }
    })

    it("asks for a new preview when the record changed, without reloading consent", () => {
        const changed = httpError(409, "SHARE_PREVIEW_CHANGED")
        expect(shareErrorText(changed)).toContain("미리보기")
        expect(needsConsentReload(changed)).toBe(false)
        expect(needsConsentReload(httpError(409, "SHARE_NOTICE_CHANGED"))).toBe(true)
        expect(needsConsentReload(httpError(409, "SHARE_CONSENT_REQUIRED"))).toBe(true)
    })

    it("formats days without a timezone shift", () => {
        expect(dayText("2026-12-01")).toBe("12월 1일")
        expect(dayText(null)).toBeNull()
        // 16:00 UTC is already the next day in Korea.
        expect(instantDayText("2026-12-01T16:00:00Z")).toBe("12월 2일")
    })

    it("omits an unknown weight instead of printing 0kg", () => {
        expect(setText({ setIndex: 1, setType: "working", reps: 8, weightKg: null, restSec: null })).toBe("8회")
    })
})
