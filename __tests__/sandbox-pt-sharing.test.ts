import { createElement } from "react"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import type { Persona } from "@/app/admin/sandbox/_lib/sandboxContract"
import { openPersonaSession, type PersonaSession } from "@/app/admin/sandbox/_lib/sandboxSession"
import { SandboxRequestError } from "@/app/admin/sandbox/_lib/sandboxTransport"
import PtExtension from "@/app/admin/sandbox/pt"
import * as dom from "./sandbox-pt-dom"
import { LINK_1, lost, MEAL, NOW, SandboxServer, TODAY, uuid, WORKOUT } from "./sandbox-pt-server"

/* The real screen, UI kit and persona session on React DOM. Only the server is a model, see sandbox-pt-server.ts. */

vi.mock("@/lib/axios/AxiosController", () => {
    throw new Error("the real account's HTTP client must not be loaded")
})
// What the integrator will do: ask `permits` for whatever the core list does not know.
vi.mock("@/app/admin/sandbox/_lib/sandboxContract", async (load) => {
    const actual = await load<typeof import("@/app/admin/sandbox/_lib/sandboxContract")>()
    const { permits } = await import("@/app/admin/sandbox/pt/allow")
    const isAllowed: typeof actual.isAllowed = (persona, method, path) =>
        actual.isAllowed(persona, method, path) || permits(method, path, persona)
    return { ...actual, isAllowed }
})

const { fetchSpy } = dom.installDom()
const { press, type, check, screen, dialog, has, names, button, focused } = dom

const SENSITIVE_BOX = "위 내용을 확인했고 동의해요. (선택)"
const LINK_BOX = "위 내용을 확인했고, 샌드박스 트레이너에게 제공하는 데 동의해요. (선택)"
const APPROVE_WORKOUT = "이 운동 기록 하나를 30일 동안 공유하는 데 동의해요."
const APPROVE_MEAL = "이 식단 하나를 30일 동안 공유하는 데 동의해요."

let server: SandboxServer
let session: PersonaSession
const onClosed = vi.fn()

beforeEach(() => {
    vi.useFakeTimers({ toFake: ["Date", "setInterval", "clearInterval"], now: NOW })
    server = new SandboxServer()
    onClosed.mockReset()
})
afterEach(async () => {
    await dom.unmount()
    vi.useRealTimers()
    expect(onClosed).not.toHaveBeenCalled()
    expect(fetchSpy).not.toHaveBeenCalled()
})

async function enter(persona: Persona) {
    session?.close()
    session = openPersonaSession({ owner: dom.OWNER, persona, onClosed, send: server.send })
    await dom.mount(createElement(PtExtension, { session, persona }))
}
async function enterTrainer(member = "회원 하나") {
    await enter("TRAINER")
    await press(member)
}

const consented = () => {
    server.consents.MEMBER_1.sensitive = true
    server.shareConsent.add(LINK_1)
}
async function shareWorkout() {
    await press("12월 28일 미리보기")
    await check(APPROVE_WORKOUT)
    await press("이 항목 공유하기")
}
const writes = () => server.sent().filter(({ method }) => method !== "GET")
const refuse = (status: number, code?: string) => new SandboxRequestError("ERR_BAD_RESPONSE", { status, data: { code } })

describe("sharing by choice", () => {
    it("takes two consents and one approval per record before the trainer sees anything", async () => {
        await enterTrainer()
        expect(screen()).toContain("직접 골라 승인한 운동·식단 기록만 여기에 보여요. 아직 없어요.")

        await enter("MEMBER_1")
        expect(screen()).toContain("1단계 · 민감정보 공유 동의")
        expect(has("12월 28일 미리보기")).toBe(false)
        expect(button("민감정보 공유에 동의하기").disabled).toBe(true)
        await check(SENSITIVE_BOX)
        await press("민감정보 공유에 동의하기")

        expect(button("동의하고 기록 고르기").disabled).toBe(true)
        expect(server.shareConsent.size).toBe(0)
        await check(LINK_BOX)
        await press("동의하고 기록 고르기")
        expect(focused()).toBe("동의했어요. 아직 공유된 기록은 없어요. 아래에서 하나씩 골라 주세요.")
        expect(screen()).toContain("지금 트레이너에게 보이는 기록이 없어요.")
        expect(server.shares).toEqual([])

        await press("12월 28일 미리보기")
        expect(dialog()).toContain("스쿼트")
        expect(dialog()).toContain("60kg · 8회 · 휴식 90초")
        expect(screen()).not.toContain("트레이너 트레이너")
        expect(button("이 항목 공유하기").disabled).toBe(true)
        expect(server.shares).toEqual([])
        await check(APPROVE_WORKOUT)
        await press("이 항목 공유하기")
        expect(focused()).toBe("운동 기록을 공유했어요. 샌드박스 트레이너님이 1월 28일까지 볼 수 있어요.")
        expect(has("12월 28일 공유 중")).toBe(true)

        await press("식단")
        await press("현미밥 미리보기")
        await check(APPROVE_MEAL)
        await press("이 항목 공유하기")
        expect(server.shares.map(({ itemId }) => itemId)).toEqual([WORKOUT, MEAL])

        await enterTrainer()
        expect(has("운동 기록 · 12월 28일 보기")).toBe(true)
        expect(screen()).not.toContain("스쿼트")
        await press("운동 기록 · 12월 28일 보기")
        expect(dialog()).toContain("스쿼트")
        expect(dialog()).toContain("60kg · 8회 · 휴식 90초")
        expect(server.sent("GET").at(-1)!.path).toBe(
            `/api/trainer/shares/received/${LINK_1}/${server.shares[0].shareId}`,
        )
        expect(screen()).not.toContain("비공개 메모")
        await press("닫기")
        await press("식단 · 12월 29일 보기")
        expect(dialog()).toContain("현미밥")

        // The other member shared nothing.
        await enterTrainer("회원 둘")
        expect(screen()).toContain("아직 없어요.")
    })

    it("approves exactly what the preview showed", async () => {
        consented()
        await enter("MEMBER_1")
        await press("12월 28일 미리보기")
        ;(server.workouts[0].sets as { reps: number }[])[0].reps = 12
        await check(APPROVE_WORKOUT)
        await press("이 항목 공유하기")
        expect(dialog()).toBeNull()
        expect(focused()).toContain("미리보기를 연 뒤 기록이 바뀌었어요.")
        expect(server.shares).toEqual([])

        await press("12월 28일 미리보기")
        expect(dialog()).toContain("12회")
        // The earlier tick does not count for another preview.
        expect(button("이 항목 공유하기").disabled).toBe(true)
    })

    it("sends nothing when the preview is only closed", async () => {
        consented()
        await enter("MEMBER_1")
        await press("12월 28일 미리보기")
        await check(APPROVE_WORKOUT)
        await press("닫기")
        expect(server.sent().some(({ method, path }) => method === "POST" && path === "/api/trainer/shares")).toBe(false)
        expect(server.shares).toEqual([])
    })

    it("asks to look first when the answer to an approval was lost", async () => {
        consented()
        await enter("MEMBER_1")
        server.intercept = (request, handle) => {
            const answer = handle()
            if (request.method === "POST" && request.path === "/api/trainer/shares") throw lost()
            return answer
        }
        await shareWorkout()
        expect(focused()).toContain("이미 공유됐을 수 있으니")
        expect(has("12월 28일 공유 중")).toBe(true)
    })
})

describe("taking it back", () => {
    beforeEach(async () => {
        consented()
        await enter("MEMBER_1")
        await shareWorkout()
    })

    it("stops one share, and the trainer can no longer open it", async () => {
        await enterTrainer()
        const other = openPersonaSession({ owner: dom.OWNER, persona: "MEMBER_1", onClosed, send: server.send })
        await other.call("DELETE", `/api/trainer/shares/${server.shares[0].shareId}`, () => null)
        await press("운동 기록 · 12월 28일 보기")
        expect(dialog()).toBeNull()
        expect(focused()).toBe("이 기록의 공유가 끝났어요.")
        expect(screen()).not.toContain("스쿼트")
        expect(has("운동 기록 · 12월 28일 보기")).toBe(false)
    })

    it("stops one share from the member's list", async () => {
        await press("공유 멈추기")
        expect(focused()).toBe("운동 기록 공유를 멈췄어요. 트레이너에게 더는 보이지 않아요.")
        expect(server.shares).toEqual([])
        expect(has("12월 28일 미리보기")).toBe(true)
        await enterTrainer()
        expect(screen()).toContain("아직 없어요.")
    })

    it("does not claim a stop it could not confirm", async () => {
        server.intercept = (request, handle) => {
            if (request.method === "DELETE") throw lost()
            return handle()
        }
        await press("공유 멈추기")
        expect(focused()).toContain("아직 트레이너에게 보일 수 있으니")
        expect(screen()).toContain("운동 기록 공유 중")
    })

    it("withdraws the whole consent only after a question", async () => {
        await press("이 트레이너에 대한 제공 동의 철회")
        expect(dialog()).toContain("샌드박스 트레이너 · 공유 중인 기록 1개")
        expect(server.shareConsent.size).toBe(1)
        await press("동의 철회하기")
        expect(focused()).toBe("동의를 철회했어요. 공유하던 기록도 모두 끝났어요.")
        expect(server.shares).toEqual([])
        expect(has("동의하고 기록 고르기")).toBe(true)
        expect(screen()).not.toContain("스쿼트")
    })

    it.each([
        ["a stopped share", ["공유 멈추기"]],
        ["a withdrawn consent", ["이 트레이너에 대한 제공 동의 철회", "동의 철회하기"]],
    ])("takes %s off the screen before the list is read again", async (_, presses) => {
        let release = () => {}
        const held = new Promise<void>((resolve) => (release = resolve))
        let gone = false
        server.intercept = async (request, handle) => {
            if (gone && request.method === "GET") await held
            gone ||= request.method === "DELETE"
            return handle()
        }
        // Only a shared record shows its sets. The member's own list names the exercise too, and may stay.
        const sharedSets = "60kg · 8회"
        expect(screen()).toContain(sharedSets)
        for (const name of presses) await press(name)
        expect(server.shares).toEqual([])
        expect(screen()).not.toContain(sharedSets)
        release()
        await dom.settle()
        expect(screen()).not.toContain(sharedSets)
    })

    it("hides an ended share when its answer still arrives", async () => {
        await enterTrainer()
        server.shares[0].expiresAt = new Date(NOW - 1000).toISOString()
        server.intercept = (request, handle) =>
            request.path.endsWith(server.shares[0].shareId) ? { ...server.shares[0] } : handle()
        await press("운동 기록 · 12월 28일 보기")
        expect(dialog()).toBeNull()
        expect(focused()).toBe("이 기록의 공유가 끝났어요.")
    })
})

describe("when the consent on screen is out of date", () => {
    it("shows a changed notice again and does not count the old tick", async () => {
        server.consents.MEMBER_1.sensitive = true
        await enter("MEMBER_1")
        server.noticeVersion = "share-v2"
        await check(LINK_BOX)
        await press("동의하고 기록 고르기")
        expect(focused()).toBe("고지 내용이 바뀌었어요. 새 내용을 확인하고 다시 동의하세요.")
        expect(server.shareConsent.size).toBe(0)
        expect(button("동의하고 기록 고르기").disabled).toBe(true)
        await check(LINK_BOX)
        await press("동의하고 기록 고르기")
        expect(server.shareConsent.size).toBe(1)
    })

    it("goes back to the consent when it ended elsewhere", async () => {
        consented()
        await enter("MEMBER_1")
        server.shareConsent.clear()
        await press("12월 28일 미리보기")
        expect(dialog()).toBeNull()
        expect(focused()).toContain("제공하는 동의가 끝났어요.")
        expect(has("동의하고 기록 고르기")).toBe(true)
        expect(has("12월 28일 미리보기")).toBe(false)
    })

    it("does not offer the sensitive consent without the service consent", async () => {
        server.consents.MEMBER_1.service = false
        await enter("MEMBER_1")
        expect(screen()).toContain("트레이너 기능 이용 동의가 없어요.")
        expect(has("민감정보 공유에 동의하기")).toBe(false)
        expect(writes()).toEqual([])
    })

    it("reads the consents again after a refusal", async () => {
        await enter("MEMBER_1")
        server.intercept = (request, handle) => {
            if (request.method === "PUT") throw refuse(409)
            return handle()
        }
        await check(SENSITIVE_BOX)
        await press("민감정보 공유에 동의하기")
        expect(focused()).toContain("안내 내용이나 동의 상태가 바뀌었어요.")
        expect(server.consents.MEMBER_1.sensitive).toBe(false)
    })

    it("shows no shares when the state cannot be read", async () => {
        consented()
        await enter("MEMBER_1")
        await shareWorkout()
        server.intercept = (request, handle) => {
            if (request.path.endsWith("/consent")) throw refuse(500)
            return handle()
        }
        await press("기록 공유 새로고침")
        expect(screen()).toContain("공유 상태를 불러오지 못했어요")
        expect(screen()).not.toContain("스쿼트")
    })

    it("does not bring withdrawn shares back while it asks again", async () => {
        consented()
        await enter("MEMBER_1")
        await shareWorkout()
        let withdrawn = false
        server.intercept = (request, handle) => {
            const answer = handle()
            if (withdrawn && request.path.endsWith("/consent")) throw lost()
            if (request.method === "DELETE") withdrawn = true
            return answer
        }
        await press("이 트레이너에 대한 제공 동의 철회")
        await press("동의 철회하기")
        expect(screen()).toContain("공유 상태를 불러오지 못했어요")

        let release = () => {}
        const held = new Promise<void>((resolve) => (release = resolve))
        server.intercept = async (request, handle) => {
            if (request.path.endsWith("/consent")) await held
            return handle()
        }
        await press("다시 불러오기")
        expect(screen()).not.toContain("스쿼트")
        expect(screen()).not.toContain("공유 중")
        release()
        await dom.settle()
        expect(has("동의하고 기록 고르기")).toBe(true)
    })
})

describe("picking records", () => {
    beforeEach(consented)

    it("pages through workouts and never invents one", async () => {
        server.workouts = Array.from({ length: 12 }, (_, i) => ({
            id: uuid(),
            workoutDate: `2026-11-${String(30 - i).padStart(2, "0")}`,
            sets: [],
        }))
        await enter("MEMBER_1")
        expect(has("11월 30일 미리보기")).toBe(true)
        expect(has("11월 20일 미리보기")).toBe(false)
        expect(button("최근 기록").disabled).toBe(true)
        await press("이전 기록")
        expect(has("11월 20일 미리보기")).toBe(true)
        expect(has("11월 30일 미리보기")).toBe(false)
        expect(button("이전 기록").disabled).toBe(true)
        await press("최근 기록")
        expect(has("11월 30일 미리보기")).toBe(true)
    })

    it("says that a record has to exist first", async () => {
        server.workouts = []
        server.meals = []
        await enter("MEMBER_1")
        expect(screen()).toContain("운동 기록이 없어요. ‘운동 직접 기록하기’로 먼저 저장해 주세요.")
        await press("식단")
        expect(screen()).toContain("이 날짜에 식단 기록이 없어요.")
        expect(writes()).toEqual([])
    })

    it("asks for the chosen day only", async () => {
        server.meals.push({ id: uuid(), date: "2026-12-20", foodName: "김밥", mealType: null, kcal: 400 })
        await enter("MEMBER_1")
        await press("식단")
        expect(has("김밥 미리보기")).toBe(false)
        await type("식단 날짜", "2026-12-20")
        expect(has("김밥 미리보기")).toBe(true)
        expect(has("현미밥 미리보기")).toBe(false)
        const asked = server.sent().filter(({ path }) => path.startsWith("/api/diet-logs"))
        expect(asked.map(({ path }) => path.split("date=")[1])).toEqual([TODAY, "2026-12-20"])
    })

    it("explains a record that is gone", async () => {
        await enter("MEMBER_1")
        server.workouts = []
        await press("12월 28일 미리보기")
        expect(dialog()).toBeNull()
        expect(focused()).toContain("기록이나 연결을 찾지 못했어요.")
        expect(has("12월 28일 미리보기")).toBe(false)
        expect(screen()).toContain("운동 기록이 없어요.")
    })

    it("reads the records again on refresh and keeps the chosen kind and day", async () => {
        await enter("MEMBER_1")
        await press("식단")
        await type("식단 날짜", "2026-12-20")
        server.meals.push({ id: uuid(), date: "2026-12-20", foodName: "김밥", mealType: null, kcal: 400 })
        expect(has("김밥 미리보기")).toBe(false)
        await press("기록 공유 새로고침")
        expect(has("김밥 미리보기")).toBe(true)
        expect(dom.input("식단 날짜").value).toBe("2026-12-20")
    })
})

describe("writing the first record", () => {
    const NEW_WORKOUT = "12월 29일 미리보기"
    const NEW_MEAL = "김밥 미리보기"
    const posts = (path: string) => server.sent("POST").filter((request) => request.path === path)

    beforeEach(async () => {
        consented()
        server.workouts = []
        server.meals = []
        await enter("MEMBER_1")
    })

    async function fillWorkout() {
        if (!has("운동 저장")) await press("운동 직접 기록하기")
        await type("운동 찾기", "스쿼트")
        await press("스쿼트Squat")
        await type("세트 수", "2")
        await type("세트당 횟수", "10")
        await type("무게(선택)", "62.5")
        await type("운동 시간", "45")
    }
    async function fillMeal() {
        await press("식단")
        await press("식단 직접 기록하기")
        await type("음식 이름", "김밥")
        await press("점심")
        await type("칼로리", "420")
    }
    /** The server stores what it gets, or not, and its answer never arrives. */
    const loseAnswer = (path: string, stored: boolean) => {
        server.intercept = (request, handle) => {
            if (request.method !== "POST" || request.path !== path) return handle()
            if (stored) handle()
            throw lost()
        }
    }

    it("saves a workout from an empty list, and shares it only by the normal choice", async () => {
        await fillWorkout()
        expect(writes()).toEqual([])
        await press("운동 저장")

        const set = {
            exerciseOrder: 1,
            exerciseId: "1",
            exerciseNameSnapshot: "스쿼트",
            setType: "working",
            trackingMode: "weightReps",
            weightKg: 62.5,
            reps: 10,
            rir: null,
            rpe: null,
            isFailure: false,
            restSec: 0,
        }
        expect(writes().map(({ method, path, persona, body }) => ({ method, path, persona, body }))).toEqual([
            {
                method: "POST",
                path: "/api/workouts",
                persona: "MEMBER_1",
                body: {
                    workoutDate: TODAY,
                    splitLabel: "스쿼트",
                    sourceRoutineFinalId: null,
                    timeAvailableMin: 45,
                    durationMin: 45,
                    readinessLevel: "normal",
                    currentPainAreas: [],
                    currentDoms: [],
                    unavailableEquipment: [],
                    sets: [
                        { ...set, setIndex: 1 },
                        { ...set, setIndex: 2 },
                    ],
                },
            },
        ])
        expect(focused()).toContain("12월 29일 운동 ‘스쿼트’ 기록을 저장했어요. 아직 공유되지 않았어요.")
        expect(screen()).toContain("스쿼트 · 2세트")
        expect(screen()).toContain("지금 트레이너에게 보이는 기록이 없어요.")
        expect(server.shares).toEqual([])

        await press(NEW_WORKOUT)
        expect(dialog()).toContain("62.5kg · 10회")
        await check(APPROVE_WORKOUT)
        await press("이 항목 공유하기")
        await enterTrainer()
        await press("운동 기록 · 12월 29일 보기")
        // The server takes the name from the catalog, by the number that was sent.
        expect(dialog()).toContain("스쿼트")
        expect(dialog()).toContain("62.5kg · 10회")
    })

    it("saves a meal from an empty list, shows its day, and shares it only by the normal choice", async () => {
        await fillMeal()
        await type("먹은 날", "2026-12-27")
        await type("먹은 양(선택)", "230.5")
        expect(writes()).toEqual([])
        await press("식단 저장")

        expect(writes().map(({ method, path, body }) => ({ method, path, body }))).toEqual([
            {
                method: "POST",
                path: "/api/diet-logs",
                body: [
                    {
                        logDate: "2026-12-27",
                        mealType: "lunch",
                        loggedAt: null,
                        foodName: "김밥",
                        amountG: 230.5,
                        amountRaw: null,
                        kcal: 420,
                        proteinG: null,
                        carbsG: null,
                        fatG: null,
                        source: "manual",
                    },
                ],
            },
        ])
        expect(focused()).toContain("12월 27일 식단 ‘김밥’ 기록을 저장했어요.")
        expect(dom.input("식단 날짜").value).toBe("2026-12-27")
        expect(server.shares).toEqual([])

        await press(NEW_MEAL)
        await check(APPROVE_MEAL)
        await press("이 항목 공유하기")
        await enterTrainer()
        await press("식단 · 12월 27일 보기")
        expect(dialog()).toContain("김밥")
    })

    it("starts empty again for the next record, and tells two of one day apart", async () => {
        await fillWorkout()
        await press("운동 저장")
        await press("운동 직접 기록하기")
        expect(["세트 수", "세트당 횟수", "무게(선택)", "운동 시간"].map((name) => dom.input(name).value)).toEqual(["", "", "", ""])
        await type("운동 찾기", "bench")
        expect(screen()).toContain("2개를 찾았어요.")
        await press("벤치프레스Bench Press")
        await type("세트 수", "1")
        await type("세트당 횟수", "5")
        await type("운동 시간", "10")
        await press("운동 저장")
        expect(has("12월 29일 스쿼트 · 2세트 미리보기")).toBe(true)
        expect(has("12월 29일 벤치프레스 · 1세트 미리보기")).toBe(true)
    })

    it("sends nothing until every field is right, and says which one is not", async () => {
        await press("운동 직접 기록하기")
        expect(screen()).not.toContain("운동을 검색해서 골라 주세요.")
        await press("운동 저장")
        expect(screen()).toContain("운동을 검색해서 골라 주세요.")
        await fillWorkout()
        await type("세트당 횟수", "51")
        await press("운동 저장")
        expect(screen()).toContain("1부터 50까지 숫자로 입력해 주세요.")
        await type("세트당 횟수", "10")
        await type("운동한 날", "2026-12-30")
        await press("운동 저장")
        expect(screen()).toContain("오늘 이후 날짜는 저장할 수 없어요.")

        await press("식단")
        await press("식단 저장")
        expect(screen()).toContain("음식 이름을 입력해 주세요.")
        expect(screen()).toContain("칼로리나 탄수화물·단백질·지방 중 하나는 입력해 주세요.")
        expect(writes()).toEqual([])
    })

    it("sends one request for two presses in a row", async () => {
        await fillMeal()
        let release = () => {}
        const held = new Promise<void>((resolve) => (release = resolve))
        server.intercept = async (request, handle) => {
            if (request.method === "POST") await held
            return handle()
        }
        await press("식단 저장")
        expect(button("식단 저장").disabled).toBe(true)
        await expect(press("식단 저장")).rejects.toThrow("is disabled")
        release()
        await dom.settle()
        expect(posts("/api/diet-logs")).toHaveLength(1)
        expect(server.meals).toHaveLength(1)
    })

    it("never sends a stored record again when its answer was lost", async () => {
        await fillWorkout()
        loseAnswer("/api/workouts", true)
        await press("운동 저장")
        expect(focused()).toContain("12월 29일 운동 ‘스쿼트’ 기록이 저장됐는지 확인하지 못했어요.")
        expect(has(NEW_WORKOUT)).toBe(true)
        expect(has("운동 저장")).toBe(false)
        expect(has("운동 직접 기록하기")).toBe(false)

        await press("목록에 있어요")
        expect(focused()).toBe("이미 저장된 기록이에요. 다시 저장하지 않았어요.")
        expect(posts("/api/workouts")).toHaveLength(1)
        expect(server.workouts).toHaveLength(1)
        await press("운동 직접 기록하기")
        expect(dom.input("세트 수").value).toBe("")
    })

    it("keeps what was typed when nothing was stored, and sends it only by another press", async () => {
        await fillMeal()
        loseAnswer("/api/diet-logs", false)
        await press("식단 저장")
        await press("목록에 없어요")
        expect(focused()).toContain("입력한 내용은 그대로 있어요.")
        expect(posts("/api/diet-logs")).toHaveLength(1)
        expect(dom.input("음식 이름").value).toBe("김밥")

        server.intercept = null
        await press("식단 저장")
        expect(posts("/api/diet-logs")).toHaveLength(2)
        expect(server.meals).toHaveLength(1)
        expect(has(NEW_MEAL)).toBe(true)
    })

    it.each<[string, () => unknown]>([
        ["an answer without a record", () => []],
        ["an empty answer", () => null],
        ["a server error", () => { throw refuse(500) }],
        ["a gateway timeout", () => { throw refuse(504) }],
    ])("treats %s as uncertain", async (_, reply) => {
        await fillMeal()
        server.intercept = (request, handle) => {
            const answer = handle()
            return request.method === "POST" ? reply() : answer
        }
        await press("식단 저장")
        expect(has("식단 저장")).toBe(false)
        expect(has("목록에 있어요")).toBe(true)
        expect(posts("/api/diet-logs")).toHaveLength(1)
    })

    it("stays locked through another kind, another day, a refresh and a failed load", async () => {
        await fillMeal()
        loseAnswer("/api/diet-logs", true)
        await press("식단 저장")
        const locked = () => {
            expect(names().filter((name) => /저장$|기록하기$/.test(name))).toEqual([])
            expect(screen()).toContain("저장됐는지 확인하지 못했어요.")
        }
        await press("운동 기록")
        locked()
        // The question belongs to the list the record would be in.
        expect(has("목록에 없어요")).toBe(false)
        await press("확인할 목록 보기")
        expect(has("목록에 없어요")).toBe(true)
        await type("식단 날짜", "2026-12-20")
        locked()
        expect(has("목록에 없어요")).toBe(false)

        server.intercept = (request, handle) => {
            if (request.path.endsWith("/consent") || request.path.includes("/api/diet-logs")) throw lost()
            return handle()
        }
        await press("기록 공유 새로고침")
        expect(has("확인할 목록 보기")).toBe(false)
        server.intercept = (request, handle) => {
            if (request.path.includes("/api/diet-logs")) throw lost()
            return handle()
        }
        await press("다시 불러오기")
        locked()
        await press("확인할 목록 보기")
        // Without a list there is nothing to check, so there is no answer to give.
        expect(has("목록에 있어요")).toBe(false)
        expect(has("목록에 없어요")).toBe(false)
        server.intercept = null
        await press("다시 불러오기")
        locked()
        await press("목록에 있어요")
        expect(posts("/api/diet-logs")).toHaveLength(1)
        expect(server.meals).toHaveLength(1)
    })

    it("asks to look at every page an older workout can be on", async () => {
        server.workouts = Array.from({ length: 11 }, () => ({ id: uuid(), workoutDate: "2026-12-28", sets: [] }))
        await fillWorkout()
        await type("운동한 날", "2026-12-28")
        loseAnswer("/api/workouts", true)
        await press("운동 저장")
        expect(screen()).toContain("12월 28일 기록이 더 있을 수 있어요.")
        expect(button("목록에 없어요").disabled).toBe(true)
        await press("이전 기록")
        expect(button("목록에 없어요").disabled).toBe(false)
        expect(screen()).toContain("스쿼트 · 2세트")
        // The day of a workout is not the day of the meals on screen.
        await press("식단")
        expect(dom.input("식단 날짜").value).toBe(TODAY)
    })

    it.each([
        [400, "입력한 값을 확인한 뒤 다시 저장해 주세요."],
        [429, "잠시 뒤 다시 저장해 주세요."],
    ])("keeps what was typed after a refusal with %d, and allows another try", async (status, text) => {
        await fillMeal()
        server.intercept = (request, handle) => {
            if (request.method === "POST") throw refuse(status)
            return handle()
        }
        await press("식단 저장")
        expect(focused()).toContain("저장되지 않았어요.")
        expect(focused()).toContain(text)
        expect(dom.input("음식 이름").value).toBe("김밥")
        expect(posts("/api/diet-logs")).toHaveLength(1)
        server.intercept = null
        await press("식단 저장")
        expect(server.meals).toHaveLength(1)
        expect(has(NEW_MEAL)).toBe(true)
    })

    it("offers only catalog exercises, and keeps the records when the catalog fails", async () => {
        await press("운동 직접 기록하기")
        await type("운동 찾기", "없는 운동")
        expect(screen()).toContain("찾는 운동이 없어요.")
        await press("운동 직접 기록하기")
        server.intercept = (request, handle) => {
            if (request.path === "/api/exercises/catalog") throw refuse(500)
            return handle()
        }
        await press("운동 직접 기록하기")
        expect(screen()).toContain("운동 목록을 불러오지 못했어요")
        expect(screen()).toContain("운동 기록이 없어요.")
        server.intercept = null
        await press("다시 불러오기")
        await fillWorkout()
        await press("운동 저장")
        expect(has(NEW_WORKOUT)).toBe(true)
    })

    it("does not offer it to the trainer", async () => {
        await enterTrainer()
        expect(names().filter((name) => name.includes("직접 기록"))).toEqual([])
    })
})

it("has no link that leaves the sandbox, whatever is still missing", async () => {
    await enter("MEMBER_1")
    expect(dom.all("A")).toEqual([])
    server.consents.MEMBER_1.sensitive = true
    await enter("MEMBER_1")
    expect(dom.all("A")).toEqual([])
    server.shareConsent.add(LINK_1)
    await enter("MEMBER_1")
    await shareWorkout()
    expect(dom.all("A")).toEqual([])
    await enterTrainer()
    await press("운동 기록 · 12월 28일 보기")
    expect(dom.all("A")).toEqual([])
})
