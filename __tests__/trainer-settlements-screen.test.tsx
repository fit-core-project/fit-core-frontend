import type { ReactNode } from "react"
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest"
import SettlementsPage, { metadata } from "@/app/trainer/settlements/page"
import SettlementsClient from "@/app/trainer/settlements/SettlementsClient"
import { buttons, countOf, held, installDom, inTurn, local, mount, press, resetServer, sent, server, session, settle, status, text, timeout, TOKEN, unmount } from "./flow-harness"
import {
    APP_A,
    APP_B,
    emit,
    every,
    fails,
    focused,
    goTo,
    hrefs,
    LABEL_1,
    LABEL_2,
    lesson,
    lessonsOf,
    LINK_A,
    LINK_B,
    linkA,
    linkB,
    LIST,
    MEMBER_NAMES,
    name,
    one,
    OTHER_TOKEN,
    page,
    past,
    resetPage,
    row,
    serveSettlements,
    showsNothing,
    startAt,
    tab,
    TRAINER_NAMES,
    writes,
} from "./settlement-fixtures"

/* Reading: the real page, components, store and axios instance. Only the network is replaced. */

const auth = vi.hoisted(() => ({ token: null as string | null, isLoading: false, logout: vi.fn() }))
vi.mock("next/navigation", () => ({
    useRouter: () => ({ push: () => {}, replace: () => {}, back: () => {} }),
    notFound: () => {
        throw new Error("NOT_FOUND")
    },
}))
vi.mock("next/link", () => ({ default: ({ href, children }: { href: string; children: ReactNode }) => <a href={href}>{children}</a> }))
vi.mock("sonner", () => ({ toast: Object.assign(vi.fn(), { error: vi.fn() }) }))
vi.mock("@/store/authStore", () => ({
    useAuthStore: Object.assign((selector: (state: typeof auth) => unknown) => selector(auth), { getState: () => auth }),
}))

const FLAGS = ["NEXT_PUBLIC_TRAINER_ENABLED", "NEXT_PUBLIC_TRAINER_PT_ENABLED", "NEXT_PUBLIC_TRAINER_PT_SESSIONS_ENABLED"]
const settlementRequests = () => sent.filter(({ url }) => url?.includes("pt-settlement"))
let kept: string

beforeAll(installDom)
afterAll(() => vi.unstubAllGlobals())
beforeEach(() => {
    resetServer()
    FLAGS.forEach((flag) => vi.stubEnv(flag, "true"))
    Object.assign(auth, { token: TOKEN, isLoading: false })
    resetPage()
    serveSettlements("TRAINER")
    kept = JSON.stringify([...local])
})
afterEach(async () => {
    await unmount()
    // Nothing of a settlement is stored, reading never writes, and no request names a person or sets the sandbox header.
    expect([JSON.stringify([...local]), session.size]).toEqual([kept, 0])
    expect(writes()).toEqual([])
    for (const { url, headers } of sent) expect([url, headers.has("X-FitCore-Sandbox")]).toEqual([expect.not.stringMatching(/하늘|example\.invalid/), false])
    vi.restoreAllMocks()
    vi.unstubAllEnvs()
})

const open = () => mount(<SettlementsClient />)

describe("the page", () => {
    it.each(FLAGS)("does not exist without %s", (flag) => {
        vi.stubEnv(flag, "false")
        expect(() => SettlementsPage()).toThrow("NOT_FOUND")
    })

    it("exists with all three, for no search engine", async () => {
        await mount(SettlementsPage())
        expect(text()).toContain("PT 정산")
        expect(metadata.robots).toEqual({ index: false, follow: false })
    })
})

describe("who gets in", () => {
    it("asks somebody signed out to sign in, and nothing else", async () => {
        auth.token = null
        await open()
        expect(text()).toContain("로그인이 필요해요")
        // The way back, then the sign-in that returns here. No menu: nobody knows the role yet.
        expect(hrefs()).toEqual(["/trainer", expect.stringContaining("settlements")])
        expect(sent).toEqual([])
    })

    it("refuses what is left of the old demo", async () => {
        local.set("fitcore_demo_mode", "true")
        kept = JSON.stringify([...local])
        await open()
        expect(text()).toContain("다시 로그인해 주세요")
        expect(sent).toEqual([])
    })

    it.each([
        ["signs in as somebody else", OTHER_TOKEN, "로그인한 계정이 바뀌었어요"],
        ["signs out", null, "로그아웃됐어요"],
    ])("closes when another tab %s, and asks for nothing more", async (_, token, message) => {
        await open()
        expect(text()).toContain("하늘")
        const before = sent.length
        local.set("auth-storage", JSON.stringify({ state: { token } }))
        kept = JSON.stringify([...local])
        await emit("storage", { key: "auth-storage" })
        expect(text()).toContain(message)
        expect(showsNothing()).toBe(true)
        expect(sent).toHaveLength(before)
    })

    it("asks for no settlement as an administrator", async () => {
        serveSettlements("ADMIN")
        startAt(`#link=${LINK_A}`)
        await open()
        expect(text()).toContain("관리자 계정이에요")
        expect(settlementRequests()).toEqual([])
    })

    it("asks for no settlement before the role is known", async () => {
        server["get /api/trainer/me"] = inTurn(timeout(), { role: "MEMBER", applicationStatus: "NONE" })
        await open()
        expect(text()).toContain("이용 권한을 확인하지 못했어요")
        expect(settlementRequests()).toEqual([])
        await press("다시 확인")
        expect(text()).toContain("하늘")
    })

    it.each([
        [{}, "권한이 바뀌었을 수 있어요"],
        [{ code: "MFA_REQUIRED" }, "추가 인증이 필요해요"],
        [{ code: "REAUTH_REQUIRED" }, "다시 로그인해야"],
    ])("drops everything on a 403 with %j and asks for the role again only when told to", async (data, message) => {
        await open()
        server[one(LINK_A)] = fails(status(403, data))
        await goTo(LINK_A)
        expect(text()).toContain(message)
        expect(showsNothing()).toBe(true)
        expect(countOf("get /api/trainer/me")).toBe(1)
        serveSettlements("MEMBER")
        await press("다시 확인")
        expect(countOf("get /api/trainer/me")).toBe(2)
        expect(text()).toContain("트레이너가 결과를 기록할 수업")
    })
})

describe("the list", () => {
    it("tells two links with the same name apart by their dates, with the year, and their numbers", async () => {
        await open()
        expect(row(LINK_A)).toMatch(/하늘.*비활성.*결과 미입력 2건.*연결 시작2026년 6월 1일 오전 9:00.*비활성 전환2026년 12월 29일 오전 9:30.*연결번호a1b2c3.*남은 횟수7회/)
        expect(row(LINK_B)).toMatch(/하늘.*종료.*연결 시작2025년 1월 2일 오전 10:00.*종료·비활성 전환2025년 5월 20일 오후 8:00.*연결번호d4e5f6.*남은 횟수1회/)
        expect(row(LINK_B)).not.toContain("결과 미입력")
        expect(text()).not.toContain(LINK_A)
    })

    it("says that a start is unknown, and names the day of the application as just that", async () => {
        server[LIST] = () => page(linkA({ linkedAt: undefined }))
        await open()
        expect(row(LINK_A)).toContain("연결 시작확인 안 됨 (2026년 5월 30일 신청)")
    })

    it("works without names", async () => {
        server[TRAINER_NAMES] = fails(status(500))
        await open()
        expect(row(LINK_A)).toMatch(/^회원비활성/)
        expect(text()).toContain("이름을 불러오지 못했어요")
        server[TRAINER_NAMES] = () => [name(APP_A, "하늘"), name(APP_B, null, { status: "ENDED" })]
        await press("PT 정산 새로고침")
        expect(row(LINK_A)).toMatch(/^하늘/)
        // The server hides the name of an ended member from the trainer.
        expect(row(LINK_B)).toMatch(/^회원종료/)
        expect(text()).toContain("끝난 연결은 이름이 보이지 않을 수 있어요")
    })

    it("keeps 'never registered' apart from none left", async () => {
        server[LIST] = () => page(linkA({ registered: null, remaining: null }), linkB({ remaining: 0 }))
        await open()
        expect([row(LINK_A).endsWith("남은 횟수미등록"), row(LINK_B).endsWith("남은 횟수0회")]).toEqual([true, true])
    })

    it("loads further pages once and repeats no row", async () => {
        const urls = () => sent.map(({ url }) => url).filter((url) => url?.includes("pt-settlements"))
        server[LIST] = inTurn({ items: [linkA()], hasNext: true }, page(linkA(), linkB()))
        await open()
        await press("이전 연결 더 보기", 2)
        expect(urls()).toEqual(["/api/trainer/links/pt-settlements?page=0&size=20", "/api/trainer/links/pt-settlements?page=1&size=20"])
        expect(hrefs().filter((href) => href?.startsWith("#link="))).toEqual([`#link=${LINK_A}`, `#link=${LINK_B}`])
        expect(buttons("이전 연결 더 보기")).toEqual([])
    })

    it("explains an empty list", async () => {
        server[LIST] = () => page()
        await open()
        expect(text()).toContain("정산할 연결이 없어요")
    })

    it("does not call a missing feature an empty list", async () => {
        server[LIST] = fails(status(404))
        await open()
        expect(text()).toContain("지금은 PT 정산을 이용할 수 없어요")
        expect(text()).not.toContain("정산할 연결이 없어요")
        serveSettlements("TRAINER")
        await press("다시 확인")
        expect(row(LINK_A)).toContain("하늘")
    })

    it("shows no old figures after a failed refresh", async () => {
        await open()
        server[LIST] = inTurn(timeout(), page(linkB()))
        await press("PT 정산 새로고침")
        expect(text()).toContain("연결을 불러오지 못했어요")
        expect(showsNothing()).toBe(true)
        await press("다시 불러오기")
        expect(row(LINK_B)).toContain("하늘")
    })

    it("trusts no malformed answer", async () => {
        server[LIST] = () => page(linkA({ remaining: "7" }))
        await open()
        expect(text()).toContain("응답을 확인하지 못했어요")
        expect(showsNothing()).toBe(true)
    })
})

describe("one link", () => {
    it("shows the figures and past lessons, and goes back to its row", async () => {
        server[lessonsOf(LINK_A)] = () => past("NO_SHOW", null)
        await open()
        await goTo(LINK_A)
        expect(focused().textContent).toBe("하늘")
        expect(text()).toMatch(/남음7회등록10회완료3회차감3회/)
        expect(text()).toContain(`지난 수업${LABEL_1}불참${LABEL_2}결과 없음`)
        await goTo(null)
        expect(focused().getAttribute("href")).toBe(`#link=${LINK_A}`)
        expect(text()).not.toContain("남음7회")
    })

    it("opens from its address without taking focus", async () => {
        startAt(`#link=${LINK_B}`)
        await open()
        expect(text()).toContain("남음1회")
        expect(text()).toContain("지난 수업이 없어요")
        expect(focused().nodeName).toBe("BODY")
    })

    it("asks for nothing on behalf of an address that is no link", async () => {
        startAt("#link=../../admin")
        await open()
        expect(settlementRequests()).toHaveLength(1)
        expect(text()).toContain("연결을 골라 주세요")
    })

    it("never shows the late answer of the link that was open before", async () => {
        const late = held()
        const lateLessons = held()
        server[one(LINK_A)] = late.answer
        server[lessonsOf(LINK_A)] = lateLessons.answer
        await open()
        await goTo(LINK_A)
        await goTo(LINK_B)
        late.resolve(linkA({ remaining: 5 }))
        lateLessons.resolve(past("COMPLETED"))
        await settle()
        expect(text()).toContain("남음1회")
        expect(text()).toContain("지난 수업이 없어요")
        expect(text()).not.toContain("남음5회")
    })

    it("refuses an answer about another link", async () => {
        server[one(LINK_A)] = () => linkB()
        await open()
        await goTo(LINK_A)
        expect(text()).toContain("연결 내역을 불러오지 못했어요")
        expect(text()).not.toContain("남음")
    })

    it.each([
        [404, "이 연결의 정산은 볼 수 없어요", false],
        [409, "이 연결은 지금 정산 대상이 아니에요", true],
    ])("drops one link on a %i, reads the list again and keeps the others", async (code, message, hasCalendar) => {
        await open()
        server[one(LINK_A)] = fails(status(code))
        server[LIST] = () => page(linkB())
        await goTo(LINK_A)
        expect(text()).toContain(message)
        expect(text()).not.toMatch(/남음|a1b2c3/)
        // Always once in the trainer menu, and once more where this link can be settled.
        expect(hrefs().filter((href) => href === "/pt-calendar")).toHaveLength(hasCalendar ? 2 : 1)
        expect(countOf(LIST)).toBe(2)
        expect(row(LINK_B)).toContain("하늘")
    })

    it("does not take a busy server for a link that changed", async () => {
        server[one(LINK_A)] = inTurn(status(409, { code: "TRAINER_PT_BUSY" }), linkA())
        await open()
        await goTo(LINK_A)
        expect(text()).toContain("지금 다른 요청을 처리하고 있어요")
        await press("다시 불러오기")
        expect(text()).toContain("남음7회")
    })

    it("loads older lessons once, and again after a failure", async () => {
        const older = lesson({ id: "0b8f2f60-9d8e-4c33-8f0e-5a1c7e2d0c03", date: "2025-12-29" })
        server[lessonsOf(LINK_A)] = inTurn(
            { items: [{ lesson: lesson(), outcome: "COMPLETED" }], hasNext: true },
            timeout(),
            page({ lesson: lesson(), outcome: "COMPLETED" }, { lesson: older, outcome: "NO_SHOW" }),
        )
        await open()
        await goTo(LINK_A)
        await press("이전 수업 더 보기", 2)
        expect(text()).toContain("지난 수업을 불러오지 못했어요")
        expect(text()).toContain(`${LABEL_1}완료`)
        await press("다시 불러오기")
        expect(sent.map(({ url }) => url).filter((url) => url?.includes("/lessons?")).map((url) => url!.split("?")[1])).toEqual(["page=0&size=20", "page=1&size=20", "page=1&size=20"])
        expect(text()).toContain(`지난 수업${LABEL_1}완료2025년 12월 29일 (월) 10:00~11:00불참`)
        expect(buttons("이전 수업 더 보기")).toEqual([])
    })

    it("says that more lessons wait than are listed", async () => {
        server[one(LINK_A)] = () => linkA({ unprocessedCount: 23 })
        await open()
        await goTo(LINK_A)
        expect(text()).toContain("결과를 기록할 수업 23건")
        expect(text()).toContain("전체 23건 중 최근 2건")
    })

    it("offers no result for a past lesson that the server does not list as waiting", async () => {
        server[one(LINK_A)] = () => linkA({ unprocessed: [], unprocessedCount: 0 })
        await open()
        await goTo(LINK_A)
        expect(text()).toContain(`${LABEL_1}결과 없음`)
        expect(buttons(`${LABEL_1} 완료로 기록`)).toEqual([])
    })
})

describe("a member", () => {
    beforeEach(() => serveSettlements("MEMBER"))

    it("sees the same figures and lessons, and no way to record", async () => {
        await open()
        await goTo(LINK_A)
        expect(text()).toContain("남음7회")
        expect(text()).toContain("트레이너가 결과를 기록할 수업 2건")
        expect(text()).toContain(`${LABEL_1}결과 없음`)
        expect(every("BUTTON").map((node) => node.textContent)).toEqual(["새로고침"])
        expect(every("DIALOG")).toEqual([])
    })

    it("reads the names from its own applications and calls a nameless trainer one", async () => {
        server[MEMBER_NAMES] = () => [name(APP_A, null)]
        await open()
        expect([countOf(MEMBER_NAMES), countOf(TRAINER_NAMES)]).toEqual([1, 0])
        expect(row(LINK_A)).toMatch(/^트레이너비활성/)
    })
})

describe("a tab in the background", () => {
    it("keeps no figures or names, and reads them again on the way back", async () => {
        startAt(`#link=${LINK_A}`)
        await open()
        await tab("hidden")
        expect(showsNothing()).toBe(true)
        expect(text()).not.toContain("남음")
        const before = sent.length
        await emit("focus")
        expect(sent.length).toBe(before)
        server[one(LINK_A)] = () => linkA({ version: 5, remaining: 6 })
        await tab("visible")
        expect(text()).toContain("남음6회")
        expect(row(LINK_A)).toContain("남은 횟수6회")
    })

    it("drops everything when the browser keeps the page for the back button", async () => {
        await open()
        server[LIST] = held().answer
        await emit("pagehide", { persisted: true })
        expect(showsNothing()).toBe(true)
    })
})
