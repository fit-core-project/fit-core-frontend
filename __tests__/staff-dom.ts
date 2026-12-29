/** What the delegation, research and analysis-consent tests share, on top of the small DOM in sandbox-pt-dom.ts. */
import { act } from "react"
import { afterEach, beforeAll, beforeEach, expect, vi, type Mock, type MockInstance } from "vitest"
import { screen, settle } from "./sandbox-pt-dom"

/** Call after installDom. useRemote waits for a timer, and React looks for the other radios of a group. */
export function completeDom() {
    beforeAll(() => {
        Object.assign(window, { setTimeout, clearTimeout })
        Object.assign(document, { querySelectorAll: () => [] })
    })
    // React only warns about such things as two children with one key, so a warning fails the test here.
    let warnings: MockInstance<typeof console.error>
    beforeEach(() => {
        warnings = vi.spyOn(console, "error")
    })
    afterEach(() => {
        const seen = warnings.mock.calls.map((call) => call.join(" "))
        warnings.mockRestore()
        expect(seen).toEqual([])
    })
}

export const refusal = (status: number, code?: string) => ({ response: { status, data: code ? { code } : "" } })

/** Waits until the screen says `text`. Every load starts one timer later, and one can start another. */
export async function shows(text: string) {
    for (let round = 0; round < 40; round++) {
        if (screen().includes(text)) return
        await act(async () => {
            await new Promise((resolve) => setTimeout(resolve, 2))
        })
        await settle()
    }
    throw new Error(`"${text}" never appeared in: ${screen()}`)
}

/** Lets everything that was started finish, for a test that something did NOT happen. */
export async function rest() {
    for (let round = 0; round < 5; round++) {
        await act(async () => {
            await new Promise((resolve) => setTimeout(resolve, 2))
        })
        await settle()
    }
}

type Method = "get" | "post" | "put" | "delete"
export type FakeHttp = Record<Method, Mock>
export type Answers = Record<string, unknown>

/** Answers by "METHOD path". A thrown value is a refusal, a function is called every time, and anything unlisted is a 404. */
export function answer(http: FakeHttp, answers: Answers) {
    for (const method of ["get", "post", "put", "delete"] as const) {
        http[method].mockReset().mockImplementation(async (url: string) => {
            const key = `${method.toUpperCase()} ${url}`
            const found = key in answers ? answers[key] : refusal(404)
            const value = typeof found === "function" ? (found as () => unknown)() : found
            if (typeof value === "object" && value !== null && "response" in value) throw value
            return value
        })
    }
}

/** Everything that left, as "METHOD path". */
export const sent = (http: FakeHttp): string[] =>
    (["get", "post", "put", "delete"] as const).flatMap((method) => http[method].mock.calls.map(([url]) => `${method.toUpperCase()} ${url}`))

export const makeHttp = (): FakeHttp => ({ get: vi.fn(), post: vi.fn(), put: vi.fn(), delete: vi.fn() })
