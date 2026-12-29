import { act, type ReactNode } from "react"
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest"
import { ContractError } from "@/app/trainer/contract"
import { type CareMember, type CareRoster, parseCareRoster } from "@/app/trainer/members/careApi"
import MembersClient from "@/app/trainer/members/MembersClient"
import { firstFilter } from "@/app/trainer/members/membersModel"
import { forgetRoster } from "@/app/trainer/members/rosterMemory"
import { attentionLabels, byPriority, careHref, dayLabel, lessonsToday, NOTHING_SHARED, ptText, recordText, slotLabel } from "@/app/trainer/members/rosterModel"
import { RECHECK_MS } from "@/app/trainer/members/useCareRoster"
import TrainerClient from "@/app/trainer/TrainerClient"
import { button, buttons, countOf, held, installDom, local, ME, mount, press, resetServer, sent, server, session, settle, showTab, status, text, TOKEN, typeInto, unmount } from "./flow-harness"

/* Both member lists of a trainer as they are used: real pages, real axios instance. Only the network is replaced. */

const auth = vi.hoisted(() => ({ token: null as string | null, isLoading: false, loginId: 1, user: { email: "me@example.invalid" }, logout: vi.fn() }))
vi.mock("next/navigation", () => ({
    useRouter: () => ({ push: () => {}, replace: () => {}, back: () => {} }),
    notFound: () => {
        throw new Error("NOT_FOUND")
    },
}))
vi.mock("next/link", () => ({
    default: ({ children, prefetch, ...rest }: { children: ReactNode; prefetch?: boolean; href: string }) => (
        <a data-prefetch={String(prefetch)} {...rest}>
            {children}
        </a>
    ),
}))
vi.mock("sonner", () => ({ toast: Object.assign(vi.fn(), { success: vi.fn(), error: vi.fn(), warning: vi.fn(), info: vi.fn() }) }))
vi.mock("@/store/authStore", () => ({
    useAuthStore: Object.assign((selector: (state: typeof auth) => unknown) => selector(auth), { getState: () => auth }),
}))

const TODAY = "2026-12-29"
const CARE = "get /api/trainer/care"
const MEMBERS = "get /api/trainer/members"
const PT = { remaining: 13, completed: 7, nextConfirmed: null, nextPending: null, pendingCount: 0, today: [] as object[] }
const slot = (date: string, startTime: string, state = "CONFIRMED") => ({ date, startTime, endTime: `${startTime.slice(0, 2)}:50`, status: state })

/** As the server sends it, with fields the list has no use for. */
const raw = (linkId: string, name: string, over: object = {}) => ({
    linkId,
    name,
    sharing: true,
    bodyAllowed: true,
    targetsAllowed: false,
    attention: [] as string[],
    lastWorkoutDate: "2026-12-26",
    lastDietDate: TODAY,
    workouts7d: 3,
    dietDays7d: 5,
    pt: PT,
    email: "PRIVATE",
    ...over,
})
const PRIVATE = { sharing: false, lastWorkoutDate: null, lastDietDate: null, workouts7d: null, dietDays7d: null }
const care = (...members: object[]) => ({ today: TODAY, members })
const parse = (member: object, withPt = true): CareMember => parseCareRoster(care(member), withPt).members[0]

const row = (applicationId: string, linkId: string | null, partnerAlias: string, state = "ACTIVE") => ({
    applicationId,
    status: state,
    partnerAlias,
    linkId,
    createdAt: "2026-12-01T03:00:00Z",
})

/* ---------- what the shared harness has no word for ---------- */

type FakeNode = {
    nodeName: string
    textContent: string
    childNodes: FakeNode[]
    listeners: { type: string; capture: boolean; run: (event: object) => void }[]
    parentNode: FakeNode | null
    getAttribute: (name: string) => string | null
    setAttribute: (name: string, value: string) => void
}
const page = () => document as unknown as FakeNode & { body: FakeNode; focused: FakeNode | null; visibilityState: string; createElement: (tag: string) => FakeNode }
const all = (node: FakeNode): FakeNode[] => node.childNodes.flatMap((child) => [child, ...all(child)])
const every = (tag: string) => all(page().body).filter((node) => node.nodeName === tag)
const labels = (tag: string) => every(tag).map((node) => node.getAttribute("aria-label") ?? node.textContent)
const openLinks = () => every("A").filter((node) => node.getAttribute("href")?.startsWith("/trainer/members/care"))
/** Names in the order of the list on screen. */
const listed = () =>
    every("UL")
        .filter((node) => /목록$|^활성 회원$/.test(node.getAttribute("aria-label") ?? ""))
        .flatMap(all)
        .filter((node) => node.nodeName === "A" && node.getAttribute("aria-label")?.endsWith("기록 보기"))
        .map((node) => node.getAttribute("aria-label")!.split(",")[0])
async function follow(link: FakeNode) {
    const path: FakeNode[] = []
    for (let node: FakeNode | null = link; node; node = node.parentNode) path.push(node)
    const event = { type: "click", target: link, bubbles: true, button: 0, timeStamp: 0, defaultPrevented: false, preventDefault: () => {}, stopPropagation: () => {} }
    await act(async () => {
        for (const node of path) for (const item of [...node.listeners]) if (item.type === "click" && !item.capture) item.run(event)
    })
}
async function wait(ms: number) {
    await act(async () => void vi.advanceTimersByTime(ms))
    await settle()
}

beforeAll(installDom)
afterAll(() => vi.unstubAllGlobals())
beforeEach(() => {
    vi.useFakeTimers({ toFake: ["Date", "setInterval", "clearInterval"], now: Date.UTC(2026, 11, 29, 1, 0) })
    resetServer()
    forgetRoster()
    vi.stubEnv("NEXT_PUBLIC_TRAINER_PT_ENABLED", "true")
    Object.assign(auth, { token: TOKEN, loginId: 1 })
    page().visibilityState = "visible"
    server["get /api/trainer/me"] = () => ({ role: "TRAINER", applicationStatus: "APPROVED" })
    server["get /api/trainer/members/capacity"] = () => ({ maxMembers: 10, activeCount: 3, remaining: 7 })
    server["get /api/trainer/invites"] = () => []
    server["get /api/routines/finals"] = () => ({ content: [], last: true })
    server[MEMBERS] = () => [row("a-1", "link-a", "하늘"), row("a-2", "link-b", "바다"), row("a-3", "link-c", "가람"), row("a-4", null, "신입", "PENDING")]
    server[CARE] = () =>
        care(
            raw("link-a", "하늘"),
            raw("link-b", "바다", { attention: ["LOW_PT"], pt: { ...PT, remaining: 1, today: [slot(TODAY, "18:00")] } }),
            raw("link-c", "가람", {
                ...PRIVATE,
                attention: ["PENDING_PT"],
                pt: { ...PT, pendingCount: 1, nextPending: slot("2027-01-06", "15:00", "PENDING"), today: [slot(TODAY, "09:00", "PENDING")] },
            })
        )
})
afterEach(async () => {
    await unmount()
    // No search, name or member is left behind in the browser, and no name is part of any request.
    expect([[...local.keys()], [...session.keys()]]).toEqual([["auth-storage"], []])
    for (const config of sent) expect(`${config.url} ${JSON.stringify(config.data ?? null)}`).not.toMatch(/하늘|바다|가람|example\.invalid/)
    expect(vi.mocked(console.error).mock.calls).toEqual([])
    vi.useRealTimers()
    vi.unstubAllEnvs()
    vi.restoreAllMocks()
})

describe("the answer of the server", () => {
    it("keeps only what the list shows", () => {
        expect(parse(raw("link-a", " "))).toEqual({
            linkId: "link-a",
            name: "이름 없는 사용자",
            sharing: true,
            attention: [],
            lastWorkoutDate: "2026-12-26",
            lastDietDate: TODAY,
            workouts7d: 3,
            dietDays7d: 5,
            pt: { remaining: 13, nextConfirmed: null, nextPending: null, pendingCount: 0, today: [] },
        })
    })

    it("holds no figure of a member without an approval, even if the server sent one", () => {
        const member = parse(raw("link-a", "하늘", { sharing: false, attention: ["NO_SHARED_WORKOUT_7D", "LOW_PT"] }))
        expect(member).toMatchObject({ lastWorkoutDate: null, lastDietDate: null, workouts7d: null, dietDays7d: null, attention: ["LOW_PT"] })
    })

    it("tells nothing known from zero, and takes both ways to write a time", () => {
        const missing = raw("link-a", "하늘", { workouts7d: 0, dietDays7d: null, lastDietDate: undefined })
        expect(parse(missing)).toMatchObject({ workouts7d: 0, dietDays7d: null, lastDietDate: null })
        const seconds = { ...slot(TODAY, "09:00"), startTime: "09:00:00", endTime: "09:50:30" }
        expect(parse(raw("link-a", "하늘", { pt: { ...PT, today: [seconds] } })).pt?.today[0]).toMatchObject({ startTime: "09:00", endTime: "09:50" })
    })

    it("keeps the others when one member has no PT data, which is not the same as no lessons left", () => {
        const [first, second] = parseCareRoster(care(raw("link-a", "하늘", { pt: null }), raw("link-b", "바다")), true).members
        expect(ptText(first.pt!, TODAY)).toBe("수업 정보 없음")
        expect(second.pt?.remaining).toBe(13)
    })

    it("ignores a reason it does not know and drops PT where the build has none", () => {
        expect(parse(raw("link-a", "하늘", { attention: ["NEW_CODE", "PENDING_PT", "LOW_PT"] })).attention).toEqual(["LOW_PT", "PENDING_PT"])
        expect(parse(raw("link-a", "하늘", { attention: ["LOW_PT", "NO_SHARED_WORKOUT_7D"] }), false)).toMatchObject({ pt: null, attention: ["NO_SHARED_WORKOUT_7D"] })
    })

    it.each<[string, object]>([
        ["linkId", { linkId: " " }],
        ["workouts7d", { workouts7d: -1 }],
        ["lastWorkoutDate", { lastWorkoutDate: "2027-02-30" }],
        ["attention", { attention: null }],
        ["pt", { pt: [] }],
        // A lesson nobody has accepted must not pass as a confirmed one.
        ["nextConfirmed.status", { pt: { ...PT, nextConfirmed: slot("2027-01-06", "15:00", "PENDING") } }],
        ["pt.today.status", { pt: { ...PT, today: [slot(TODAY, "09:00", "CANCELLED")] } }],
        ["pt.today.startTime", { pt: { ...PT, today: [{ ...slot(TODAY, "09:00"), startTime: "24:00" }] } }],
    ])("refuses a broken %s by name, without repeating the value", (field, over) => {
        expect(() => parse(raw("link-a", "하늘", over))).toThrow(new ContractError(field))
    })

    it("refuses the same link twice", () => {
        expect(() => parseCareRoster(care(raw("link-a", "하늘"), raw("link-a", "바다")), true)).toThrow("linkId")
    })
})

describe("wording", () => {
    it("names days near today, and the year once it is another one", () => {
        expect(["2026-12-28", TODAY, "2026-12-30", "2026-12-26", "2027-01-06"].map((date) => dayLabel(date, TODAY))).toEqual(["어제", "오늘", "내일", "12월 26일", "2027년 1월 6일"])
        expect(slotLabel({ date: "2027-01-06", startTime: "15:00", endTime: "15:50", status: "PENDING" }, TODAY)).toBe("2027년 1월 6일(수) 15:00")
        // New Year's Eve and the day after are neighbours too.
        expect(dayLabel("2027-01-01", "2026-12-31")).toBe("내일")
    })

    it("keeps confirmed and waiting lessons apart", () => {
        const { pt } = parse(raw("link-a", "하늘", { pt: { ...PT, pendingCount: 1, nextPending: slot("2027-01-06", "15:00", "PENDING") } }))
        expect(ptText(pt!, TODAY)).toBe("잔여 13회 · 다음 확정 없음 · 수락 대기 1건, 2027년 1월 6일(수) 15:00")
        expect(ptText({ ...pt!, remaining: 0, pendingCount: 0, nextPending: null }, TODAY)).toBe("잔여 0회 · 다음 확정 없음")
        expect(ptText({ ...pt!, remaining: null, pendingCount: 0, nextPending: null }, TODAY)).toBe("수업 정보 없음")
    })

    it("speaks of what was shared, never of what else there may be", () => {
        expect(recordText("2026-12-26", 3, "회", TODAY)).toBe("12월 26일 · 최근 7일 공유 3회")
        expect(recordText("2026-12-01", null, "일", TODAY)).toBe("12월 1일")
        expect(recordText(null, 0, "회", TODAY)).toBe(NOTHING_SHARED)
        expect(attentionLabels(parse(raw("link-a", "하늘", { attention: ["NO_SHARED_WORKOUT_7D"] })))).toEqual(["최근 7일 공유된 운동 없음"])
    })

    it("puts the id into the address as one opaque value", () => {
        expect(careHref("a/../b?x=1&linkId=z#y 가")).toBe("/trainer/members/care?linkId=a%2F..%2Fb%3Fx%3D1%26linkId%3Dz%23y%20%EA%B0%80")
    })
})

describe("order", () => {
    const names = (...members: object[]) => parseCareRoster(care(...members), true).members.sort(byPriority).map(({ name }) => name)

    it("puts a more urgent reason before any number of others, then the next lesson, then the name", () => {
        const soon = { pt: { ...PT, nextConfirmed: slot("2026-12-30", "09:00") } }
        const late = { pt: { ...PT, nextConfirmed: slot("2027-01-02", "09:00") } }
        expect(
            names(raw("1", "하늘"), raw("2", "가람"), raw("3", "늦음", late), raw("4", "곧", soon), raw("5", "둘", { attention: ["PENDING_PT", "NO_SHARED_WORKOUT_7D"] }), raw("6", "하나", { attention: ["LOW_PT"] }))
        ).toEqual(["하나", "둘", "곧", "늦음", "가람", "하늘"])
    })

    it("lines up today's lessons of all members by time", () => {
        const roster: CareRoster = parseCareRoster(server[CARE]({} as never), true)
        expect(lessonsToday(roster).map((lesson) => `${lesson.slot.startTime} ${lesson.member.name}`)).toEqual(["09:00 가람", "18:00 바다"])
    })

    it("starts with connected members, or with applications while there are none", () => {
        const rows = (server[MEMBERS]({} as never) as Parameters<typeof firstFilter>[0]).slice()
        expect([firstFilter(rows), firstFilter(rows.slice(3)), firstFilter([])]).toEqual(["ACTIVE", "PENDING", "ACTIVE"])
    })
})

describe("/trainer/members", () => {
    it("opens with the active members, the most urgent one first, each one press from their records", async () => {
        await mount(<MembersClient />)
        expect(listed()).toEqual(["바다", "가람", "하늘"])
        expect(openLinks().map((link) => [link.getAttribute("href"), link.getAttribute("data-prefetch")])).toEqual([
            ["/trainer/members/care?linkId=link-b", "false"],
            ["/trainer/members/care?linkId=link-c", "false"],
            ["/trainer/members/care?linkId=link-a", "false"],
        ])
        for (const part of ["PT 1회 남음", "12월 26일 · 최근 7일 공유 3회", "오늘 · 최근 7일 공유 5일", NOTHING_SHARED, "수락 대기 1건, 2027년 1월 6일(수) 15:00"]) expect(text()).toContain(part)
        expect(text()).not.toContain("PRIVATE")
        expect(countOf(CARE)).toBe(1)
    })

    it("keeps every action on a member, away from the main one", async () => {
        await mount(<MembersClient />)
        expect(labels("SUMMARY").every((name) => name.endsWith(", 더보기"))).toBe(true)
        expect(labels("BUTTON").filter((name) => name.endsWith(", 연결 끊기"))).toHaveLength(3)
        expect(labels("A").filter((name) => name.endsWith(", 무게 처방"))).toHaveLength(3)
        const inside = every("DETAILS").flatMap(all).filter((node) => node.nodeName === "BUTTON" || node.nodeName === "A")
        expect(inside.some((node) => node.getAttribute("href")?.startsWith("/trainer/members/care"))).toBe(false)
        expect(inside.filter((node) => node.textContent === "연결 끊기")).toHaveLength(3)
    })

    it("announces applications and decides on them, and the list stays where it is", async () => {
        await mount(<MembersClient />)
        expect(text()).toContain("승인을 기다리는 신청이 1건 있어요")
        await press("신청 보기")
        expect(button("승인 대기 1").getAttribute("aria-pressed")).toBe("true")
        server["post /api/trainer/members/a-4/approve"] = () => {
            server[MEMBERS] = () => [row("a-1", "link-a", "하늘"), row("a-2", "link-b", "바다"), row("a-3", "link-c", "가람"), row("a-4", "link-d", "신입")]
            return row("a-4", "link-d", "신입")
        }
        await press(labels("BUTTON").find((name) => name.endsWith(", 승인"))!)
        await press("승인")
        expect(text()).toContain("신입 님을 승인했어요")
        expect(button("승인 대기 0").getAttribute("aria-pressed")).toBe("true")
        // The new member's figures are asked for as well.
        expect(countOf(CARE)).toBe(2)
    })

    it("filters by the summary and searches by nickname", async () => {
        await mount(<MembersClient />)
        await press("확인 필요 2명")
        expect(listed()).toEqual(["바다", "가람"])
        await press("오늘 수업 2명")
        expect(listed()).toEqual(["바다", "가람"])
        await press("기록 공유 2명")
        expect(listed()).toEqual(["바다", "하늘"])
        await press("기록 공유 2명")
        await typeInto("회원 닉네임 검색", " 가람".normalize("NFD"))
        expect(listed()).toEqual(["가람"])
        await typeInto("회원 닉네임 검색", "없는 이름")
        expect(text()).toContain("조건에 맞는 회원이 없어요")
        await press("검색과 조건 지우기")
        expect(listed()).toEqual(["바다", "가람", "하늘"])
        expect(countOf(CARE)).toBe(1)
    })

    it("waits for the figures instead of moving rows, and lists applications meanwhile", async () => {
        const late = held()
        server[CARE] = late.answer
        await mount(<MembersClient />)
        expect(openLinks()).toEqual([])
        // Not known is not none.
        expect(button("확인 필요 –").disabled).toBe(true)
        expect(buttons("활성 회원 3명")).toHaveLength(1)
        await press("승인 대기 1")
        expect(text()).toContain("신입")
        late.resolve(care(raw("link-a", "하늘")))
        await settle()
        await press("활성 3")
        // Two members have no figures in the answer. They are listed after the others, not left out.
        expect(listed()[0]).toBe("하늘")
        expect(listed()).toHaveLength(3)
    })

    it.each([401, 404, 500])("still manages members when the figures fail with %i, also under a filter", async (code) => {
        await mount(<MembersClient />)
        await press("확인 필요 2명")
        server[CARE] = () => {
            throw status(code)
        }
        await press("회원 목록과 정원 새로고침")
        expect(text()).toContain("회원 요약을 불러오지 못했어요")
        expect(listed()).toHaveLength(3)
        expect(labels("BUTTON").filter((name) => name.endsWith(", 연결 끊기"))).toHaveLength(3)
        expect(text()).not.toMatch(/최근 7일|잔여|회 남음|수락 대기 \d건/)

        // What the last good answer said does not come back while the next one is on its way.
        const late = held()
        server[CARE] = late.answer
        await press("요약 다시 불러오기")
        expect(text()).not.toMatch(/최근 7일|잔여/)
        // The rows stay: one of them may be open with something unanswered in it.
        expect(listed()).toHaveLength(3)
        late.resolve(care(raw("link-a", "하늘", { attention: ["LOW_PT"] })))
        await settle()
        expect(text()).toContain("최근 7일 공유 3회")
        // The filter that was chosen before applies again.
        expect(listed()).toEqual(["하늘"])
    })

    it("empties the page when the role is gone", async () => {
        await mount(<MembersClient />)
        await typeInto("회원 닉네임 검색", "하늘")
        server[CARE] = () => {
            throw status(403)
        }
        await wait(RECHECK_MS)
        expect(text()).toContain("이용 권한이 바뀌었어요")
        expect(text()).not.toMatch(/하늘|바다|최근 7일/)
        // Neither does the search survive a role that is given back.
        server[CARE] = () => care(raw("link-a", "하늘"))
        await press("다시 확인")
        expect(listed()).toHaveLength(3)
    })

    it("asks again at intervals and when the tab comes back, not in a hidden tab or after a refusal", async () => {
        await mount(<MembersClient />)
        server[CARE] = () => care(raw("link-a", "하늘", PRIVATE), raw("link-b", "바다", PRIVATE), raw("link-c", "가람", PRIVATE))
        await wait(RECHECK_MS)
        expect(countOf(CARE)).toBe(2)
        expect(text()).not.toMatch(/최근 7일/)
        page().visibilityState = "hidden"
        await wait(RECHECK_MS * 3)
        expect(countOf(CARE)).toBe(2)
        page().visibilityState = "visible"
        await showTab()
        expect(countOf(CARE)).toBe(3)
        server[CARE] = () => {
            throw status(500)
        }
        await wait(RECHECK_MS)
        await wait(RECHECK_MS * 3)
        await showTab()
        expect(countOf(CARE)).toBe(4)
    })

    it("drops a member's figures with the link, before the next answer", async () => {
        await mount(<MembersClient />)
        server["delete /api/trainer/links/link-b"] = () => ""
        const late = held()
        server[MEMBERS] = late.answer
        server[CARE] = held().answer
        await press(labels("BUTTON").find((name) => name.startsWith("바다") && name.endsWith(", 연결 끊기"))!)
        await press("연결 끊기")
        expect(text()).toContain("연결을 끊었어요")
        expect(listed()).toEqual(["가람", "하늘"])
        expect(text()).not.toMatch(/PT 1회 남음|잔여 1회/)
        expect(buttons("확인 필요 1명")).toHaveLength(1)
    })
})

describe("coming back", () => {
    async function leaveWith(query: string) {
        await mount(<MembersClient />)
        await press("기록 공유 2명")
        await typeInto("회원 닉네임 검색", query)
        const [link] = openLinks()
        await follow(link)
        await unmount()
    }
    const search = () => (every("INPUT") as unknown as { type: string; value: string }[]).find(({ type }) => type === "search")!.value
    const start = async () => {
        await mount(<MembersClient />)
        expect([search(), listed().length, page().focused?.getAttribute("id") ?? null]).toEqual(["", 3, null])
    }

    it("restores search, filter, place and focus once, with figures that were asked for again", async () => {
        const content = Object.assign(page().createElement("div"), { scrollTop: 640, scrollTo: vi.fn() })
        content.setAttribute("id", "content")
        page().body.childNodes.push(content)
        await mount(<MembersClient />)
        await press("기록 공유 2명")
        await typeInto("회원 닉네임 검색", "하늘")
        await follow(openLinks()[0])
        await unmount()
        expect(JSON.stringify([window.location, [...local], [...session]])).not.toMatch(/하늘|link-a/)

        // The member stopped sharing while their page was open.
        server[CARE] = () => care(raw("link-a", "하늘"), raw("link-b", "바다", PRIVATE), raw("link-c", "가람", PRIVATE))
        const again = Object.assign(page().createElement("div"), { scrollTop: 0, scrollTo: vi.fn() })
        again.setAttribute("id", "content")
        page().body.childNodes.push(again)
        await mount(<MembersClient />)
        expect([search(), button("기록 공유 1명").getAttribute("aria-pressed"), listed()]).toEqual(["하늘", "true", ["하늘"]])
        expect(again.scrollTo.mock.calls).toEqual([[{ top: 640 }]])
        expect(page().focused?.getAttribute("id")).toBe("care-link-a")
        expect(countOf(CARE)).toBe(2)

        await unmount()
        await mount(<MembersClient />)
        expect([search(), page().focused]).toEqual(["하늘", null])
    })

    it("starts from nothing after another sign-in, also with the same account", async () => {
        await leaveWith("하늘")
        auth.loginId = 2
        await start()
        // And the earlier login does not get it back either.
        await typeInto("회원 닉네임 검색", "바다")
        await unmount()
        auth.loginId = 1
        await start()
    })

    it("starts from nothing after the page was seen in another role or signed out", async () => {
        await leaveWith("하늘")
        server["get /api/trainer/me"] = () => ({ role: "MEMBER", applicationStatus: "NONE" })
        server["get /api/trainer/links"] = () => []
        server["get /api/trainer/members/applications"] = () => []
        await mount(<MembersClient />)
        expect(text()).toContain("회원 신청하기")
        await unmount()
        server["get /api/trainer/me"] = () => ({ role: "TRAINER", applicationStatus: "APPROVED" })
        await start()
        await unmount()

        await leaveWith("하늘")
        auth.token = null
        await mount(<MembersClient />)
        expect(text()).toContain("로그인이 필요해요")
        await unmount()
        auth.token = TOKEN
        await start()
    })
})

describe("/trainer", () => {
    it("shows today's lessons, then the members, then the routine invites", async () => {
        await mount(<TrainerClient />)
        expect(text()).toContain("12월 29일(화) · 확정 1건 · 수락 대기 1건")
        const parts = ["오늘 수업", "09:00~09:50", "18:00~18:50", "회원 살펴보기", "보낼 루틴 고르기"]
        expect(parts.map((part) => text().indexOf(part)).every((at, index, places) => at >= 0 && (index === 0 || at > places[index - 1]))).toBe(true)
        expect(listed()).toEqual(["바다", "가람", "하늘"])
        // Two lessons and three rows, each with an id of its own.
        expect(new Set(openLinks().map((link) => link.getAttribute("id"))).size).toBe(5)
        expect(labels("A")).toEqual(expect.arrayContaining(["오늘", "회원", "일정", "루틴 보내기", "신청 승인과 정원 보기"]))
        expect(sent.map((config) => config.url)).not.toContain("/api/trainer/members")
    })

    it("keeps its own search and says how many it does not show", async () => {
        server[CARE] = () => care(...Array.from({ length: 12 }, (_, index) => raw(`link-${index}`, `회원${index + 1}`)))
        await mount(<TrainerClient />)
        expect(listed()).toHaveLength(10)
        expect(text()).toContain("12명 중 10명")
        expect(labels("A")).toContain("활성 회원 12명 모두 보기")
        await press("기록 공유 12명")
        expect(listed()).toHaveLength(12)
        await typeInto("회원 닉네임 검색", "회원12")
        await unmount()
        await mount(<MembersClient />)
        expect(listed()).toHaveLength(3)
        await unmount()
        await mount(<TrainerClient />)
        expect(listed()).toEqual(["회원12"])
    })

    it("has no word about PT while it is off", async () => {
        vi.stubEnv("NEXT_PUBLIC_TRAINER_PT_ENABLED", "")
        await mount(<TrainerClient />)
        expect(listed()).toHaveLength(3)
        expect(text()).not.toMatch(/오늘 수업|잔여|회 남음|수락 대기|PT/)
        await unmount()
        await mount(<MembersClient />)
        expect(listed()).toHaveLength(3)
        expect(text()).not.toMatch(/오늘 수업|잔여|회 남음|수락 대기|PT/)
    })

    it("still sends routines when the figures fail, and asks nothing for a member", async () => {
        server[CARE] = () => {
            throw status(404)
        }
        await mount(<TrainerClient />)
        expect(text()).toContain("회원 요약을 불러오지 못했어요")
        expect(text()).toContain("보낼 루틴 고르기")
        expect(labels("A")).toContain("회원 목록 열기")
        await unmount()

        sent.length = 0
        server["get /api/trainer/me"] = () => ({ role: "MEMBER", applicationStatus: "NONE" })
        server["get /api/trainer/links"] = () => []
        await mount(<TrainerClient />)
        expect(text()).toContain("초대 코드 입력")
        expect(countOf(CARE)).toBe(0)
    })
})

it("belongs to the account the harness signs in", () => expect(ME).toBe("me@example.invalid"))
