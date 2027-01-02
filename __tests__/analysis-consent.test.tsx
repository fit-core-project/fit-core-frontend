/** The analysis consent on its own, on the real React DOM. */
import type { ReactNode } from "react"
import { beforeAll, beforeEach, describe, expect, it, vi } from "vitest"
import { OWNER, button, check, dialog, has, input, installDom, mount, names, press, screen } from "./sandbox-pt-dom"
import { answer, completeDom, makeHttp, refusal, rest, sent, shows, type Answers } from "./staff-dom"

const state = vi.hoisted(() => ({ http: null as unknown, persona: false, auth: { token: null as string | null, isLoading: false, loginId: 1, logout: () => {} } }))

vi.mock("@/lib/axios/AxiosController", () => ({
    default: Object.fromEntries((["get", "post", "put", "delete"] as const).map((method) => [method, (...args: unknown[]) => (state.http as Record<string, (...a: unknown[]) => unknown>)[method](...args)])),
}))
vi.mock("@/lib/persona/page", async (original) => ({ ...(await original<object>()), isPersonaPage: () => state.persona }))
vi.mock("@/store/authStore", () => ({ useAuthStore: (select: (auth: typeof state.auth) => unknown) => select(state.auth) }))
vi.mock("@/utils/demoMode", () => ({ isDemoMode: () => false }))
vi.mock("next/navigation", () => ({ usePathname: () => "/my" }))
vi.mock("next/link", () => ({ default: ({ href, children }: { href: string; children: ReactNode }) => <a href={href}>{children}</a> }))

installDom()
completeDom()

const http = makeHttp()
const ROOT = "/api/v1/research/consents"
const notice = { title: "서버 제목", purpose: "서버 목적", items: "서버 항목", recipient: "서버 받는 곳", retention: "서버 기간", refusal: "서버 거부", withdrawal: "서버 철회 안내" }
const consent = (purpose: string, extra: object = {}) => ({ purpose, granted: false, available: true, reconsentRequired: false, version: "2026-12-29.1", grantedAt: null, countedFrom: null, notice, ...extra })
const GRANTED = { granted: true, grantedAt: "2026-12-29T03:00:00Z", countedFrom: "2027-01-04" }
const overview = (training: object = {}, others: object = {}) => ({ consents: [consent("TRAINING", training), consent("NUTRITION", others), consent("RECOMMENDATION", others)], history: [] })

const BOX = "위 내용을 읽었고 운동 기록 분석에 동의해요"
const AGREE = "운동 기록 분석 동의하기"
const WITHDRAW = "운동 기록 분석 동의 철회하기"

let AnalysisConsent: () => ReactNode

beforeAll(async () => {
    // Off on purpose: withdrawing must not depend on the trainer features.
    vi.stubEnv("NEXT_PUBLIC_TRAINER_ENABLED", "")
    AnalysisConsent = (await import("@/components/analysis-consent/AnalysisConsent")).default
})
beforeEach(() => {
    state.http = http
    state.persona = false
    state.auth.token = OWNER.token
})

const open = async (answers: Answers, text: string) => {
    answer(http, answers)
    await mount(<AnalysisConsent />)
    await shows(text)
}

describe("agreeing", () => {
    it("starts unchecked, shows the server's notice and sends nothing by itself", async () => {
        await open({ [`GET ${ROOT}`]: overview() }, "서버 목적")
        for (const text of Object.values(notice)) expect(screen()).toContain(text)
        expect(input(BOX).getAttribute("checked")).toBeNull()
        await press(AGREE)
        expect(screen()).toContain("내용을 읽고 체크해야 동의할 수 있어요.")
        expect(sent(http)).toEqual([`GET ${ROOT}`])
    })

    it("agrees to one field with the version that was read", async () => {
        await open({ [`GET ${ROOT}`]: overview(), [`PUT ${ROOT}/TRAINING`]: overview(GRANTED) }, "서버 목적")
        await check(BOX)
        await press(AGREE)
        await shows("운동 기록 분석에 동의했어요")
        expect(http.put.mock.calls).toEqual([[`${ROOT}/TRAINING`, { version: "2026-12-29.1", confirmed: true }]])
        expect(screen()).toContain("2027년 1월 4일부터 새로 남긴 기록만 집계에 들어가요.")
        // The others are still their own choice.
        expect(names()).toContain("식단 기록 분석 동의하기")
        expect(has(AGREE)).toBe(false)
    })

    it("shows the new notice unchecked when the old one was out of date", async () => {
        let version = "2026-12-29.1"
        await open(
            {
                [`GET ${ROOT}`]: () => overview({ version, notice: { ...notice, purpose: `목적 ${version}` } }),
                [`PUT ${ROOT}/TRAINING`]: () => {
                    version = "2027-01-01.1"
                    return refusal(409, "HTTP_409")
                },
            },
            "목적 2026-12-29.1",
        )
        await check(BOX)
        await press(AGREE)
        await shows("목적 2027-01-01.1")
        expect(screen()).toContain("안내 내용이 바뀌었어요")
        await press(AGREE)
        expect(http.put).toHaveBeenCalledTimes(1)
    })

    it("offers nothing to an account that cannot take part", async () => {
        await open({ [`GET ${ROOT}`]: overview({ available: false }, { available: false }) }, "선택할 동의가 없어요")
        expect(names()).toEqual([])
    })
})

describe("withdrawing", () => {
    it("asks once, then withdraws, also without a notice or for an account that can no longer agree", async () => {
        const before = overview({ ...GRANTED, available: false, notice: null }, { available: false })
        await open({ [`GET ${ROOT}`]: before, [`DELETE ${ROOT}/TRAINING`]: overview({ available: false }, { available: false }) }, "동의함")
        await press(WITHDRAW)
        expect(dialog()).toContain("그전 기록은 쓰지 않아요")
        expect(http.delete).not.toHaveBeenCalled()
        await press("철회하기")
        await shows("운동 기록 분석 동의를 철회했어요")
        expect(http.delete.mock.calls).toEqual([[`${ROOT}/TRAINING`]])
    })

    // What data.md describes after a suspension or role change: no longer granted, but still stored until it is withdrawn.
    it.each([false, true])("stays possible after the account changed (reconsentRequired %s)", async (reconsentRequired) => {
        const stored = { granted: false, available: false, reconsentRequired, grantedAt: GRANTED.grantedAt, countedFrom: GRANTED.countedFrom }
        await open({ [`GET ${ROOT}`]: overview(stored, { available: false }), [`DELETE ${ROOT}/TRAINING`]: overview({ available: false }, { available: false }) }, "효력 없음")
        expect(names()).toEqual([WITHDRAW])
        await press(WITHDRAW)
        await press("철회하기")
        await shows("운동 기록 분석 동의를 철회했어요")
        expect(http.delete.mock.calls).toEqual([[`${ROOT}/TRAINING`]])
    })

    it("stands next to the new notice when that ended the earlier consent, and only its own button waits", async () => {
        let finish: (value: unknown) => void = () => {}
        const stored = { reconsentRequired: true, grantedAt: GRANTED.grantedAt, countedFrom: GRANTED.countedFrom, version: "2027-01-01.1" }
        await open({ [`GET ${ROOT}`]: overview(stored), [`DELETE ${ROOT}/TRAINING`]: () => new Promise((resolve) => (finish = resolve)) }, "예전 동의는 효력이 없어요")
        expect(input(BOX).getAttribute("checked")).toBeNull()
        expect([has(AGREE), has(WITHDRAW)]).toEqual([true, true])
        await press(WITHDRAW)
        await press("철회하기")
        expect([button(AGREE), button(WITHDRAW)].map((el) => el.getAttribute("aria-busy"))).toEqual([null, "true"])
        finish(overview())
        await shows("운동 기록 분석 동의를 철회했어요")
        expect(has(WITHDRAW)).toBe(false)
    })

    it("loads the real state again when the answer was lost", async () => {
        await open({ [`GET ${ROOT}`]: overview(GRANTED), [`DELETE ${ROOT}/TRAINING`]: refusal(502) }, "동의함")
        await press(WITHDRAW)
        await press("철회하기")
        await shows("처리됐는지 확인하지 못했어요")
        await shows("동의함")
        expect(sent(http).filter((item) => item === `GET ${ROOT}`)).toHaveLength(2)
    })
})

describe("isolation", () => {
    it("asks for the login on whatever page it stands", async () => {
        state.auth.token = null
        await open({}, "로그인이 필요해요")
        expect(sent(http)).toEqual([])
    })

    it("sends nothing from the page of a test role", async () => {
        state.persona = true
        await open({}, "이전 화면에서는 바꿀 수 없어요")
        await rest()
        expect(sent(http)).toEqual([])
    })

    it("says so when the server does not offer it yet", async () => {
        await open({}, "아직 받지 않는 동의예요")
    })
})
