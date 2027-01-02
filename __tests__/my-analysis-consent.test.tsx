/** /my/analysis-consent on the real React DOM, with the trainer features off: nobody who agreed may be locked out of withdrawing. */
import type { ReactNode } from "react"
import { beforeAll, beforeEach, describe, expect, it, vi } from "vitest"
import { isProtectedPath } from "@/lib/axios/authRedirect"
import { OWNER, all, check, has, installDom, mount, names, press, screen, signIn } from "./sandbox-pt-dom"
import { answer, completeDom, makeHttp, rest, sent, shows, type Answers } from "./staff-dom"

const state = vi.hoisted(() => ({
    http: null as unknown,
    persona: false,
    demo: false,
    auth: { token: null as string | null, isLoading: false, loginId: 1, logout: () => {} },
}))

vi.mock("@/lib/axios/AxiosController", () => ({
    default: Object.fromEntries((["get", "post", "put", "delete"] as const).map((method) => [method, (...args: unknown[]) => (state.http as Record<string, (...a: unknown[]) => unknown>)[method](...args)])),
}))
vi.mock("@/lib/persona/page", async (original) => ({
    ...(await original<object>()),
    isPersonaPage: () => state.persona,
    activePersona: () => (state.persona ? { token: state.auth.token } : null),
}))
vi.mock("@/store/authStore", () => ({ useAuthStore: (select: (auth: typeof state.auth) => unknown) => select(state.auth) }))
vi.mock("@/utils/demoMode", () => ({ isDemoMode: () => state.demo }))
vi.mock("next/navigation", () => ({ usePathname: () => "/my/analysis-consent", notFound: () => { throw new Error("NOT_FOUND") } }))
vi.mock("next/link", () => ({ default: ({ href, children }: { href: string; children: ReactNode }) => <a href={href}>{children}</a> }))

installDom()
completeDom()

const http = makeHttp()
const ROOT = "/api/v1/research/consents"
const notice = { title: "서버 제목", purpose: "서버 목적", items: "서버 항목", recipient: "서버 받는 곳", retention: "서버 기간", refusal: "서버 거부", withdrawal: "서버 철회 안내" }
const consent = (purpose: string, extra: object = {}) => ({ purpose, granted: false, available: true, reconsentRequired: false, version: "2026-12-29.1", grantedAt: null, countedFrom: null, notice, ...extra })
const GRANTED = { granted: true, grantedAt: "2026-12-29T03:00:00Z", countedFrom: "2027-01-04" }
const overview = (training: object = {}, history: object[] = []) => ({ consents: [consent("TRAINING", training), consent("NUTRITION"), consent("RECOMMENDATION")], history })
const past = (purpose: string, endedAt: string | null, endReason: string | null) => ({
    purpose, version: "2026-12-29.1", grantedAt: "2026-12-29T03:00:00Z", countedFrom: "2027-01-04", endedAt, endReason,
})

const encode = (value: unknown) => Buffer.from(JSON.stringify(value)).toString("base64url")
const DEMO = `${encode({ alg: "none" })}.${encode({ sub: OWNER.accountId, demo: true })}.sig`

let Page: () => ReactNode

beforeAll(async () => {
    vi.stubEnv("NEXT_PUBLIC_TRAINER_ENABLED", "")
    Page = (await import("@/app/my/analysis-consent/page")).default
})
beforeEach(() => {
    state.http = http
    state.persona = false
    state.demo = false
    Object.assign(state.auth, { token: OWNER.token, isLoading: false })
    signIn()
})

const open = async (answers: Answers, text: string) => {
    answer(http, answers)
    await mount(<Page />)
    await shows(text)
}
const links = () => all("A").map((el) => el.getAttribute("href"))

describe("who gets in", () => {
    it("asks for the login first and comes back here", async () => {
        state.auth.token = null
        await open({ [`GET ${ROOT}`]: overview() }, "로그인이 필요해요")
        expect(links()).toEqual(["/my", "/login?next=%2Fmy%2Fanalysis-consent"])
        expect(sent(http)).toEqual([])
        expect(isProtectedPath("/my/analysis-consent")).toBe(true)
    })

    it.each<[string, () => void, string]>([
        ["the page of a test role", () => void (state.persona = true), "이전 화면에서는 바꿀 수 없어요"],
        ["the demo", () => void (state.demo = true), "다시 로그인해 주세요"],
        [
            "a token of the demo",
            () => {
                state.auth.token = DEMO
                signIn(DEMO)
            },
            "이전 화면에서는 바꿀 수 없어요",
        ],
    ])("sends nothing from %s", async (_name, arrange, text) => {
        arrange()
        await open({ [`GET ${ROOT}`]: overview() }, text)
        await rest()
        expect(sent(http)).toEqual([])
        expect(names()).toEqual([])
    })
})

describe("only the member's own consent", () => {
    it("asks for nothing else: no grant, no report, no account to choose, no way to the research screens", async () => {
        await open({ [`GET ${ROOT}`]: overview() }, "서버 목적")
        await rest()
        expect(sent(http)).toEqual([`GET ${ROOT}`])
        // The login alone says whose consent it is.
        expect(Object.keys(http.get.mock.calls[0][1] as object)).toEqual(["signal"])
        expect(links()).toEqual(["/my"])
        expect(all("H1").map((el) => el.textContent)).toEqual(["분석 동의"])
        expect(names("INPUT")).toEqual(["운동 기록 분석", "식단 기록 분석", "추천 분석"].map((label) => `위 내용을 읽었고 ${label}에 동의해요`))
    })

    it("agrees and withdraws for this login while the trainer features are off", async () => {
        await open({ [`GET ${ROOT}`]: overview(), [`PUT ${ROOT}/TRAINING`]: overview(GRANTED), [`DELETE ${ROOT}/TRAINING`]: overview() }, "서버 목적")
        await check("위 내용을 읽었고 운동 기록 분석에 동의해요")
        await press("운동 기록 분석 동의하기")
        await shows("운동 기록 분석에 동의했어요")
        await press("운동 기록 분석 동의 철회하기")
        await press("철회하기")
        await shows("운동 기록 분석 동의를 철회했어요")
        expect(has("운동 기록 분석 동의하기")).toBe(true)
        expect(http.put.mock.calls).toEqual([[`${ROOT}/TRAINING`, { version: "2026-12-29.1", confirmed: true }]])
        expect(http.delete.mock.calls).toEqual([[`${ROOT}/TRAINING`]])
    })

    it("names the two ways an opt-in can end, and guesses no other", async () => {
        const history = [
            past("TRAINING", null, null),
            past("NUTRITION", "2026-12-30T03:00:00Z", "USER"),
            past("RECOMMENDATION", "2026-12-30T03:00:00Z", "LAPSED"),
            { ...past("TRAINING", "2026-12-28T03:00:00Z", "ACCOUNT"), grantedAt: "2026-12-27T03:00:00Z" },
        ]
        await open({ [`GET ${ROOT}`]: overview(GRANTED, history) }, "동의 기록 보기")
        const rows = all("LI").map((el) => el.textContent)
        expect(rows).toHaveLength(4)
        expect(rows[0]).not.toMatch(/철회|바뀜|끝남/)
        expect(rows[1]).toContain("직접 철회")
        expect(rows[2]).toContain("새 동의로 바뀜")
        expect(rows[3]).toContain("끝남")
        expect(screen()).not.toContain("계정 상태가 바뀌어 끝남")
    })
})

describe("the profile while the trainer features are off", () => {
    it("still leads here, and asks for no grants", async () => {
        const [{ default: StaffLinks }, { default: AnalysisConsentLink }] = await Promise.all([
            import("@/app/my/profile/StaffLinks"),
            import("@/app/my/profile/AnalysisConsentLink"),
        ])
        answer(http, {})
        await mount(
            <>
                <StaffLinks />
                <AnalysisConsentLink />
            </>,
        )
        await rest()
        expect(links()).toEqual(["/my/analysis-consent"])
        expect(sent(http)).toEqual([])
    })
})
