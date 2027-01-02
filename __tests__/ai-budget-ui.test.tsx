import type { ReactElement, ReactNode } from "react"
import { renderToStaticMarkup } from "react-dom/server"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { AdminBudgetView } from "@/app/admin/ai-budget/AdminBudgetOverview"
import { AdminEntryView, AiBudgetAdminEntry } from "@/app/admin/ai-budget/AiBudgetAdminEntry"
import AdminAiBudgetPage from "@/app/admin/ai-budget/page"
import { AiBudgetCard, MemberBudgetView } from "@/app/ai-budget/AiBudgetCard"
import { AiBudgetStatus, useAiBudget } from "@/app/ai-budget/AiBudgetStatus"
import { loadMemberBudget } from "@/app/ai-budget/budgetApi"
import { parseAdminBudget, parseMemberBudget, type BudgetFeature } from "@/app/ai-budget/contract"
import { OutageView } from "@/app/ai-budget/AiOutageNotice"
import { forRole } from "@/app/ai-budget/memberBudget"
import AiBudgetPage from "@/app/ai-budget/page"
import { resolveView, type BudgetView } from "@/app/ai-budget/useBudget"
import type { AiReadiness } from "@/lib/axios/aiReadiness"
import AxiosController from "@/lib/axios/AxiosController"
import { adminAnswer, masterAnswer, memberAnswer, NOW, pool, prepaidAnswer, reservedAnswer } from "./ai-budget-fixtures"

const auth = vi.hoisted(() => ({ token: null as string | null, isLoading: false }))

vi.mock("@/store/authStore", () => ({ useAuthStore: (selector: (state: typeof auth) => unknown) => selector(auth) }))
vi.mock("@/utils/demoMode", () => ({ isDemoMode: () => false }))
vi.mock("@/lib/axios/AxiosController", () => ({ default: { get: vi.fn() } }))
vi.mock("next/navigation", () => ({
    usePathname: () => "/admin/ai-budget",
    notFound: () => {
        throw new Error("NOT_FOUND")
    },
}))
vi.mock("next/link", () => ({
    default: function MockLink({ href, children }: { href: string; children: ReactNode }) {
        return <a href={href}>{children}</a>
    },
}))

const html = (element: ReactElement) => renderToStaticMarkup(element)
const noop = () => {}
const ready = <T,>(budget: T): BudgetView<T> => ({ status: "ready", budget, checkedAt: NOW })
const encode = (value: unknown) => Buffer.from(JSON.stringify(value)).toString("base64url")
const token = (claims: object) => `${encode({ alg: "none" })}.${encode(claims)}.sig`
/** The budget as `loadMemberBudget` hands it to the screens. */
const trainers = (answer: unknown) => forRole(parseMemberBudget(answer), "TRAINER")
const owners = (answer: unknown) => forRole(parseMemberBudget(answer), "ADMIN")
const members = (answer: unknown) => forRole(parseMemberBudget(answer), "MEMBER")

beforeEach(() => {
    auth.token = null
    auth.isLoading = false
    vi.stubEnv("NEXT_PUBLIC_TRAINER_ENABLED", "true")
})
afterEach(() => {
    vi.unstubAllEnvs()
    vi.clearAllMocks()
})

/** Effects do not run in a server render, so these cover what is on screen before and without an answer. */
describe("access", () => {
    it.each(["", "1", "TRUE"])("has no pages and no card with the flag set to %j", (flag) => {
        vi.stubEnv("NEXT_PUBLIC_TRAINER_ENABLED", flag)
        expect(() => AiBudgetPage()).toThrow("NOT_FOUND")
        expect(() => AdminAiBudgetPage()).toThrow("NOT_FOUND")
        expect(html(<AiBudgetCard />)).toBe("")
        expect(html(<AiBudgetAdminEntry />)).toBe("")
    })

    it("sends a signed-out visitor to login and back", () => {
        expect(html(<AiBudgetPage />)).toContain('href="/login?next=%2Fai-budget"')
        expect(html(<AdminAiBudgetPage />)).toContain('href="/login?next=%2Fadmin%2Fai-budget"')
        expect(AxiosController.get).not.toHaveBeenCalled()
    })

    it("shows no numbers while auth is loading", () => {
        auth.isLoading = true
        auth.token = token({ sub: "a@example.invalid", auth: "ROLE_ADMIN" })
        const page = html(<AdminAiBudgetPage />)
        expect(page).toContain("AI 이용 상태를 확인하고 있어요")
        expect(page).not.toMatch(/\$|role="meter"/)
    })
})

describe("paid screens", () => {
    function Screen({ features }: { features: BudgetFeature[] }) {
        const budget = useAiBudget()
        return (
            <>
                <AiBudgetStatus budget={budget} features={features} />
                <button disabled={!budget.canUse(...features)}>보내기</button>
            </>
        )
    }
    const status = (view: BudgetView<ReturnType<typeof parseMemberBudget>>, features: BudgetFeature[] = ["DIET"]) =>
        html(<AiBudgetStatus budget={{ view, reload: noop }} features={features} />)

    it("lock AI and point to manual recording while the flag is off", () => {
        vi.stubEnv("NEXT_PUBLIC_TRAINER_ENABLED", "")
        const markup = html(<Screen features={["DIET"]} />)
        expect(markup).toContain("disabled")
        expect(markup).toContain('href="/nutrition"')
    })

    it.each<BudgetFeature>(["ROUTINE", "DIET", "WORKOUT", "SUPPLEMENT"])("stay locked for a leftover demo session: %s", (feature) => {
        auth.token = token({ sub: "demo@example.invalid", demo: true })
        const markup = html(<Screen features={[feature]} />)
        expect(markup).toContain("실제 계정으로 로그인해 주세요")
        expect(markup).toContain('<button disabled="">')
        expect(markup).not.toMatch(/테스트 모드|데모|예시/)
    })

    it("show a trainer what is left, and name what ran out", () => {
        const budget = trainers(memberAnswer())
        expect(status(ready(budget))).toContain("식단 분석 9회")
        const both = status(ready(budget), ["DIET", "WORKOUT"])
        expect(both).toContain("오늘은 더 쓸 수 없어요: 운동 추출·음성 입력")
        expect(both).toContain("음성 대신 글로 입력할 수 있어요")
        expect(both).toContain("식단 분석 9회")
    })

    it("tell a member the same without a number", () => {
        const both = status(ready(members(memberAnswer())), ["DIET", "WORKOUT"])
        for (const text of ["사용 가능: 식단 분석", "오늘은 더 쓸 수 없어요: 운동 추출·음성 입력", "다시 쓸 수 있어요"]) expect(both).toContain(text)
        expect(both).not.toMatch(/\d+회|무제한|횟수/)
    })

    it("explain a lock without showing the server's reason to a member", () => {
        const paused = status(ready(parseMemberBudget(memberAnswer({ blockReason: "BUDGET_STOP" }))))
        expect(paused).toContain("지금은 AI를 쓸 수 없어요")
        expect(paused).toContain('href="/nutrition"')
        expect(paused).not.toMatch(/BUDGET_STOP|9회/)
    })

    it("send a member to a trainer only when the server says that one is needed", () => {
        const required = status(ready(members(memberAnswer({ approved: false, blockReason: "AI_TRAINER_REQUIRED" }))))
        expect(required).toContain("트레이너와 연결하면 AI를 쓸 수 있어요")
        expect(required).toContain('href="/trainer/members"')
        const unconnected = status(ready(members(memberAnswer({ approved: false }))))
        expect(unconnected).toContain("사용 가능: 식단 분석")
        const refused = status(ready(parseMemberBudget(memberAnswer({ approved: false, blockReason: "AI_APPROVAL_REQUIRED" }))))
        expect(refused).toContain("지금은 AI를 쓸 수 없어요")
        for (const markup of [unconnected, refused]) expect(markup).not.toMatch(/승인|트레이너|회원|\/trainer/)
    })

    it.each([0, 5])("tell the unlimited owner so instead of a count, with remaining %i", (remaining) => {
        const limits = masterAnswer().limits.map((item) => ({ ...item, remaining }))
        const markup = status(ready(owners(masterAnswer({ limits }))), ["DIET", "WORKOUT"])
        expect(markup).toContain("하루 횟수 무제한: 식단 분석, 운동 추출·음성 입력. 서비스 전체 한도와 예산은 적용돼요.")
        expect(markup).not.toMatch(/\d+회|쓸 수 없어요|자정/)
    })

    it("show the unlimited owner the global limit, without speaking of counts left", () => {
        const markup = status(ready(owners(masterAnswer({ blockReason: "AI_RATE_LIMIT" }))))
        expect(markup).toContain("오늘의 AI 한도에 도달했어요")
        expect(markup).toContain("서비스 전체 이용 한도에 도달하면")
        expect(markup).not.toMatch(/무제한|\d+회/)
    })

    it("offer a retry after a failure", () => {
        const failed = status({ status: "failed", error: "unavailable" })
        expect(failed).toContain('role="alert"')
        expect(failed).toContain("다시 확인")
        expect(failed).toContain('href="/nutrition"')
    })
})

describe("readiness notice", () => {
    const notice = (readiness: AiReadiness, feature: BudgetFeature = "DIET") =>
        html(<OutageView readiness={readiness} feature={feature} onRecheck={noop} />)
    const REFUSED_IS_FREE = "준비되지 않아 거절된 요청은 횟수에서 차감되지 않아요"

    it("says in one line that the feature is ready, and that the server checks again", () => {
        const markup = notice("ready")
        for (const text of ["지금 쓸 수 있어요: 식단 분석", "서버가 먼저 다시 확인", REFUSED_IS_FREE]) expect(markup).toContain(text)
        expect(markup).not.toMatch(/<button|<a /)
    })

    it("names the feature that is not ready, what a refusal costs and how to go on", () => {
        const markup = notice("notReady")
        for (const text of ["지금은 쓸 수 없어요: 식단 분석", REFUSED_IS_FREE, "AI 상태 다시 확인", 'href="/nutrition"']) expect(markup).toContain(text)
        // No request was made yet, so none can have been free.
        expect(markup).not.toContain("이번 요청")
    })

    it("claims neither an outage nor anything about the count when the check settled nothing", () => {
        const markup = notice("unknown")
        for (const text of ["쓸 수 있는지 확인하지 못했어요: 식단 분석", "AI 상태 다시 확인", 'href="/nutrition"']) expect(markup).toContain(text)
        expect(markup).not.toMatch(/횟수|차감|지금은 쓸 수 없어요|지금 쓸 수 있어요/)
    })

    it("says nothing for a server that has no such check", () => {
        expect(notice("legacy")).toBe("")
    })

    it.each<AiReadiness>(["ready", "notReady", "unknown"])("never promises a fallback, a charge or a reason: %s", (readiness) => {
        for (const feature of ["ROUTINE", "DIET", "SUPPLEMENT"] as const) {
            expect(notice(readiness, feature)).not.toMatch(/기본 결과|포함될 수|자동으로|\$|USD|결제|승인|트레이너|회원/)
        }
    })
})

describe("own allowance", () => {
    const view = (patch: object = {}) => html(<MemberBudgetView view={ready(trainers(memberAnswer(patch)))} />)
    const memberView = (answer: object) => html(<MemberBudgetView view={ready(members(answer))} />)
    const COUNT = /\d+회|무제한|횟수/

    it.each([
        ["MEMBER", "NONE", false],
        ["TRAINER", "APPROVED", true],
        ["ADMIN", "NONE", true],
    ])("opens at /ai-budget for a real %s account", async (role, applicationStatus, hasCounts) => {
        const accountId = "a@example.invalid"
        const stored = JSON.stringify({ state: { token: token({ sub: accountId, auth: "ROLE_USER" }) } })
        vi.stubGlobal("window", { localStorage: { getItem: () => stored } })
        vi.mocked(AxiosController.get).mockImplementation(async (url: string) =>
            url === "/api/trainer/me" ? { role, applicationStatus } : memberAnswer({ approved: false }),
        )
        try {
            const budget = await loadMemberBudget(accountId, new AbortController().signal)
            const markup = html(<MemberBudgetView view={resolveView(true, "ready", { error: null, budget, checkedAt: NOW })} />)
            expect([markup.includes("3회 남음"), COUNT.test(markup)]).toEqual([hasCounts, hasCounts])
            expect(markup).not.toMatch(/이 계정으로는 볼 수 없어요|승인|트레이너/)
        } finally {
            vi.unstubAllGlobals()
            vi.mocked(AxiosController.get).mockReset()
        }
    })

    it("does not present the page as part of the trainer connection", () => {
        const page = html(<AiBudgetPage />)
        expect(page).toContain('href="/my"')
        expect(page).not.toMatch(/트레이너|승인|href="\/trainer/)
    })

    it("shows a member a state for each feature and no number at all, whatever the server sent", () => {
        const states = (markup: string) => [...markup.matchAll(/<li[^>]*><span[^>]*>([^<]*)<\/span><span[^>]*>([^<]*)<\/span>/g)].map(([, name, state]) => [name, state])
        const open = [["AI 루틴 만들기", "사용 가능"], ["식단 분석", "사용 가능"], ["운동 추출·음성 입력", "사용 가능"], ["영양제 상담", "사용 가능"]]
        const withheld = { limits: [], unlimited: false, quotaScope: "ACCOUNT" }
        const older = memberView(memberAnswer())
        expect(states(older)).toEqual(open.map(([name, state]) => [name, name === "운동 추출·음성 입력" ? "오늘 마감" : state]))
        const current = memberView(memberAnswer(withheld))
        expect(states(current)).toEqual(open)
        const locked = ["AI_CREDIT_EXHAUSTED", "AI_TRAINER_REQUIRED", "AI_RATE_LIMIT", "BUDGET_STOP"].map((blockReason) => memberView(memberAnswer({ ...withheld, blockReason })))
        expect(locked.map((markup) => new Set(states(markup).map(([, state]) => state)))).toEqual([["잠시 제한"], ["연결 필요"], ["오늘 마감"], ["잠시 제한"]].map((state) => new Set(state)))
        // Not even for an account that the server calls unlimited, like a test member.
        for (const markup of [older, current, ...locked, memberView(masterAnswer())]) expect(markup).not.toMatch(COUNT)
    })

    it("shows daily requests, never money", () => {
        const markup = view()
        for (const text of ["3회 남음", "하루 5회 중 2회 사용", "오늘은 다 썼어요", "12월 29일 기준", "한국 시간 자정"]) expect(markup).toContain(text)
        expect(markup).not.toMatch(/\$|USD|결제/)
    })

    it("shows the unlimited owner what was used, never a limit or a rest", () => {
        const owner = (patch: object = {}) => html(<MemberBudgetView view={ready(owners(masterAnswer(patch)))} />)
        const markup = owner()
        expect(markup.split("무제한").length - 1).toBe(4)
        for (const text of ["오늘 6회 사용", "아직 쓸 수 없어요", "이 계정에는 하루 횟수 제한이 없지만", "서비스 전체 이용 한도", "선불 공용 예산"]) {
            expect(markup).toContain(text)
        }
        expect(markup).not.toMatch(/회 중|회 남음|다 썼어요|횟수가 남아/)
        const limited = owner({ blockReason: "AI_RATE_LIMIT" })
        expect(limited).toContain("오늘의 AI 한도에 도달했어요")
        expect(limited).toContain("잠김")
        expect(limited).not.toContain("무제한")
    })

    it("says when the server gave the counts, and that the budget left is not known here", () => {
        const markup = view()
        expect(markup).toMatch(/12월 29일[^<]*에 서버에서 확인한 횟수예요/)
        expect(markup).toContain("남은 예산이 얼마인지는 이 화면에서 알 수 없어요")
    })

    it.each([
        [{ blockReason: "AI_RATE_LIMIT" }, "오늘의 AI 한도에 도달했어요"],
        [{ enabled: false }, "지금은 AI를 쓸 수 없어요"],
    ])("locks the counts for %j and keeps manual recording", (patch, title) => {
        const markup = view(patch)
        expect(markup).toContain(title)
        expect(markup).not.toContain("회 남음")
        expect(markup).toContain('href="/workout"')
        expect(markup).toContain('href="/nutrition"')
    })

    it("keeps manual recording when the check fails, and shows no counts without an answer", () => {
        expect(html(<MemberBudgetView view={{ status: "failed", error: "notFound" }} />)).toContain('href="/workout"')
        const other = html(<MemberBudgetView view={{ status: "wrongRole" }} />)
        expect(other).toContain("이 계정으로는 볼 수 없어요")
        expect(other).not.toContain("회 남음")
    })
})

describe("owner overview", () => {
    const view = (patch: object = {}) => html(<AdminBudgetView budget={parseAdminBudget(adminAnswer(patch))} checkedAt={NOW} />)

    it("separates the app's estimate from the free credit left at OpenAI", () => {
        const markup = view()
        for (const text of ["앱이 계산한 추정액(USD)", "실제로 청구한 금액이 아니에요", "현재 남은 무료 크레딧", "이 화면에서 알 수 없음"]) {
            expect(markup).toContain(text)
        }
        for (const text of ["$20.01", "$50.49", "39.6%", "2027년 1월 27일"]) expect(markup).toContain(text)
    })

    it("has nothing to pay with or to change", () => {
        expect(view()).not.toMatch(/<(form|input|select|button|a) /)
    })

    it.each([{ cycleId: null }, { expiresAt: null }, { expiresAt: "2026-12-01T00:00:00Z" }])("shows nothing as spendable for %j", (patch) => {
        const markup = view(patch)
        expect(markup).toContain("AI 호출이 막혀 있어요")
        expect(markup).toContain("쓸 수 없음")
        expect(markup).not.toMatch(/\$50\.49|\$40\.49|role="meter"|정상/)
    })

    it("alerts at 95% and stops offering the rest", () => {
        const markup = view({ usedPercent: 95, state: "STOP", blockReason: "BUDGET_STOP" })
        expect(markup).toContain('role="alert"')
        expect(markup).toContain("전체 예산이 95% 차단 단계예요")
        expect(markup).toContain("BUDGET_STOP")
        expect(markup).not.toContain("$50.49")
    })

    it("closes only the pool that is full", () => {
        const markup = view({ pools: [pool("MEMBER"), pool("TRAINER", { committedUsd: "9.6", remainingUsd: "0.4" })] })
        expect(markup).toContain("트레이너 예산이 95% 차단 단계예요")
        expect(markup).toContain("$40.49")
        expect(markup).not.toContain("$0.40")
    })
})

describe("owner overview of a prepaid budget", () => {
    const view = (patch: object = {}) => html(<AdminBudgetView budget={parseAdminBudget(prepaidAnswer(patch))} checkedAt={NOW} />)
    const times = (markup: string, text: string) => markup.split(text).length - 1

    it("shows only the shared totals", () => {
        const markup = view()
        for (const text of ["선불 공용 예산", "$6.30", "$0.50"]) expect(markup).toContain(text)
        for (const text of ["$44.08", "$35.08", 'role="meter"']) expect(times(markup, text)).toBe(1)
        expect(markup).not.toMatch(/역할별|\$4\.21|\$1\.62/)
        expect(markup).not.toMatch(/\$88\.16|\$70\.16|<dt[^>]*>(한도|남은 한도)</)
    })

    it("calls the amounts an estimate and does not know the real balance", () => {
        const markup = view()
        for (const text of ["앱이 계산한 추정액(USD)", "실제 선불 잔액", "이 화면에서 알 수 없음"]) expect(markup).toContain(text)
    })

    it.each<[string, object]>([
        ["open", {}],
        ["without a cycle", { cycleId: null }],
        ["expired", { expiresAt: "2026-12-01T00:00:00Z" }],
        ["off without pools", { enabled: false, state: "OFF", pools: [] }],
    ])("never calls it free credit: %s", (_, patch) => {
        expect(view(patch)).not.toMatch(/무료|지급/)
    })

    it("uses the server state without imposing a 95% freeze", () => {
        const markup = view({ usedPercent: 96, state: "OK" })
        expect(markup).toContain("선불 공용 예산 · 정상")
        expect(markup).not.toMatch(/95% 차단|85% 제한/)
    })

    it("hides the remainder when the server reports STOP", () => {
        const markup = view({ usedPercent: 95, state: "STOP" })
        expect(markup).toContain("선불 공용 예산 · 차단")
        expect(markup).toContain("쓸 수 없음")
        expect(markup).not.toContain("$35.08")
    })

    describe("with money reserved for external QA runs", () => {
        const reserved = (patch: object = {}) =>
            html(<AdminBudgetView budget={parseAdminBudget(reservedAnswer(patch))} checkedAt={NOW} />)
        const facts = (markup: string) =>
            [...markup.matchAll(/<dt[^>]*>([^<]*)<\/dt><dd[^>]*>([^<]*)<\/dd>/g)].map(([, term, value]) => [term, value])

        it("shows it as a part of the outside total, and the remainder as sent", () => {
            expect(facts(reserved()).slice(0, 7)).toEqual([
                ["끝난 요청", "$0.00"],
                ["예약 중(결과 확인 전 최대 비용)", "$1.00"],
                ["앱 밖 합계(외부 QA 예약 포함)", "$5.00"],
                ["그중 외부 QA 예약액", "$5.00"],
                ["QA용으로 미리 뺀 금액", "$0.00"],
                ["예비(사용 금지)", "$0.00"],
                ["앞으로 쓸 수 있는 추정액", "$38.08"],
            ])
        })

        it("keeps other outside spending in the total only", () => {
            const rows = facts(reserved({ externalUsd: "7.25", remainingUsd: "35.83", usedPercent: 18.72 }))
            expect(rows).toContainEqual(["앱 밖 합계(외부 QA 예약 포함)", "$7.25"])
            expect(rows).toContainEqual(["그중 외부 QA 예약액", "$5.00"])
            expect(rows).toContainEqual(["앞으로 쓸 수 있는 추정액", "$35.83"])
        })

        it("never calls it spent or charged, in the rows, the percentage or the notice", () => {
            const markup = reserved()
            expect(markup).toContain("실제로 쓰거나 청구된 금액을 뜻하지 않아요")
            expect(markup).toContain("사용·예약 비율(외부 QA 예약 포함) <span")
            expect(markup).toContain('aria-label="선불 공용 사용·예약 비율"')
            expect(markup).toContain("13.7%")
            expect(markup).not.toMatch(/앱 밖에서 쓴 금액|사용률|집계한 사용 금액/)
            const entry = html(<AdminEntryView view={ready(parseAdminBudget(reservedAnswer({ state: "WARN" })))} />)
            expect(entry).toContain("집계한 사용·예약 금액")
        })

        it("still shows it when the server reports STOP", () => {
            const rows = facts(reserved({ state: "STOP" }))
            expect(rows).toContainEqual(["그중 외부 QA 예약액", "$5.00"])
            expect(rows).toContainEqual(["앞으로 쓸 수 있는 추정액", "쓸 수 없음"])
        })

        it("keeps the earlier wording when the server does not send it, or outside the prepaid mode", () => {
            const markup = view()
            expect(facts(markup)).toContainEqual(["앱 밖에서 쓴 금액", "$0.00"])
            for (const text of ["사용률(예약 포함) <span", 'aria-label="선불 공용 사용률"', "앱에서 집계한 사용 금액과"]) {
                expect(markup).toContain(text)
            }
            expect(markup).not.toMatch(/외부 QA|앱 밖 합계|사용·예약/)
            expect(view({ externalTestReservationUsd: null })).toBe(markup)
            expect(view({ mode: undefined, externalTestReservationUsd: "5.00" })).toBe(view({ mode: undefined }))
        })
    })
})

describe("dashboard entry", () => {
    const entry = (patch: object) => html(<AdminEntryView view={ready(parseAdminBudget(adminAnswer(patch)))} />)

    it("warns from 70% and links to the overview", () => {
        expect(entry({ usedPercent: 69 })).not.toContain('role="alert"')
        const warning = entry({ usedPercent: 70 })
        expect(warning).toContain('role="alert"')
        expect(warning).toContain("70% 경고")
        expect(warning).toContain('href="/admin/ai-budget"')
    })

    it("says so when the state is unknown, and is hidden from anyone but the owner", () => {
        expect(html(<AdminEntryView view={{ status: "failed", error: "unavailable" }} />)).toContain("확인하지 못했어요")
        expect(html(<AdminEntryView view={{ status: "wrongRole" }} />)).toBe("")
        expect(html(<AdminEntryView view={{ status: "session", gate: "switched" }} />)).toBe("")
    })
})
