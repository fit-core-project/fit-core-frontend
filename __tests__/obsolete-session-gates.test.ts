import { readFileSync, readdirSync } from "node:fs"
import { join } from "node:path"
import { createElement, isValidElement, type ReactElement, type ReactNode } from "react"
import { renderToStaticMarkup } from "react-dom/server"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import ChallengeScreen from "@/app/challenge/ChallengeScreen"
import CoachingHome from "@/app/coaching/CoachingHome"
import TrainerPrivacyPage from "@/app/privacy/trainer/page"
import SignedInOnly from "@/app/privacy/trainer/SignedInOnly"
import { SignInAgain } from "@/app/trainer/members/SignInAgain"
import SharesClient from "@/app/trainer/shares/SharesClient"
import AxiosController from "@/lib/axios/AxiosController"

/*
 * A browser may still hold a login from the retired demo. It must stay refused, without naming a demo or test mode,
 * and the way out has to end that login: /login sends anyone who still holds a token straight back.
 */
const auth = vi.hoisted(() => ({ token: null as string | null, isLoading: false, logout: vi.fn() }))
const demo = vi.hoisted(() => ({ on: false }))

vi.mock("@/lib/axios/AxiosController", () => ({ default: { get: vi.fn(), post: vi.fn(), put: vi.fn(), patch: vi.fn(), delete: vi.fn() } }))
vi.mock("@/store/authStore", () => ({ useAuthStore: (selector: (state: typeof auth) => unknown) => selector(auth) }))
vi.mock("@/utils/demoMode", () => ({ isDemoMode: () => demo.on }))
vi.mock("next/navigation", () => ({
    notFound: () => {
        throw new Error("NOT_FOUND")
    },
    useRouter: () => ({ push: () => {}, replace: () => {} }),
    usePathname: () => "/",
}))
// The server render stops at SharesClient's placeholder, which is there for hydration. This shows what follows it.
vi.mock("react", async (original) => {
    const react = await original<typeof import("react")>()
    return { ...react, useSyncExternalStore: (_subscribe: unknown, read: () => unknown) => read() }
})

const html = (element: ReactElement) => renderToStaticMarkup(element)
const signedInOnly = () => {
    const props = { returnPath: "/privacy/trainer" } as Parameters<typeof SignedInOnly>[0]
    return createElement(SignedInOnly, props, "PRIVATE")
}

const SCREENS: [string, () => ReactElement, string][] = [
    ["challenge", () => createElement(ChallengeScreen), "%2Fchallenge"],
    ["coaching", () => createElement(CoachingHome), "%2Fcoaching"],
    ["shares", () => createElement(SharesClient), "%2Ftrainer%2Fshares"],
    ["privacy", signedInOnly, "%2Fprivacy%2Ftrainer"],
]

beforeEach(() => {
    auth.token = "header.payload.signature"
    demo.on = true
    vi.stubEnv("NEXT_PUBLIC_TRAINER_ENABLED", "true")
    vi.stubGlobal("window", { location: { hash: "" }, addEventListener: () => {}, removeEventListener: () => {} })
})
afterEach(() => {
    vi.clearAllMocks()
    vi.unstubAllEnvs()
    vi.unstubAllGlobals()
})

describe("a login left over from the retired demo", () => {
    it.each(SCREENS)("is asked to sign in again on %s, and nothing is loaded", (_name, screen, next) => {
        const markup = html(screen())
        expect(markup).toContain("다시 로그인해 주세요")
        expect(markup).toContain(`href="/login?next=${next}"`)
        expect(markup).not.toMatch(/테스트 모드|데모|실제 (회원 )?계정|PRIVATE/)
        expect(AxiosController.get).not.toHaveBeenCalled()
    })

    it.each(SCREENS)("does not get in the way of a normal login on %s", (_name, screen) => {
        demo.on = false
        expect(html(screen())).not.toContain("다시 로그인해 주세요")
    })

    it("is ended by the way out", () => {
        // The stand-in store is no hook, so the component can be called like a function.
        const view = SignInAgain({ returnPath: "/challenge" }) as ReactElement<{ action: ReactNode }>
        const { action } = view.props
        if (!isValidElement<{ onClick: () => void }>(action)) throw new Error("no action")
        expect(auth.logout).not.toHaveBeenCalled()
        action.props.onClick()
        expect(auth.logout).toHaveBeenCalledTimes(1)
        // Never as a withdrawal, which would also erase the account's unsaved workout.
        expect(auth.logout).toHaveBeenCalledWith()
    })
})

describe("copy", () => {
    it("says on the consent page that AI needs a login and has a limit, not a trainer's approval", () => {
        demo.on = false
        auth.token = null
        const markup = html(TrainerPrivacyPage())
        expect(markup).toContain("AI 기능은 트레이너와 연결하지 않아도 로그인하면 정해진 한도 안에서 쓸 수 있어요.")
        expect(markup).not.toContain("회원 승인과 남은 횟수")
        // The consents themselves stay optional and off.
        expect(markup).toContain("처음에는 모두 꺼져 있어요")
    })

    it("names no demo or test mode anywhere in these screens", () => {
        const areas = [
            "app/challenge",
            "app/coaching",
            "app/privacy/trainer",
            "app/trainer/members",
            "app/trainer/shares",
            "app/trainer/help",
            "app/pt-calendar",
            "app/pt-sessions",
            "app/routine/draft",
        ]
        const sources = areas.flatMap((area) =>
            readdirSync(area, { recursive: true, encoding: "utf8" })
                .filter((name) => /\.tsx?$/.test(name))
                .map((name) => join(area, name)),
        )
        expect(sources.length).toBeGreaterThan(areas.length)
        for (const file of sources) expect(readFileSync(file, "utf8"), file).not.toMatch(/테스트 모드|테스트용|데모|포트폴리오|면접/)
    })
})
