import { act } from "react"
import { sent, server, settle, showTab, text } from "./flow-harness"

/* Synthetic settlement data in the shape of settlement.md, and the few things of a page that flow-harness has no word for. */

/** Two links with members of the same name. Only the end of the id and the dates differ. */
export const LINK_A = "7c0e5a52-6f0e-4a55-9a53-0d1f2fa1b2c3"
export const LINK_B = "7c0e5a52-6f0e-4a55-9a53-0d1f2fd4e5f6"
export const APP_A = "b1b7c8f0-2f0b-4a7e-8c55-3f4f6d1e0b0a"
export const APP_B = "b1b7c8f0-2f0b-4a7e-8c55-3f4f6d1e0b0b"
export const LESSON_1 = "0b8f2f60-9d8e-4c33-8f0e-5a1c7e2d0c01"
export const LESSON_2 = "0b8f2f60-9d8e-4c33-8f0e-5a1c7e2d0c02"

/** A second account that signs in on the same device. */
const encode = (value: unknown) => Buffer.from(JSON.stringify(value)).toString("base64url")
export const OTHER_TOKEN = `${encode({ alg: "none" })}.${encode({ sub: "other@example.invalid", auth: "ROLE_USER" })}.sig`

/** As the screen names them. */
export const LABEL_1 = "2026년 12월 28일 (월) 10:00~11:00"
export const LABEL_2 = "2026년 12월 21일 (월) 10:00~11:00"

export const LIST = "get /api/trainer/links/pt-settlements"
export const TRAINER_NAMES = "get /api/trainer/members"
export const MEMBER_NAMES = "get /api/trainer/members/applications"
export const one = (linkId: string) => `get /api/trainer/links/${linkId}/pt-settlement`
export const lessonsOf = (linkId: string) => `${one(linkId)}/lessons`
export const outcomeOf = (linkId: string, lessonId: string) => `post /api/trainer/links/${linkId}/pt-settlement/lessons/${lessonId}/outcome`

export const lesson = (over: object = {}) => ({
    id: LESSON_1,
    linkId: LINK_A,
    date: "2026-12-28",
    startTime: "10:00",
    endTime: "11:00",
    status: "CONFIRMED",
    version: 2,
    ...over,
})
export const LESSONS = [lesson(), lesson({ id: LESSON_2, date: "2026-12-21", version: 5 })]

export const linkA = (over: object = {}) => ({
    linkId: LINK_A,
    applicationId: APP_A,
    state: "PAUSED",
    linkedAt: "2026-06-01T09:00:00+09:00",
    stoppedAt: "2026-12-29T09:30:00+09:00",
    version: 4,
    registered: 10,
    completed: 3,
    deducted: 3,
    remaining: 7,
    unprocessed: LESSONS,
    unprocessedCount: 2,
    ...over,
})
export const linkB = (over: object = {}) => ({
    ...linkA(),
    linkId: LINK_B,
    applicationId: APP_B,
    state: "ENDED",
    linkedAt: "2025-01-02T10:00:00+09:00",
    stoppedAt: "2025-05-20T20:00:00+09:00",
    version: 9,
    remaining: 1,
    unprocessed: [],
    unprocessedCount: 0,
    ...over,
})
/** After the newest lesson was completed. */
export const afterLesson1 = (over: object = {}) =>
    linkA({ version: 5, completed: 4, deducted: 4, remaining: 6, unprocessed: [LESSONS[1]], unprocessedCount: 1, ...over })

export const page = (...items: unknown[]) => ({ items, hasNext: false })
export const past = (...outcomes: (string | null)[]) => page(...outcomes.map((outcome, index) => ({ lesson: LESSONS[index], outcome })))
export const name = (applicationId: string, partnerAlias: string | null, over: object = {}) => ({
    applicationId,
    partnerAlias,
    status: "PAUSED",
    linkId: null,
    createdAt: "2026-05-30T03:00:00Z",
    ...over,
})

/** Two stopped links, both names known, and nothing recorded yet. */
export function serveSettlements(role: "TRAINER" | "MEMBER" | "ADMIN") {
    const names = () => [name(APP_A, "하늘"), name(APP_B, "하늘", { status: "ENDED" })]
    Object.assign(server, {
        "get /api/trainer/me": () => ({ role, applicationStatus: "NONE" }),
        [LIST]: () => page(linkA(), linkB()),
        [TRAINER_NAMES]: names,
        [MEMBER_NAMES]: names,
        [one(LINK_A)]: () => linkA(),
        [one(LINK_B)]: () => linkB(),
        [lessonsOf(LINK_A)]: () => past(null, null),
        [lessonsOf(LINK_B)]: () => page(),
    })
}

export const fails = (error: Error) => () => {
    throw error
}
export const writes = () => sent.filter(({ method }) => method !== "get")

/* ---------- the page ---------- */

type Heard = { type: string; run: (event: object) => void }
export type FakeNode = {
    nodeName: string
    textContent: string
    childNodes: FakeNode[]
    listeners: Heard[]
    getAttribute: (name: string) => string | null
}
const dom = () => document as unknown as FakeNode & { visibilityState: string; body: FakeNode; activeElement: FakeNode }
const browser = () => window as unknown as { listeners: Heard[]; location: { hash: string } }

const all = (node: FakeNode): FakeNode[] => node.childNodes.flatMap((child) => [child, ...all(child)])
export const every = (tag: string) => all(dom().body).filter((node) => node.nodeName === tag)
export const hrefs = () => every("A").map((node) => node.getAttribute("href"))
export const focused = () => dom().activeElement
/** The text of the open confirmation, or null. */
export const sheet = () => every("DIALOG").find((node) => node.getAttribute("open") !== null)?.textContent ?? null
/** The row of a link in the list. */
export const row = (linkId: string) => every("A").find((node) => node.getAttribute("href") === `#link=${linkId}`)!.textContent

export function resetPage() {
    dom().visibilityState = "visible"
    browser().location.hash = ""
}
export async function emit(type: string, init: object = {}) {
    await act(async () => browser().listeners.filter((item) => item.type === type).forEach((item) => item.run({ type, ...init })))
    await settle()
}
/** What pressing a row, and the back button, do to the address. */
export async function goTo(linkId: string | null) {
    browser().location.hash = linkId ? `#link=${linkId}` : ""
    await emit("hashchange")
}
export const startAt = (hash: string) => void (browser().location.hash = hash)
export async function tab(state: "visible" | "hidden") {
    dom().visibilityState = state
    await showTab()
}
/** None of the figures or names of the fixtures is on screen. */
export const showsNothing = () => !/하늘|남은 횟수7회|a1b2c3|d4e5f6/.test(text())
