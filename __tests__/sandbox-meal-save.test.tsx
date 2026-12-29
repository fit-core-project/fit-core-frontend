import { act, useEffect, useState } from "react"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { useMealBook, type MealBook } from "@/app/admin/sandbox/_components/MealRecords"
import { PersonaScreen, type PersonaTab } from "@/app/admin/sandbox/_components/PersonaScreen"
import { mealFacts, requestFacts, reviewMeals } from "@/app/admin/sandbox/_lib/mealReview"
import { parseDietAnswer, type Persona } from "@/app/admin/sandbox/_lib/sandboxContract"
import { openPersonaSession, type PersonaSession } from "@/app/admin/sandbox/_lib/sandboxSession"
import type { PtApi } from "@/app/admin/sandbox/pt/api"
import { parseCreatedMeals, parseMeals } from "@/app/admin/sandbox/pt/parse"
import { BASE, deferred, sandboxServer, type Reply, type Sent } from "./admin-sandbox-server"
import * as dom from "./sandbox-pt-dom"

/*
 * Saving an AI analysis as the member's own meal: the real tabs, session and transport, behind a stubbed fetch. All data
 * is synthetic. The diet endpoint is a model with the rules of DietLogRequest.java and DietLogService.resolveKcal.
 */
vi.mock("@/lib/axios/AxiosController", () => {
    throw new Error("the real account's HTTP client must not be loaded")
})

type Fields = Record<string, unknown>

const TODAY = "2026-12-29"
const NOW = Date.UTC(2026, 11, 29, 1, 0) // 10:00 in Korea, so a food without a meal is lunch
const SAVE = "POST /api/diet-logs"
const SUMMARY = "GET /api/diet-logs/summary"
const PARSE = "POST /api/ai/parse-diet"
const CONSENTS = "GET /api/trainer/privacy/consents"
const LINKS = "GET /api/trainer/links"

const rice = { food_name: "현미밥", amount: 210, unit: "g", protein_g: 6.5, carbs_g: 68, fat_g: 1.5, kcal: 315.6, source: "db", meal_type: "lunch", time_of_day: "12:30" }
const pork = { food_name: "제육볶음", amount: 1, unit: "그릇", protein_g: 31, carbs_g: null, fat_g: null, kcal: 520.4, source: "ai" }
const water = { food_name: "물", amount: 200, unit: "ml", protein_g: 0, carbs_g: 0, fat_g: 0, kcal: 0, source: "ai", meal_type: "snack" }

const RICE_REQUEST = {
    logDate: TODAY, mealType: "lunch", loggedAt: "12:30", foodName: "현미밥", amountG: 210, amountRaw: "210g",
    proteinG: 6.5, carbsG: 68, fatG: 1.5, kcal: 316, source: "db",
}
const WATER_REQUEST = {
    logDate: TODAY, mealType: "snack", loggedAt: null, foodName: "물", amountG: null, amountRaw: "200ml",
    proteinG: 0, carbsG: 0, fatG: 0, kcal: null, source: "ai",
}

const notice = { title: "안내", purpose: "목적", items: "항목", recipient: "트레이너", retention: "30일", refusal: "거부", withdrawal: "철회" }
const consents = (sensitive: boolean, service = true) => ({
    consents: [["SERVICE", service], ["SENSITIVE", sensitive]].map(([purpose, granted]) => ({
        purpose, granted, available: true, reconsentRequired: false, version: "s1", grantedAt: null, withdrawnAt: null, notice,
    })),
})

/** Null means that the server refuses the meal. */
function storedKcal({ source, kcal, proteinG, carbsG, fatG }: Fields): number | null {
    const macros = [proteinG, carbsG, fatG] as (number | null)[]
    const [protein, carbs, fat] = macros.map((value) => value ?? 0)
    const calculated = macros.some((value) => value !== null) ? Math.round(protein * 4 + carbs * 4 + fat * 9) : null
    if (source === "ai") return calculated
    if (source === "db" && kcal !== null && (kcal as number) > 0) return kcal as number
    return (kcal as number | null) ?? calculated
}

dom.installDom()
const { screen, dialog, has, names, button, focused } = dom

let server: ReturnType<typeof sandboxServer>
let session: PersonaSession
let stored: Map<string | null, Fields[]>
let ids = 0
const onClosed = vi.fn()

const mine = ({ persona }: Pick<Sent, "persona">) => stored.get(persona) ?? []
function store(request: Sent): Reply {
    const created = (request.body as Fields[]).map((meal): Fields => ({ ...meal, id: `meal-${++ids}`, kcal: storedKcal(meal) }))
    const valid = created.every(({ foodName, amountRaw, kcal, source }) =>
        String(foodName).trim() !== "" && String(foodName).length <= 255 && String(amountRaw ?? "").length <= 50 &&
        kcal !== null && (kcal as number) <= 5000 && /^(manual|db|ai)$/.test(String(source)))
    if (!valid) return { status: 400 }
    stored.set(request.persona, [...mine(request), ...created])
    return { status: 201, body: created }
}
const summary = (request: Sent): Reply => {
    const date = request.call.split("date=")[1]
    return { body: { date, items: mine(request).filter(({ logDate }) => logDate === date) } }
}

beforeEach(() => {
    vi.useFakeTimers({ toFake: ["Date"], now: NOW })
    vi.stubEnv("NEXT_PUBLIC_BASE_URL", BASE)
    vi.stubEnv("NEXT_PUBLIC_API_BASE_URL", "")
    stored = new Map()
    server = sandboxServer()
    vi.stubGlobal("fetch", server.fetch)
    server.on(CONSENTS, { body: consents(true) })
    server.on(SAVE, store)
    server.on(SUMMARY, summary)
    onClosed.mockReset()
})
afterEach(async () => {
    await dom.unmount()
    vi.useRealTimers()
    vi.unstubAllEnvs()
    expect(onClosed).not.toHaveBeenCalled()
    // Saving never shares, and every request but the readiness check carried the persona.
    expect(calls().filter((call) => call.startsWith("POST /api/trainer/shares"))).toEqual([])
    expect(server.sent.filter(({ persona }) => persona === null).every(({ call }) => call === "GET /api/v1/ai/readiness")).toBe(true)
})

const calls = () => server.calls()
const saves = () => server.sent.filter(({ call }) => call === SAVE)
const reads = () => calls().filter((call) => call.startsWith(SUMMARY))
const lost = () => Promise.reject(new TypeError("network"))

/** Every request is checked first and most of them start only after the one before was shown. */
async function settle() {
    for (let round = 0; round < 4; round++) await dom.settle()
}
async function press(name: string, nth?: number) {
    await dom.press(name, nth)
    await settle()
}

function Tabs({ start }: { start: PersonaTab }) {
    const [tab, setTab] = useState(start)
    return <PersonaScreen session={session} tab={tab} onTab={setTab} />
}
/** A new session and a new screen, so nothing but the server remembers: what a reload of the page leaves. */
async function enter(persona: Persona, start: PersonaTab = "diet") {
    session?.close()
    session = openPersonaSession({ owner: dom.OWNER, persona, onClosed })
    await dom.mount(<Tabs start={start} />)
    await settle()
}
async function analyse(...items: unknown[]) {
    server.on(PARSE, { body: { items } })
    await dom.write("먹은 음식")
    await press("AI로 분석")
}

describe("who can save", () => {
    it("shows the trainer the analysis only, and asks for nothing of a member", async () => {
        await enter("TRAINER")
        await analyse(rice)
        expect(screen()).toContain("현미밥 316kcal")
        expect(screen()).toContain("이 화면에서는 결과를 저장하지 않아요.")
        expect(screen()).not.toContain("내 식단 기록")
        expect(names().filter((name) => name.includes("저장"))).toEqual([])
        expect(calls().filter((call) => /diet-logs|consents|trainer\/links/.test(call))).toEqual([])
    })

    it.each<[string, () => void, string]>([
        ["without a trainer", () => server.on(LINKS, { body: [] }), "트레이너와 연결된 회원만 저장할 수 있어요"],
        ["without the consent", () => server.on(CONSENTS, { body: consents(false) }), "민감정보 공유 동의가 먼저 필요해요"],
        ["whose consent is not listed", () => server.on(CONSENTS, { body: { consents: [] } }), "민감정보 공유 동의가 먼저 필요해요"],
        ["whose consent cannot be read", () => server.on(CONSENTS, { body: { consents: [{ purpose: "SENSITIVE", granted: "true" }] } }), "연결과 동의를 확인하지 못했어요"],
        ["whose links do not load", () => server.on(LINKS, { status: 500 }), "연결과 동의를 확인하지 못했어요"],
    ])("neither saves nor reads meals of a member %s, and still analyses", async (_name, arrange, title) => {
        arrange()
        await enter("MEMBER_1")
        await analyse(rice)
        expect(screen()).toContain("현미밥 316kcal")
        expect(screen()).toContain(title)
        expect(names().filter((name) => /저장/.test(name))).toEqual([])
        expect([saves(), reads()]).toEqual([[], []])
    })

    it("opens after the member agreed on the PT tab, without losing the analysis", async () => {
        let sensitive = false
        server.on(CONSENTS, () => ({ body: consents(sensitive) }))
        server.on("PUT /api/trainer/privacy/consents/SENSITIVE", () => {
            sensitive = true
            return { body: consents(true) }
        })
        await enter("MEMBER_1")
        await analyse(rice)
        expect(has("식단 저장")).toBe(false)
        await press("PT")
        await dom.check("위 내용을 확인했고 동의해요. (선택)")
        await press("민감정보 공유에 동의하기")
        expect(saves()).toEqual([])
        await press("식단")
        expect(has("식단 저장")).toBe(true)
        expect(saves()).toEqual([])
    })

    it("asks for the consent again right before the save", async () => {
        await enter("MEMBER_1")
        await analyse(rice)
        await press("식단 저장")
        server.on(CONSENTS, { body: consents(false) })
        await press("저장하기")
        expect(saves()).toEqual([])
        expect(focused()).toContain("저장하지 않았어요. 민감정보 공유 동의가 먼저 필요해요.")
        expect(has("식단 저장")).toBe(false)
    })
})

describe("a confirmed save", () => {
    it.each(["MEMBER_1", "MEMBER_2"] as const)("sends %s's meals once, after the confirmation, and shows what the server has", async (persona) => {
        await enter(persona)
        expect(screen()).toContain("12월 29일에 저장된 식단이 없어요.")
        await analyse(rice, water)
        await press("식단 저장")
        expect(dialog()).toContain("12월 29일 · 음식 2개")
        expect(dialog()).toContain("현미밥 점심 · 210g · 316kcal · 탄수화물 68g · 단백질 6.5g · 지방 1.5g")
        await press("닫기", 1)
        expect(dialog()).toBeNull()
        expect(saves()).toEqual([])

        await press("식단 저장")
        await press("저장하기")
        expect(saves().map(({ persona: sentAs, body }) => [sentAs, body])).toEqual([[persona, [RICE_REQUEST, WATER_REQUEST]]])
        // The persona is confirmed right before the write, and the list is read after it.
        const at = calls().indexOf(SAVE)
        expect(server.trail()[at - 1]).toBe(`${persona} GET /api/trainer/me`)
        expect(calls().slice(at)).toContain(`${SUMMARY}?date=${TODAY}`)
        expect(focused()).toContain("12월 29일 식단 ‘현미밥 외 1개’ 기록을 저장했어요. 공유되지는 않았어요.")
        expect(screen()).toContain("현미밥 점심 · 210g · 316kcal")
        expect(screen()).toContain("물 간식 · 200ml · 0kcal · 탄수화물 0g · 단백질 0g · 지방 0g")
        // The analysis is gone, so there is nothing left to save again.
        expect(names().filter((name) => /저장/.test(name))).toEqual([])
    })

    it("still shows the meal on another visit and after a reload, and never to the other member", async () => {
        await enter("MEMBER_1")
        await analyse(water)
        await press("식단 저장")
        await press("저장하기")
        const before = reads().length
        await press("연결")
        expect(screen()).not.toContain("내 식단 기록")
        await press("식단")
        expect(reads().length).toBe(before + 1)
        expect(screen()).toContain("물 간식 · 200ml · 0kcal")

        await enter("MEMBER_1")
        expect(screen()).toContain("물 간식 · 200ml · 0kcal")
        await enter("MEMBER_2")
        expect(screen()).toContain("저장된 식단이 없어요.")
        expect(screen()).not.toContain("200ml")
        expect(saves()).toHaveLength(1)
    })

    it.each(["ai", "db", "manual"])("keeps 200ml of water with 0 kcal and zero nutrients from the source %s", async (source) => {
        await enter("MEMBER_1")
        await analyse({ ...water, source })
        await press("식단 저장")
        const facts = "물 간식 · 200ml · 0kcal · 탄수화물 0g · 단백질 0g · 지방 0g"
        expect(dialog()).toContain(facts)
        await press("저장하기")
        expect(saves()[0].body).toMatchObject([{ amountG: null, amountRaw: "200ml", proteinG: 0, carbsG: 0, fatG: 0 }])
        expect(stored.get("MEMBER_1")).toMatchObject([{ kcal: 0, amountRaw: "200ml" }])
        expect(screen()).toContain(facts)
    })

    it("asks about the calories that will be stored, not the ones of the analysis", async () => {
        await enter("MEMBER_1")
        await analyse(pork)
        expect(screen()).toContain("제육볶음 520kcal · 단백질 31g")
        await press("식단 저장")
        expect(dialog()).toContain("제육볶음 점심 · 1그릇 · 124kcal · 단백질 31g")
        await press("저장하기")
        expect(screen()).toContain("제육볶음 점심 · 1그릇 · 124kcal · 단백질 31g")
    })

    it("saves for the chosen day, and for none to come", async () => {
        await enter("MEMBER_1")
        await analyse(rice)
        await dom.type("식단 날짜", "2026-12-30")
        await settle()
        expect(button("오늘 이후 날짜는 저장할 수 없어요").disabled).toBe(true)
        await dom.type("식단 날짜", "2026-12-28")
        await settle()
        await press("12월 28일 식단으로 저장")
        await press("저장하기")
        expect(saves()[0].body).toEqual([{ ...RICE_REQUEST, logDate: "2026-12-28" }])
        expect(calls().at(-1)).toBe(`${SUMMARY}?date=2026-12-28`)
        expect(screen()).toContain("현미밥 점심 · 210g · 316kcal")
    })
})

describe("broken values", () => {
    it("names a food it cannot save and sends only the others", async () => {
        await enter("MEMBER_1")
        await analyse(rice, { ...pork, protein_g: "31" }, { food_name: "모르는 음식", source: "ai" })
        await press("식단 저장")
        for (const line of ["제육볶음: 읽을 수 없는 값이 있어요", "모르는 음식: 영양 정보가 없어요"]) expect(dialog()).toContain(line)
        await press("저장하기")
        expect(saves()[0].body).toEqual([RICE_REQUEST])
    })

    it("has nothing to save when no food is valid", async () => {
        await enter("MEMBER_1")
        await analyse({ ...rice, kcal: -1 })
        expect(button("저장할 수 있는 음식이 없어요").disabled).toBe(true)
    })

    it.each<[string, unknown]>([
        ["no list", { items: null }],
        ["a food without a name", { items: [{ kcal: 100 }] }],
        ["a page", "<html></html>"],
    ])("offers no save for an answer with %s", async (_name, body) => {
        await enter("MEMBER_1")
        server.on(PARSE, { body })
        await dom.write("먹은 음식")
        await press("AI로 분석")
        expect(names().filter((name) => /저장/.test(name))).toEqual([])
        expect(saves()).toEqual([])
    })
})

describe("one request per confirmation", () => {
    it("sends one for two taps, and closes everything else until it is answered", async () => {
        const answer = deferred<void>()
        server.on(SAVE, async (request) => {
            await answer.promise
            return store(request)
        })
        await enter("MEMBER_1")
        await analyse(water)
        await press("식단 저장")
        const confirm = button("저장하기")
        await act(async () => {
            dom.click(confirm)
            dom.click(confirm)
        })
        await settle()
        expect(saves()).toHaveLength(1)
        expect([button("저장하기").disabled, button("닫기", 1).disabled]).toEqual([true, true])
        // The cross of the sheet does not close it either.
        await press("닫기", 0)
        expect(dialog()).not.toBeNull()
        answer.resolve()
        await settle()
        expect(saves()).toHaveLength(1)
        expect(stored.get("MEMBER_1")).toHaveLength(1)
    })

    it("ignores a tap that comes after the answer but before the screen has changed", async () => {
        const createMeals = vi.fn(async () => ["meal-1"])
        const api = {
            links: async () => [{ linkId: "l" }],
            consents: async () => consents(true).consents,
            createMeals,
        } as unknown as PtApi
        const shown: MealBook[] = []
        function Probe() {
            const book = useMealBook(api, () => {})
            useEffect(() => void shown.push(book))
            return null
        }
        await dom.mount(<Probe />)
        await act(async () => shown.at(-1)!.ask({ requests: [WATER_REQUEST as never], left: [] }))
        // The same handler twice: what a second tap finds while the old screen is still there.
        const { save } = shown.at(-1)!
        await act(async () => save())
        await act(async () => save())
        expect(createMeals).toHaveBeenCalledTimes(1)
    })

    it.each<[string, () => Reply | Promise<Reply>]>([
        ["the connection fails", lost],
        ["the server fails", () => ({ status: 500 })],
        ["a gateway gives up", () => ({ status: 504 })],
        ["the answer has no meal", () => ({ status: 201, body: [] })],
        ["the answer is a page", () => ({ status: 201, body: "<html></html>" })],
    ])("never sends a stored meal again when %s", async (_name, reply) => {
        server.on(SAVE, (request) => {
            store(request)
            return reply()
        })
        await enter("MEMBER_1")
        await analyse(water)
        await press("식단 저장")
        await press("저장하기")
        expect(focused()).toContain("12월 29일 식단 ‘물’ 기록이 저장됐는지 확인하지 못했어요.")
        // Closed for saving and for another paid analysis, also on another visit and after a refresh.
        const closed = () => {
            expect(names().filter((name) => /저장/.test(name))).toEqual([])
            expect(button("AI로 분석").disabled).toBe(true)
            expect(dom.input("식단 날짜").disabled).toBe(true)
            expect(has("목록에 있어요")).toBe(true)
        }
        closed()
        await press("연결")
        expect(has("목록에 있어요")).toBe(false)
        await press("식단")
        closed()
        await press("내 식단 기록 새로고침")
        closed()
        await press("목록에 있어요")
        expect(focused()).toBe("이미 저장된 식단이에요. 다시 저장하지 않았어요.")
        expect(names().filter((name) => /저장/.test(name))).toEqual([])
        expect(saves()).toHaveLength(1)
        expect(stored.get("MEMBER_1")).toHaveLength(1)
    })

    it("asks nothing about an uncertain save while the list cannot be read", async () => {
        server.on(SAVE, lost)
        await enter("MEMBER_1")
        await analyse(water)
        await press("식단 저장")
        server.on(SUMMARY, { status: 500 })
        await press("저장하기")
        expect(screen()).toContain("저장된 식단을 불러오지 못했어요")
        expect([has("목록에 있어요"), has("목록에 없어요"), has("식단 저장")]).toEqual([false, false, false])
        server.on(SUMMARY, summary)
        await press("다시 불러오기")
        expect(has("목록에 없어요")).toBe(true)
        expect(saves()).toHaveLength(1)
    })

    it("keeps an analysis that was not stored, and sends it only after another confirmation", async () => {
        server.on(SAVE, lost)
        await enter("MEMBER_1")
        await analyse(water)
        await press("식단 저장")
        await press("저장하기")
        const before = reads().length
        await press("목록에 없어요")
        expect(saves()).toHaveLength(1)
        // The first request can still arrive late, so the list is read once more.
        expect(reads().length).toBe(before + 1)
        server.on(SAVE, store)
        await press("식단 저장")
        expect(saves()).toHaveLength(1)
        await press("저장하기")
        expect(saves()).toHaveLength(2)
        expect(stored.get("MEMBER_1")).toHaveLength(1)
    })

    it.each([
        [400, "서버가 이 값을 받지 않았어요."],
        [429, "요청이 많아 저장되지 않았어요."],
    ])("keeps the analysis after a refusal with %d, and sends nothing by itself", async (status, text) => {
        server.on(SAVE, { status })
        await enter("MEMBER_1")
        await analyse(water)
        await press("식단 저장")
        await press("저장하기")
        expect(focused()).toContain(text)
        expect(saves()).toHaveLength(1)
        server.on(SAVE, store)
        await press("식단 저장")
        await press("저장하기")
        expect(stored.get("MEMBER_1")).toHaveLength(1)
    })

    it("says that a meal was saved even when the list then fails, and does not offer it again", async () => {
        await enter("MEMBER_1")
        await analyse(water)
        await press("식단 저장")
        server.on(SUMMARY, { status: 500 })
        await press("저장하기")
        expect(focused()).toContain("기록을 저장했어요.")
        expect(screen()).toContain("저장된 식단을 불러오지 못했어요")
        expect(names().filter((name) => /저장/.test(name))).toEqual([])
        server.on(SUMMARY, summary)
        await press("다시 불러오기")
        expect(screen()).toContain("물 간식 · 200ml · 0kcal")
        expect(saves()).toHaveLength(1)
    })
})

describe("the request for an analysis", () => {
    const review = (...items: unknown[]) => reviewMeals(parseDietAnswer({ items }).items, TODAY, "dinner")

    it("is the one of the quick log", () => {
        expect(review(rice, water).map(({ request }) => request)).toEqual([RICE_REQUEST, WATER_REQUEST])
        // Without a meal the one of the clock, and without an amount none.
        expect(review({ food_name: " 바나나 ", carbs_g: 27 })[0].request).toEqual({
            logDate: TODAY, mealType: "dinner", loggedAt: null, foodName: "바나나", amountG: null, amountRaw: null,
            proteinG: null, carbsG: 27, fatG: null, kcal: null, source: "ai",
        })
    })

    it.each<[string, Fields, string]>([
        ["a word for a number", { protein_g: "조금" }, "읽을 수 없는"],
        ["a negative number", { fat_g: -1 }, "읽을 수 없는"],
        ["a number as text", { amount: "210" }, "읽을 수 없는"],
        ["a list as unit", { unit: ["g"] }, "읽을 수 없는"],
        ["a number as source", { source: 1 }, "읽을 수 없는"],
        ["no nutrients of an estimate", { source: "ai", protein_g: null, carbs_g: null, fat_g: null }, "영양 정보가 없어요"],
        ["too many calories", { kcal: 5001 }, "범위"],
        ["too much protein", { protein_g: 1000.1 }, "범위"],
        ["too many grams", { amount: 5001 }, "범위"],
        ["a name that is too long", { food_name: "가".repeat(256) }, "범위"],
        ["a unit that is too long", { unit: "개".repeat(50) }, "범위"],
    ])("does not exist with %s", (_name, patch, problem) => {
        const [meal] = review({ ...rice, ...patch })
        expect(meal.request).toBeNull()
        expect(meal.problem).toContain(problem)
    })

    it("tells 0 from a missing value", () => {
        expect(requestFacts(WATER_REQUEST as never)).toBe("간식 · 200ml · 0kcal · 탄수화물 0g · 단백질 0g · 지방 0g")
        expect(mealFacts({ mealType: null, amountG: 30.25, kcal: 0, fatG: null })).toBe("기타 · 30.3g · 0kcal")
    })
})

describe("the answers about stored meals", () => {
    const meal = { id: "m1", foodName: "물", mealType: "snack", amountG: null, amountRaw: "200ml", kcal: 0, proteinG: 0, carbsG: 0, fatG: 0 }

    it("copies the agreed fields and keeps every 0", () => {
        expect(parseMeals({ date: TODAY, items: [{ ...meal, userId: "x" }] }, TODAY)).toEqual([meal])
    })

    it.each<[string, () => unknown]>([
        ["another day", () => parseMeals({ date: "2026-12-28", items: [] }, TODAY)],
        ["no list", () => parseMeals({ date: TODAY }, TODAY)],
        ["a meal without an id", () => parseMeals({ date: TODAY, items: [{ ...meal, id: null }] }, TODAY)],
        ["calories as text", () => parseMeals({ date: TODAY, items: [{ ...meal, kcal: "0" }] }, TODAY)],
        ["fewer meals than were sent", () => parseCreatedMeals([{ id: "m1" }], 2)],
        ["a stored meal without an id", () => parseCreatedMeals([{ id: "m1" }, {}], 2)],
    ])("refuses %s", (_name, read) => {
        expect(read).toThrow(/^\[Trainer Contract\] /)
    })
})
