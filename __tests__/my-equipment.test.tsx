import type { ReactNode } from "react"
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest"
import MyPageContent from "@/app/my/MyPageContent"
import equipmentApi from "@/app/my/equipment/equipmentApi"
import type { Equipment, EquipmentWrite } from "@/app/my/equipment/equipmentModel"
import EquipmentPage from "@/app/my/equipment/page"
import { useSettingsStore } from "@/store/settingsStore"
import {
    bodiesOf,
    button,
    buttons,
    countOf,
    held,
    inTurn,
    installDom,
    local,
    ME,
    mount,
    press,
    resetServer,
    sent,
    server,
    settle,
    status,
    text,
    timeout,
    TOKEN,
    typeInto,
    unmount,
} from "./flow-harness"

/* The equipment page with the real axios instance and React DOM against a small server in memory. All data is synthetic. */

const nav = vi.hoisted(() => ({ push: vi.fn(), back: vi.fn(), replace: vi.fn(), search: "" }))
const toast = vi.hoisted(() => Object.assign(vi.fn(), { success: vi.fn(), error: vi.fn(), warning: vi.fn(), info: vi.fn() }))
const auth = vi.hoisted(() => ({
    token: null as string | null,
    isLoading: false,
    user: { email: "me@example.invalid", role: "ROLE_USER" },
    logout: vi.fn(),
}))
vi.mock("next/navigation", () => ({ useRouter: () => nav, useSearchParams: () => new URLSearchParams(nav.search), usePathname: () => "/my" }))
vi.mock("next/image", () => ({ default: () => null }))
vi.mock("next/link", () => ({ default: ({ href, children }: { href: string; children: ReactNode }) => <a href={href}>{children}{`[${href}]`}</a> }))
vi.mock("sonner", () => ({ toast }))
vi.mock("@/store/authStore", () => ({
    useAuthStore: Object.assign((selector: (state: typeof auth) => unknown) => selector(auth), { getState: () => auth }),
}))

const API = "/api/weight/equipment"
const LIST = `get ${API}`
const CREATE = `post ${API}`
const CATALOG = "get /api/exercises/catalog"
const put = (id: string) => `put ${API}/${id}`
const del = (id: string) => `delete ${API}/${id}`
const pick = (id: string) => `post ${API}/${id}/select`

const row = (id: string, patch: Partial<Equipment> = {}): Equipment => ({
    id,
    gymName: "합성짐 강남",
    alias: `${id} 머신`,
    exerciseId: "30",
    unitKg: 5,
    weightsKg: [5, 10, 15],
    selected: false,
    sharedWithTrainer: false,
    ...patch,
})

let rows: Equipment[]
let created: number
const writes = () => sent.filter((config) => config.method !== "get" && config.url?.startsWith("/api/weight"))
const bodyOf = (config: { data?: unknown }) => JSON.parse(String(config.data)) as EquipmentWrite

function store(saved: Equipment): Equipment {
    rows = [
        ...rows.filter((item) => item.id !== saved.id).map((item) => (saved.selected && item.exerciseId === saved.exerciseId ? { ...item, selected: false } : item)),
        saved,
    ]
    return saved
}

/** Answers for the rows there are now. A test replaces single ones. */
function serve(...items: Equipment[]) {
    rows = items
    server[LIST] = () => rows
    server[CREATE] = (config) => store({ selected: false, ...bodyOf(config), id: `new-${++created}` })
    for (const { id } of items) {
        server[put(id)] = (config) => {
            const before = rows.find((item) => item.id === id)!
            const body = bodyOf(config)
            return store({ selected: before.selected && before.exerciseId === body.exerciseId, ...body, id })
        }
        server[pick(id)] = () => store({ ...rows.find((item) => item.id === id)!, selected: true })
        server[del(id)] = () => {
            rows = rows.filter((item) => item.id !== id)
            return ""
        }
    }
}

const open = () => mount(<EquipmentPage />)

beforeAll(installDom)
afterAll(() => vi.unstubAllGlobals())
beforeEach(() => {
    resetServer()
    auth.token = TOKEN
    nav.search = ""
    created = 0
    useSettingsStore.setState({ weightUnit: "kg" })
    server[CATALOG] = () => [
        { id: 30, nameKr: "벤치프레스", nameEn: "Bench Press", primaryMuscle: "chest", equipment: "BARBELL" },
        { id: "98", nameKr: "스쿼트", nameEn: "Back Squat", primaryMuscle: "quadriceps", equipment: "BARBELL" },
    ]
    serve()
})
afterEach(async () => {
    await unmount()
    // Gym names say where someone trains: they are neither stored on the device nor logged.
    expect(JSON.stringify([...local])).not.toContain("합성짐")
    expect(JSON.stringify(vi.mocked(console.error).mock.calls)).not.toContain("합성짐")
    vi.unstubAllEnvs()
    vi.restoreAllMocks()
    vi.clearAllMocks()
})

async function fillNew() {
    await typeInto("헬스장 이름", " 합성짐 강남 ")
    await press("운동 고르기")
    await press("벤치프레스가슴 · 바벨")
    await typeInto("장비 별명", "창가 머신")
    await typeInto("시작 중량", "10")
    await typeInto("끝 중량", "30")
    await typeInto("간격", "10")
    await press("한 번에 넣기")
}
const NEW_BODY = {
    gymName: "합성짐 강남",
    alias: "창가 머신",
    exerciseId: "30",
    unitKg: 10,
    weightsKg: [10, 20, 30],
    selected: true,
    sharedWithTrainer: false,
}

describe("the way there", () => {
    it.each<[string, unknown]>([
        ["loading", held().answer],
        ["failed", inTurn(status(500))],
    ])("is a link on the workout tab of my page, also while the settings are %s, and asks the server nothing", async (_name, answer) => {
        nav.search = "tab=workout"
        server["get /api/profile/me"] = answer as (typeof server)[string]
        await mount(<MyPageContent />)
        expect(countOf("get /api/profile/me")).toBeGreaterThan(0)
        expect(text()).toContain("내 헬스장 장비")
        expect(text()).toContain("[/my/equipment]")
        expect(sent.filter((config) => config.url?.startsWith("/api/weight"))).toEqual([])
    })

    it("leads back to the workout settings", async () => {
        await open()
        expect(text()).toContain("[/my?tab=workout]")
    })
})

describe("the list", () => {
    it("starts empty, without examples, and offers the first registration", async () => {
        await open()
        expect(text()).toContain("등록한 장비가 없어요")
        await press("첫 장비 등록하기")
        expect(text()).not.toMatch(/\d+kg/)
        expect(writes()).toEqual([])
    })

    it("shows each exercise with its equipment, the one in use, weights and sharing", async () => {
        serve(row("a", { selected: true }), row("b", { gymName: "합성짐 판교", sharedWithTrainer: true }), row("c", { exerciseId: "98", weightsKg: [20, 40] }))
        await open()
        for (const fact of ["벤치프레스", "스쿼트", "5–15kg · 3개 · 5kg 단위", "20–40kg · 2개", "사용 중", "트레이너와 공유 중"]) expect(text()).toContain(fact)
        expect(buttons("a 머신 사용하기")).toHaveLength(0)
        expect(buttons("b 머신 사용하기")).toHaveLength(1)
    })

    it("can be narrowed to one gym", async () => {
        serve(row("a"), row("b", { gymName: "합성짐 판교" }))
        await open()
        await press("합성짐 판교1")
        expect(text()).toContain("b 머신")
        expect(text()).not.toContain("a 머신")
        await press("전체 2")
        expect(text()).toContain("a 머신")
    })

    it("uses the member's weight unit", async () => {
        useSettingsStore.setState({ weightUnit: "lbs" })
        serve(row("a", { weightsKg: [2.27, 4.54], unitKg: 2.27 }))
        await open()
        expect(text()).toContain("5–10lbs · 2개 · 5lbs 단위")
    })

    it.each<[string, unknown]>([
        ["403, as for sandbox members", status(403)],
        ["404", status(404)],
        ["500", status(500)],
        ["a lost connection", timeout()],
        ["a page instead of a list", "<html></html>"],
        ["an envelope", { data: [] }],
    ])("does not look empty after %s, and says that workouts go on", async (_name, answer) => {
        server[LIST] = inTurn(answer, [])
        await open()
        expect(text()).toContain("장비 목록을 불러오지 못했어요")
        expect(text()).toContain("장비 목록 없이도 그대로 할 수 있어요")
        expect(text()).toContain("[/workout]")
        expect(text()).not.toContain("등록한 장비가 없어요")
        expect(buttons("장비 등록")).toHaveLength(0)
        await press("다시 불러오기")
        expect(text()).toContain("등록한 장비가 없어요")
        expect(countOf(LIST)).toBe(2)
    })

    it("stays usable without the exercise names", async () => {
        serve(row("a"))
        server[CATALOG] = inTurn(status(500), [{ id: "30", nameKr: "벤치프레스" }])
        await open()
        expect(text()).toContain("a 머신")
        expect(text()).toContain("운동 이름을 불러오지 못했어요")
        await press("운동 이름 다시 불러오기")
        expect(text()).toContain("벤치프레스")
    })
})

describe("registering", () => {
    it.each([["한 손 기준", "PER_HAND_KG"], ["보조 중량", "ASSIST_KG"]])("keeps the entered numbers for %s", async (label, unit) => {
        await open()
        await press("첫 장비 등록하기")
        await fillNew()
        await press(label)
        await press("장비 등록하기")
        expect(bodiesOf(CREATE)).toEqual([{ ...NEW_BODY, unit }])
    })

    it("sends exactly what was entered, once, and not shared", async () => {
        await open()
        await press("첫 장비 등록하기")
        await fillNew()
        const before = countOf(LIST)
        await press("장비 등록하기", 2)
        expect(bodiesOf(CREATE)).toEqual([NEW_BODY])
        expect(toast.success.mock.calls).toEqual([["장비를 등록했어요."]])
        // The list is read again, because only the server knows what is in use.
        expect(countOf(LIST)).toBe(before + 1)
        expect(text()).toContain("창가 머신")
        expect(buttons("장비 등록하기")).toHaveLength(0)
    })

    it("names what is missing and sends nothing", async () => {
        await open()
        await press("첫 장비 등록하기")
        await press("장비 등록하기")
        expect(text()).toContain("확인할 항목: 헬스장 이름, 운동, 장비 별명, 증량 단위")
        expect(writes()).toEqual([])
    })

    it("needs no list of weights, only the step", async () => {
        await open()
        await press("첫 장비 등록하기")
        await typeInto("헬스장 이름", "합성짐 강남")
        await press("운동 고르기")
        await press("벤치프레스가슴 · 바벨")
        await typeInto("장비 별명", "창가 머신")
        await typeInto("증량 단위", "2.5")
        await press("장비 등록하기")
        expect(bodiesOf(CREATE)).toEqual([{ ...NEW_BODY, unitKg: 2.5, weightsKg: [] }])
        expect(text()).toContain("중량 목록 없음 · 2.5kg 단위")
    })

    it("says that the limit is reached, not that the values are wrong", async () => {
        server[CREATE] = inTurn(status(409))
        await open()
        await press("첫 장비 등록하기")
        await fillNew()
        await press("장비 등록하기")
        expect(text()).toContain("장비는 200대까지 등록할 수 있으니")
        expect(countOf(CREATE)).toBe(1)
        expect(buttons("다시 등록")).toHaveLength(0)
    })

    it("does not drop a weight that was typed but not added", async () => {
        await open()
        await press("첫 장비 등록하기")
        await fillNew()
        await typeInto("중량 하나", "12.5")
        await press("장비 등록하기")
        expect(text()).toContain("적어 둔 중량이 아직 목록에 없어요")
        expect(writes()).toEqual([])
        await press("중량 하나 넣기")
        await press("20kg 빼기")
        await press("장비 등록하기")
        expect(bodiesOf(CREATE)).toEqual([{ ...NEW_BODY, weightsKg: [10, 12.5, 30] }])
    })

    it("converts what is printed in lbs", async () => {
        await open()
        await press("첫 장비 등록하기")
        await press("lbs")
        await fillNew()
        expect(buttons("30lbs 빼기")).toHaveLength(1)
        await press("장비 등록하기")
        expect(bodiesOf(CREATE)).toEqual([{ ...NEW_BODY, unitKg: 4.54, weightsKg: [4.54, 9.07, 13.61] }])
    })

    it("leaves the equipment in use alone unless the member says otherwise", async () => {
        serve(row("a", { selected: true }))
        await open()
        await press("장비 등록")
        await fillNew()
        await press("장비 등록하기")
        expect(bodiesOf(CREATE)).toEqual([{ ...NEW_BODY, selected: false }])

        await press("장비 등록")
        await fillNew()
        await press("이 운동에 사용하기")
        expect(text()).toContain("지금 사용 중인 장비 대신 이 장비를 써요")
        await press("장비 등록하기")
        expect(bodiesOf(CREATE)[1]).toEqual(NEW_BODY)
    })

    it("keeps everything that was typed when the server refuses it", async () => {
        server[CREATE] = inTurn(status(400), row("z"))
        await open()
        await press("첫 장비 등록하기")
        await fillNew()
        await press("장비 등록하기")
        expect(text()).toContain("저장하지 않았어요")
        await press("장비 등록하기")
        expect(bodiesOf(CREATE)).toEqual([NEW_BODY, NEW_BODY])
    })

    it("asks before it throws away what was typed", async () => {
        await open()
        await press("첫 장비 등록하기")
        await typeInto("장비 별명", "창가")
        await press("닫기")
        expect(text()).toContain("적은 내용이 사라져요")
        await press("계속 작성")
        await press("닫기")
        await press("저장하지 않고 닫기")
        expect(text()).toContain("등록한 장비가 없어요")
        expect(buttons("장비 등록하기")).toHaveLength(0)
    })

    it("keeps the form while an exercise is picked, also when the catalog has to be loaded again", async () => {
        server[CATALOG] = inTurn(status(500), [{ id: "30", nameKr: "벤치프레스" }])
        await open()
        await press("첫 장비 등록하기")
        await typeInto("장비 별명", "창가 머신")
        await press("운동 고르기")
        await press("다시 불러오기")
        await typeInto("운동 검색", "스쿼트")
        expect(text()).toContain("찾는 운동이 없어요")
        await typeInto("운동 검색", "벤치")
        await press("벤치프레스부위 미지정 · 장비 미지정")
        await press("장비 등록하기")
        expect(text()).toContain("확인할 항목: 헬스장 이름, 증량 단위")
    })
})

describe("a registration without an answer", () => {
    async function loseAnswer(answer: unknown = timeout()) {
        await open()
        await press("첫 장비 등록하기")
        await fillNew()
        server[CREATE] = inTurn(answer, row("again"))
        await press("장비 등록하기", 2)
        expect(countOf(CREATE)).toBe(1)
    }

    it("is found in the list and not sent again", async () => {
        await open()
        await press("첫 장비 등록하기")
        await fillNew()
        server[CREATE] = (config) => {
            store({ selected: false, ...bodyOf(config), id: "arrived" })
            throw timeout()
        }
        await press("장비 등록하기")
        expect(countOf(CREATE)).toBe(1)
        expect(toast.success.mock.calls).toEqual([["장비를 등록했어요."]])
        expect(text()).toContain("창가 머신")
        expect(text()).not.toContain("답을 받지 못했")
    })

    it.each<[string, unknown]>([
        ["a timeout", timeout()],
        ["502", status(502)],
        ["an answer that is no equipment", "<html></html>"],
    ])("is sent again only by the member, after the list was read (%s)", async (_name, answer) => {
        await loseAnswer(answer)
        expect(text()).toContain("아직 목록에 없어요")
        expect(document.activeElement?.getAttribute("aria-label")).toBe("장비 등록 확인")
        await settle()
        expect(countOf(CREATE)).toBe(1)
        await press("다시 등록", 2)
        expect(bodiesOf(CREATE)).toEqual([NEW_BODY, NEW_BODY])
        expect(text()).not.toContain("아직 목록에 없어요")
    })

    it("blocks every registration while the list cannot be read", async () => {
        serve(row("a", { exerciseId: "98" }))
        await open()
        await press("장비 등록")
        await fillNew()
        server[CREATE] = inTurn(timeout())
        server[LIST] = inTurn(status(500))
        await press("장비 등록하기")
        expect(text()).toContain("등록됐는지 확인이 필요해요")
        expect(button("장비 등록").disabled).toBe(true)
        expect(buttons("다시 등록")).toHaveLength(0)
        await press("목록 확인하기")
        expect(text()).toContain("목록을 불러오지 못했어요")
        expect(countOf(CREATE)).toBe(1)

        server[LIST] = () => rows
        await press("목록 확인하기")
        await press("등록하지 않기")
        expect(button("장비 등록").disabled).toBe(false)
        expect(countOf(CREATE)).toBe(1)
    })
})

describe("changing one", () => {
    it("starts from what the server has now: sharing that was turned off elsewhere stays off", async () => {
        serve(row("a", { selected: true, sharedWithTrainer: true }))
        await open()
        rows = [row("a", { selected: true, sharedWithTrainer: false })]
        await press("a 머신 수정")
        await typeInto("장비 별명", "새 이름")
        await press("수정 내용 저장", 2)
        // Without `selected`, which the server keeps by itself. Sent along, it could undo a choice made in the meantime.
        expect(bodiesOf(put("a"))).toEqual([
            { gymName: "합성짐 강남", alias: "새 이름", exerciseId: "30", unitKg: 5, weightsKg: [5, 10, 15], sharedWithTrainer: false },
        ])
        expect(text()).toContain("새 이름")
        expect(text()).toContain("사용 중")
        expect(text()).not.toContain("공유 중")
    })

    it("is no longer in use after it moved to another exercise, and says so first", async () => {
        serve(row("a", { selected: true }), row("c", { exerciseId: "98", selected: true }))
        await open()
        await press("a 머신 수정")
        await press("벤치프레스")
        await press("스쿼트앞 허벅지 · 바벨")
        expect(text()).toContain("따라가지 않아요")
        await press("수정 내용 저장")
        expect(bodiesOf(put("a"))).toMatchObject([{ exerciseId: "98" }])
        expect(buttons("a 머신 사용하기")).toHaveLength(1)
        expect(buttons("c 머신 사용하기")).toHaveLength(0)
    })

    it("does not touch weights that were stored more exactly than they are shown", async () => {
        useSettingsStore.setState({ weightUnit: "lbs" })
        serve(row("a", { weightsKg: [2.268, 4.536], unitKg: 2.268 }))
        await open()
        await press("a 머신 수정")
        await typeInto("장비 별명", "새 이름")
        await press("수정 내용 저장")
        expect(bodiesOf(put("a"))[0]).toMatchObject({ weightsKg: [2.268, 4.536], unitKg: 2.268 })
    })

    it("sends nothing when the current row cannot be read or is gone", async () => {
        serve(row("a"))
        await open()
        await press("a 머신 수정")
        server[LIST] = inTurn(timeout(), [])
        await press("수정 내용 저장")
        expect(text()).toContain("아무것도 바꾸지 않았어요")
        await press("수정 내용 저장")
        expect(text()).toContain("이미 삭제된 장비예요")
        expect(writes()).toEqual([])
    })

    it.each<[string, unknown]>([
        ["a timeout", timeout()],
        ["an answer that is no equipment", "<html></html>"],
        ["an answer about another one", row("b")],
    ])("does not claim a save it is not sure of (%s)", async (_name, answer) => {
        serve(row("a"))
        await open()
        await press("a 머신 수정")
        server[put("a")] = inTurn(answer)
        await press("수정 내용 저장")
        expect(text()).toContain("저장됐는지 확인하지 못했어요")
        expect(toast.success).not.toHaveBeenCalled()
        expect(countOf(put("a"))).toBe(1)
    })

    it("is used for its exercise instead of the one before", async () => {
        serve(row("a", { selected: true }), row("b"), row("c", { exerciseId: "98", selected: true }))
        await open()
        await press("b 머신 사용하기", 2)
        expect(writes().map((config) => [config.method, config.url, config.data])).toEqual([["post", `${API}/b/select`, undefined]])
        expect(buttons("a 머신 사용하기")).toHaveLength(1)
        expect(buttons("b 머신 사용하기")).toHaveLength(0)
        expect(buttons("c 머신 사용하기")).toHaveLength(0)
    })

    it("shows the server's choice when the answer to a selection was lost", async () => {
        serve(row("a", { selected: true }), row("b"))
        await open()
        server[pick("b")] = inTurn(timeout())
        await press("b 머신 사용하기")
        expect(toast.error).toHaveBeenCalledWith(expect.stringContaining("확인하지 못했어요"))
        expect(toast.success).not.toHaveBeenCalled()
        expect(countOf(pick("b"))).toBe(1)
        expect(buttons("b 머신 사용하기")).toHaveLength(1)
    })

    it("can be copied to another gym, never with its sharing", async () => {
        serve(row("a", { selected: true, sharedWithTrainer: true }))
        await open()
        await press("a 머신 더보기")
        await press("복사해서 새로 등록")
        await press("장비 등록하기")
        expect(text()).toContain("확인할 항목: 헬스장 이름")
        await typeInto("헬스장 이름", "합성짐 판교")
        await press("장비 등록하기")
        expect(bodiesOf(CREATE)).toEqual([
            { gymName: "합성짐 판교", alias: "a 머신", exerciseId: "30", unitKg: 5, weightsKg: [5, 10, 15], selected: false, sharedWithTrainer: false },
        ])
    })

    it("is on screen after it was copied or moved to another gym than the one shown", async () => {
        serve(row("a"), row("b", { exerciseId: "98" }))
        await open()
        await press("합성짐 강남2")
        await press("a 머신 더보기")
        await press("복사해서 새로 등록")
        await typeInto("헬스장 이름", "합성짐 판교")
        await press("장비 등록하기")
        expect(button("합성짐 판교1").getAttribute("aria-pressed")).toBe("true")
        expect(text()).toContain("a 머신")

        await press("합성짐 강남2")
        await press("b 머신 수정")
        await typeInto("헬스장 이름", "합성짐 역삼")
        await press("수정 내용 저장")
        expect(button("합성짐 역삼1").getAttribute("aria-pressed")).toBe("true")
        expect(text()).toContain("b 머신")
    })

    it("is deleted only after a question, and an already deleted one counts as done", async () => {
        serve(row("a", { selected: true }), row("b"))
        await open()
        await press("a 머신 더보기")
        await press("장비 삭제")
        expect(text()).toContain("이 장비를 삭제할까요?")
        expect(text()).toContain("지금 사용 중인 장비예요")
        expect(writes()).toEqual([])
        await press("삭제하기", 2)
        expect(countOf(del("a"))).toBe(1)
        expect(text()).not.toContain("a 머신")

        server[del("b")] = () => {
            rows = []
            throw status(404)
        }
        await press("b 머신 더보기")
        await press("장비 삭제")
        await press("삭제하기")
        expect(text()).toContain("등록한 장비가 없어요")
        expect(toast.success).toHaveBeenCalledTimes(2)
    })
})

describe("sharing with a trainer", () => {
    it("shows what will be seen and shares only after the member agrees", async () => {
        serve(row("a"))
        await open()
        await press("a 머신 더보기")
        await press("트레이너에게 공유")
        for (const fact of ["합성짐 강남", "a 머신", "벤치프레스", "5–15kg · 3개", "내가 다니는 곳", "나중에 새로 연결한 트레이너도", "자기 장비 목록에 복사할 수 있어요", "언제든 끌 수 있어요"]) expect(text()).toContain(fact)
        expect(writes()).toEqual([])
        await press("공유하기", 2)
        expect(bodiesOf(put("a"))).toEqual([{ gymName: "합성짐 강남", alias: "a 머신", exerciseId: "30", unitKg: 5, weightsKg: [5, 10, 15], sharedWithTrainer: true }])
        expect(text()).toContain("트레이너와 공유 중")
    })

    it("is turned off at once, without a question", async () => {
        serve(row("a", { sharedWithTrainer: true }))
        await open()
        await press("a 머신 더보기")
        await press("공유 끄기")
        expect(bodiesOf(put("a"))).toMatchObject([{ sharedWithTrainer: false }])
        expect(text()).not.toContain("공유 중")
        expect(toast.success.mock.calls).toEqual([["공유를 껐어요."]])
    })

    it.each<[string, unknown]>([
        ["the answer is lost", timeout()],
        ["the answer is no equipment", "<html></html>"],
        ["the server still says shared", row("a", { sharedWithTrainer: true })],
    ])("is not called off when %s", async (_name, answer) => {
        serve(row("a", { sharedWithTrainer: true }))
        await open()
        await press("a 머신 더보기")
        server[put("a")] = inTurn(answer)
        await press("공유 끄기")
        expect(text()).toContain("공유가 꺼졌는지 확인하지 못했어요")
        expect(toast.success).not.toHaveBeenCalled()
        expect(buttons("공유 끄기")).toHaveLength(1)
    })

    it("can only be turned off where the trainer screens are not available", async () => {
        vi.stubEnv("NEXT_PUBLIC_TRAINER_ENABLED", "")
        serve(row("a"), row("b", { sharedWithTrainer: true }))
        await open()
        await press("a 머신 더보기")
        expect(text()).not.toContain("트레이너에게 공유")
        await press("닫기")
        await press("b 머신 더보기")
        await press("공유 끄기")
        expect(bodiesOf(put("b"))).toMatchObject([{ sharedWithTrainer: false }])
    })
})

describe("a gym", () => {
    const three = () => serve(row("a", { sharedWithTrainer: true }), row("b", { selected: true }), row("c", { gymName: "합성짐 판교" }))
    async function rename(name: string) {
        await press("합성짐 강남2")
        await press("헬스장 이름 바꾸기")
        await typeInto("새 헬스장 이름", name)
        await press("이름 바꾸기", 2)
    }

    it("is renamed on each of its rows, and nothing else changes", async () => {
        three()
        await open()
        await rename("합성짐 역삼")
        expect(writes().map((config) => config.url)).toEqual([`${API}/a`, `${API}/b`])
        expect(bodiesOf(put("a"))).toEqual([{ gymName: "합성짐 역삼", alias: "a 머신", exerciseId: "30", unitKg: 5, weightsKg: [5, 10, 15], sharedWithTrainer: true }])
        expect(bodiesOf(put("b"))).toMatchObject([{ gymName: "합성짐 역삼", sharedWithTrainer: false }])
        expect(rows.filter((item) => item.selected).map((item) => item.id)).toEqual(["b"])
        expect(rows.map((item) => [item.id, item.gymName]).sort()).toEqual([
            ["a", "합성짐 역삼"],
            ["b", "합성짐 역삼"],
            ["c", "합성짐 판교"],
        ])
        expect(button("합성짐 역삼2").getAttribute("aria-pressed")).toBe("true")
    })

    it("says how far it got, stops there and goes on with the rest", async () => {
        three()
        await open()
        const works = server[put("b")]
        server[put("b")] = inTurn(timeout())
        await rename("합성짐 역삼")
        expect(text()).toContain("장비 2개 중 1개만 이름을 바꿨어요")
        expect(toast.success).not.toHaveBeenCalled()
        server[put("b")] = works
        await press("이름 바꾸기")
        expect([countOf(put("a")), countOf(put("b"))]).toEqual([1, 2])
        expect(toast.success.mock.calls).toEqual([["헬스장 이름을 바꿨어요."]])
    })
})

describe("whose equipment it is", () => {
    const encode = (value: unknown) => Buffer.from(JSON.stringify(value)).toString("base64url")
    const OTHER = `${encode({ alg: "none" })}.${encode({ sub: "other@example.invalid", auth: "ROLE_USER" })}.sig`
    const signInElsewhere = () => local.set("auth-storage", JSON.stringify({ state: { token: OTHER } }))

    it("sends nothing as an account that signed in in another tab", async () => {
        serve(row("a"), row("b"))
        await open()
        await press("a 머신 더보기")
        signInElsewhere()
        await press("장비 삭제")
        await press("삭제하기")
        expect(writes()).toEqual([])
        expect(text()).toContain("로그인한 계정이 바뀌었어요")
    })

    it("neither shows nor sends again what was answered after the account changed", async () => {
        await open()
        await press("첫 장비 등록하기")
        await fillNew()
        const late = held()
        server[CREATE] = late.answer
        await press("장비 등록하기")
        signInElsewhere()
        late.resolve(row("late"))
        await settle()
        expect(toast.success).not.toHaveBeenCalled()
        expect(countOf(CREATE)).toBe(1)
        expect(buttons("다시 등록")).toHaveLength(0)
        expect(text()).not.toContain("late 머신")
    })

    it("reads what a member shared by link id and drops rows that are not marked as shared", async () => {
        server["get /api/weight/members/l%2F1/equipment"] = () => [row("a", { sharedWithTrainer: true }), row("b")]
        expect((await equipmentApi.listShared(ME, "l/1")).map((item) => item.id)).toEqual(["a"])
    })
})

describe("what members share with a trainer", () => {
    const LINKS = "get /api/trainer/links"
    const SHARED = "get /api/weight/members/link-1/equipment"
    const theirs = row("their-1", { gymName: "합성짐 회원", alias: "회원 머신", selected: true, sharedWithTrainer: true })
    const link = (linkId: string, partnerAlias: string) => ({ linkId, partnerAlias, createdAt: "2026-12-01T00:00:00Z" })

    async function openImport() {
        server["get /api/trainer/me"] = () => ({ role: "TRAINER", applicationStatus: "APPROVED" })
        server[LINKS] = () => [link("link-1", "합성 회원"), link("link-2", "다른 회원")]
        server[SHARED] ??= () => [theirs]
        await open()
        await press("회원 장비 가져오기")
        expect(countOf(SHARED)).toBe(0)
        await press("합성 회원")
    }

    it("is copied into the trainer's own list after a look at it, without the member's gym", async () => {
        await openImport()
        for (const fact of ["회원 머신", "벤치프레스 · 합성짐 회원", "5–15kg · 3개 · 5kg 단위"]) expect(text()).toContain(fact)
        await press("회원 머신 복사하기", 2)
        expect(countOf(SHARED)).toBe(2)
        expect(text()).toContain("회원의 장비를 복사했어요")
        expect(text()).not.toContain("합성짐 회원")
        expect(writes()).toEqual([])

        await press("장비 등록하기")
        expect(text()).toContain("확인할 항목: 헬스장 이름")
        await typeInto("헬스장 이름", "합성짐 강남")
        await press("장비 등록하기", 2)
        expect(writes().map((config) => [config.method, config.url])).toEqual([["post", API]])
        expect(bodiesOf(CREATE)).toEqual([
            { gymName: "합성짐 강남", alias: "회원 머신", exerciseId: "30", unitKg: 5, weightsKg: [5, 10, 15], selected: true, sharedWithTrainer: false },
        ])
    })

    it("cannot be copied any more once the member stopped sharing it", async () => {
        server[SHARED] = inTurn([theirs], [])
        await openImport()
        await press("회원 머신 복사하기")
        expect(text()).toContain("더 이상 공유되지 않아요")
        expect(text()).toContain("공유한 장비가 없어요")
        expect(buttons("장비 등록하기")).toHaveLength(0)
    })

    it("disappears when the link or the shared workouts are gone, without a guess at the reason", async () => {
        server[SHARED] = inTurn([theirs], status(403))
        await openImport()
        await press("회원 머신 복사하기")
        expect(text()).toContain("이 회원의 장비를 볼 수 없어요")
        expect(text()).not.toContain("회원 머신")
        expect(buttons("장비 등록하기")).toHaveLength(0)
    })

    it.each([
        ["another member was chosen", "다른 회원", "공유한 장비가 없어요"],
        ["the sheet was closed", "닫기", "등록한 장비가 없어요"],
    ])("opens no form by itself after %s", async (_name, leave, shown) => {
        const late = held()
        await openImport()
        server[SHARED] = late.answer
        server["get /api/weight/members/link-2/equipment"] = () => []
        await press("회원 머신 복사하기")
        await press(leave)
        late.resolve([theirs])
        await settle()
        expect(text()).toContain(shown)
        expect(buttons("장비 등록하기")).toHaveLength(0)
    })

    it.each<[string, () => void]>([
        ["a member", () => {}],
        ["an account whose role is unknown", () => (server["get /api/trainer/me"] = inTurn(status(500)))],
        ["anyone while the trainer screens are off", () => vi.stubEnv("NEXT_PUBLIC_TRAINER_ENABLED", "")],
    ])("is not offered to %s", async (_name, prepare) => {
        prepare()
        serve(row("a"))
        await open()
        expect(text()).toContain("a 머신")
        expect(buttons("회원 장비 가져오기")).toHaveLength(0)
        expect(countOf(LINKS)).toBe(0)
    })
})
