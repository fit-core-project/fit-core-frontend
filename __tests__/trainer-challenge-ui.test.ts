import { createElement, type ComponentProps } from "react"
import { renderToStaticMarkup } from "react-dom/server"
import { afterEach, describe, expect, it, vi } from "vitest"
import ChallengePage from "@/app/challenge/page"
import { DeltaNotice, DeltaSection, MyProgress, RankingSection } from "@/app/challenge/ChallengeViews"
import ProfileForm from "@/app/challenge/ProfileForm"
import { EMPTY_PROFILE, type ChallengeBoard, type ChallengeDelta, type ChallengeMe } from "@/app/challenge/challengeModel"

// The repo has no DOM test library, so these check rendered markup. Clicks and focus need a browser check.
vi.mock("next/navigation", () => ({
    notFound: () => {
        throw new Error("NEXT_NOT_FOUND")
    },
}))
vi.mock("@/app/challenge/ChallengeScreen", () => ({ default: () => createElement("div", null, "challenge-screen") }))

const noop = () => {}

const me: ChallengeMe = {
    alias: "산책왕",
    color: "BLUE",
    avatar: "LEAF",
    intro: null,
    visibility: "GROUP",
    weeklyGoal: 3,
    nextWeeklyGoal: 3,
    completedDays: 5,
    achievementPercent: 100,
    profileHidden: false,
}

const board: ChallengeBoard = {
    weekStart: "2026-12-28",
    weekEnd: "2027-01-03",
    countedThrough: "2026-12-30",
    status: "OPEN",
    minimumMembers: 3,
    me,
    entries: [
        { entryId: "e1", rank: 1, alias: "산책왕", color: "BLUE", avatar: "LEAF", intro: null, achievementPercent: 100, mine: true, hidden: false },
        { entryId: "e2", rank: 1, alias: "번개", color: "GREEN", avatar: "STAR", intro: "<img src=x>", achievementPercent: 100, mine: false, hidden: false },
        { entryId: "e3", rank: null, alias: "가려진 참가자", color: "ORANGE", avatar: "BIKE", intro: null, achievementPercent: 0, mine: false, hidden: true },
    ],
    delta: null,
}

const delta: ChallengeDelta = {
    status: "NOT_SHARED",
    minimumMembers: 5,
    myDelta: 3,
    myFrom: "2026-12-01",
    myTo: "2026-12-29",
    entries: [],
}

const ranking = (patch: Partial<ChallengeBoard> = {}) =>
    renderToStaticMarkup(createElement(RankingSection, { board: { ...board, ...patch }, onReport: noop }))
const progress = (patch: Partial<ChallengeMe> = {}) =>
    renderToStaticMarkup(createElement(MyProgress, { me: { ...me, ...patch }, board, onEdit: noop }))
const deltaView = (patch: Partial<ChallengeDelta> = {}, isPublic = true) =>
    renderToStaticMarkup(createElement(DeltaSection, { delta: { ...delta, ...patch }, isPublic, onShare: noop, onStop: noop }))
const form = (patch: Partial<ComponentProps<typeof ProfileForm>> = {}) =>
    renderToStaticMarkup(
        createElement(ProfileForm, {
            mode: "join",
            groupName: "한강",
            initial: EMPTY_PROFILE,
            busy: false,
            serverError: null,
            onSubmit: noop,
            ...patch,
        }),
    )

describe("challenge page gate", () => {
    afterEach(() => vi.unstubAllEnvs())

    it("renders 404 unless the flag is exactly true", () => {
        for (const value of ["", "false", "TRUE"]) {
            vi.stubEnv("NEXT_PUBLIC_TRAINER_ENABLED", value)
            expect(() => ChallengePage()).toThrow("NEXT_NOT_FOUND")
        }
        vi.stubEnv("NEXT_PUBLIC_TRAINER_ENABLED", "true")
        expect(renderToStaticMarkup(ChallengePage())).toContain("challenge-screen")
    })
})

describe("ranking", () => {
    it("shows shared places, marks my row and escapes member text", () => {
        const html = ranking()

        expect(html.match(/1위/g)).toHaveLength(2)
        expect(html).toContain("순위 없음")
        expect(html).toContain("&lt;img src=x&gt;")
        expect(html).not.toContain("<img")
    })

    it("offers reporting only on other visible members", () => {
        const html = ranking()

        expect(html).toContain('aria-label="번개 신고"')
        expect(html).not.toContain('aria-label="산책왕 신고"')
        expect(html).not.toContain('aria-label="가려진 참가자 신고"')
    })

    it("hides every entry in private mode and in small groups, even if the response carried them", () => {
        for (const status of ["PRIVATE", "SUPPRESSED"] as const) {
            const html = ranking({ status })
            expect(html).not.toContain("번개")
            expect(html).toContain('role="status"')
        }
        expect(ranking({ status: "SUPPRESSED" })).toContain("3명")
    })
})

describe("my progress", () => {
    it("caps the count at the goal and says it is not proof of a visit", () => {
        const html = progress()

        expect(html).toContain("3일 목표 중 3일")
        expect(html).toContain("100%")
        expect(html).toContain("쉬어도")
        expect(html).toContain("증명은 아니에요")
    })

    it("explains the first week instead of showing 0%", () => {
        const html = progress({ weeklyGoal: null, achievementPercent: null, completedDays: 2 })

        expect(html).toContain("다음 주 월요일부터")
        expect(html).not.toContain('role="meter"')
    })

    it("tells the member when their profile was hidden", () => {
        expect(progress({ profileHidden: true })).toContain("가려졌어요")
        expect(progress()).not.toContain("가려졌어요")
    })
})

describe("score change", () => {
    it("renders nothing while the separate gate is off", () => {
        expect(deltaView({ status: "OFF" })).toBe("")
    })

    it("is only mine by default and cannot be shared from private mode", () => {
        expect(deltaView()).toContain("나만 보여요")
        expect(deltaView()).toContain("공유 내용 확인하기")
        expect(deltaView({}, false)).not.toContain("공유 내용 확인하기")
    })

    it("keeps other members' values hidden below the threshold and never ranks them", () => {
        const entries = [{ alias: "번개", color: "GREEN" as const, avatar: "STAR" as const, delta: -4, mine: false }]

        expect(deltaView({ status: "SUPPRESSED", entries })).not.toContain("번개")
        const open = deltaView({ status: "OPEN", entries })
        expect(open).toContain("−4점")
        expect(open).not.toMatch(/\d위/)
        expect(open).toContain("공유 중지")
    })

    it("shows group, recipients, period and the exact row before consent", () => {
        const html = renderToStaticMarkup(createElement(DeltaNotice, { groupName: "한강", me, delta }))

        for (const text of ["한강", "산책왕", "+3점", "12/1", "12/29", "민감정보", "동의하지 않으면", "철회"]) {
            expect(html).toContain(text)
        }
    })
})

describe("join form", () => {
    it("starts private with an unchecked consent box and the full notice", () => {
        const html = form()

        expect(html).toMatch(/aria-pressed="true"[^>]*>나만 보기/)
        expect(html).toMatch(/aria-pressed="false"[^>]*>그룹에 공개/)
        expect(html).toContain('type="checkbox"')
        expect(html).not.toMatch(/<input[^>]*checked/)
        for (const text of ["한강", "보는 사람", "보이지 않는 항목", "철회", "동의하지 않으면"]) {
            expect(html).toContain(text)
        }
    })

    it("edits without asking for the join consent again", () => {
        const html = form({ mode: "edit", initial: { ...EMPTY_PROFILE, alias: "산책왕" } })

        expect(html).not.toContain('type="checkbox"')
        expect(html).toContain('value="산책왕"')
    })

    it("shows the server's refusal next to the submit button", () => {
        expect(form({ serverError: "이 그룹에서 이미 쓰는 별칭이에요." })).toContain('role="alert"')
    })
})
