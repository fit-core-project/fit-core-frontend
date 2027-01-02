/** /research on the real React DOM. */
import type { ReactNode } from "react"
import { beforeAll, beforeEach, describe, expect, it, vi } from "vitest"
import { CSV_HEADER } from "@/app/research/_lib/researchApi"
import { OWNER, all, button, has, installDom, mount, press, screen, type } from "./sandbox-pt-dom"
import { answer, completeDom, makeHttp, refusal, rest, sent, shows, type Answers } from "./staff-dom"

const state = vi.hoisted(() => ({ http: null as unknown, persona: false, auth: { token: null as string | null, isLoading: false, loginId: 1, logout: () => {} } }))

vi.mock("@/lib/axios/AxiosController", () => ({
    default: Object.fromEntries((["get", "post", "put", "delete"] as const).map((method) => [method, (...args: unknown[]) => (state.http as Record<string, (...a: unknown[]) => unknown>)[method](...args)])),
}))
vi.mock("@/lib/persona/page", async (original) => ({ ...(await original<object>()), isPersonaPage: () => state.persona }))
vi.mock("@/store/authStore", () => ({ useAuthStore: (select: (auth: typeof state.auth) => unknown) => select(state.auth) }))
vi.mock("@/utils/demoMode", () => ({ isDemoMode: () => false }))
vi.mock("next/navigation", () => ({ usePathname: () => "/research", notFound: () => { throw new Error("NOT_FOUND") } }))
vi.mock("next/link", () => ({ default: ({ href, children }: { href: string; children: ReactNode }) => <a href={href}>{children}</a> }))

installDom()
completeDom()

const http = makeHttp()
const MODE = "GET /api/v1/auth/mode"
const REPORTS = "GET /api/v1/research/reports"
const DICTIONARY = "GET /api/v1/research/dictionary"
const EXPORT = "GET /api/v1/research/reports/export"
const mode = (grants: string[], verified: boolean, research: boolean) => ({
    mode: "MEMBER", availableModes: ["MEMBER"], accountRole: "MEMBER", owner: false, grants,
    mfa: { required: grants.length > 0, verified, verifiedUntil: verified ? "2026-12-29T15:41:00Z" : null },
    access: { trainer: false, admin: false, operator: false, research },
})
const week = (weekStart: string, weekEnd: string, purpose = "TRAINING") => ({
    purpose, weekStart, weekEnd, noticeVersion: "2026-12-29.1", dictionaryVersion: "2026-12-29.1",
    metrics: [
        { metric: "workout_days", unit: "days", suppressed: false, contributors: 10, mean: 3.5 },
        { metric: "working_sets", unit: "sets", suppressed: true, contributors: null, mean: null },
    ],
})
const FULL: Answers = {
    [MODE]: mode(["RESEARCHER"], true, true),
    [REPORTS]: { minContributors: 10, reports: [week("2027-01-04", "2027-01-10")] },
    [DICTIONARY]: {
        version: "2026-12-29.1", minContributors: 10, contributorRounding: 5, usage: "집계 비교에만 써요.", limitations: ["인과를 뜻하지 않아요."],
        fields: [{ name: "week_start", type: "date", description: "월요일" }],
        metrics: [{ metric: "workout_days", purpose: "TRAINING", unit: "days", min: 0, max: 7, roundingStep: 0.5, description: "운동한 날 수" }],
    },
}

let Page: () => ReactNode

beforeAll(async () => {
    vi.stubEnv("NEXT_PUBLIC_TRAINER_ENABLED", "true")
    Page = (await import("@/app/research/page")).default
})
beforeEach(() => {
    state.http = http
    state.persona = false
    state.auth.token = OWNER.token
})

const open = async (answers: Answers, text: string) => {
    answer(http, answers)
    await mount(<Page />)
    await shows(text)
}

describe("who may see it", () => {
    it("asks for a login first", async () => {
        state.auth.token = null
        await open(FULL, "로그인이 필요해요")
        expect(sent(http)).toEqual([])
        expect(all("A").map((el) => el.getAttribute("href"))).toEqual(["/login?next=%2Fresearch"])
    })

    it("loads no data without a grant, for the owner as well", async () => {
        await open({ ...FULL, [MODE]: { ...mode([], false, false), owner: true, accountRole: "ADMIN" } }, "초대받은 연구원만 열 수 있어요")
        await rest()
        expect(sent(http)).toEqual([MODE])
    })

    it("sends nothing from the page of a test role", async () => {
        state.persona = true
        await open(FULL, "이전 화면에서는 열 수 없어요")
        await rest()
        expect(sent(http)).toEqual([])
    })

    it("asks for a code, sends it once and then opens", async () => {
        let passed = false
        await open(
            {
                ...FULL,
                [MODE]: () => mode(["RESEARCHER"], passed, passed),
                "POST /api/v1/auth/delegation/challenge": () => {
                    passed = true
                    return { mfaVerifiedUntil: "2026-12-29T15:41:00Z" }
                },
            },
            "인증 앱의 숫자를 입력하세요",
        )
        expect(sent(http)).toEqual([MODE])
        await type("인증 코드 6자리", "654321")
        await press("확인하고 열기")
        await shows("workout_days")
        expect(http.post.mock.calls).toEqual([["/api/v1/auth/delegation/challenge", { code: "654321" }]])
    })

    it("asks again by hand when the grant ended meanwhile", async () => {
        await open({ ...FULL, [REPORTS]: refusal(403) }, "연구 권한을 다시 확인해야 해요")
        await rest()
        expect(sent(http).filter((item) => item === MODE)).toHaveLength(1)
        answer(http, { ...FULL, [MODE]: mode(["RESEARCHER"], false, false) })
        await press("다시 확인")
        await shows("인증 앱의 숫자를 입력하세요")
    })
})

describe("reports", () => {
    it("shows an average with a rounded group, and a hidden value as hidden", async () => {
        await open(FULL, "운동한 날 수")
        expect(screen()).toContain("2027년 1월 4일 ~ 1월 10일")
        expect(screen()).toContain("3.5일")
        expect(screen()).toContain("10명 이상")
        expect(screen()).toContain("보호를 위해 표시하지 않음")
        expect(screen()).not.toMatch(/working_sets 0/)
    })

    it("shows a month at a time, filters without asking again, and warns about an older dictionary", async () => {
        const days = ["2027-01-04", "2027-01-11", "2027-01-18", "2027-01-25", "2027-02-01"]
        const reports = days.map((day) => week(day, day))
        reports.push({ ...week("2027-02-01", "2027-02-07", "NUTRITION"), dictionaryVersion: "2026-01-01.1" })
        await open({ ...FULL, [REPORTS]: { minContributors: 10, reports } }, "이전 정의서( 2026-01-01.1 )")
        expect(all("TABLE")).toHaveLength(5)
        await press("이전 주 더 보기")
        expect(all("TABLE")).toHaveLength(6)
        const before = sent(http).length
        await press("식단")
        expect(all("TABLE")).toHaveLength(1)
        await press("추천")
        expect(screen()).toContain("아직 집계가 없어요")
        expect(button("추천 집계 CSV로 저장").disabled).toBe(true)
        expect(sent(http)).toHaveLength(before)
    })
})

describe("saving the CSV", () => {
    const click = vi.fn()
    beforeEach(() => {
        click.mockReset()
        vi.spyOn(URL, "createObjectURL").mockReturnValue("blob:test")
        vi.spyOn(URL, "revokeObjectURL").mockReturnValue()
        const create = document.createElement.bind(document)
        // React has drawn its links by now, so the next one is the download.
        Object.assign(document, { createElement: (tag: string) => Object.assign(create(tag), tag === "a" ? { click } : {}) })
    })

    it("asks for the chosen field with the login and saves the file", async () => {
        const file = new Blob([`${CSV_HEADER}\n`])
        await open({ ...FULL, [EXPORT]: file }, "운동한 날 수")
        await press("운동")
        await press("운동 집계 CSV로 저장")
        await rest()
        expect(http.get).toHaveBeenLastCalledWith("/api/v1/research/reports/export", { responseType: "blob", params: { purpose: "TRAINING" } })
        expect(URL.createObjectURL).toHaveBeenCalledWith(file)
        expect(click).toHaveBeenCalledTimes(1)
    })

    it("saves nothing when the answer is not the table", async () => {
        await open({ ...FULL, [EXPORT]: new Blob(["<html>"]) }, "운동한 날 수")
        await press("전체 집계 CSV로 저장")
        await shows("저장하지 못했어요")
        expect(click).not.toHaveBeenCalled()
        expect(has("전체 집계 CSV로 저장")).toBe(true)
    })
})
