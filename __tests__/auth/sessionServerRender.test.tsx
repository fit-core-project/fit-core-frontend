import type { ReactElement } from "react"
import { renderToString } from "react-dom/server"
import { expect, it, vi } from "vitest"
import AccessGate from "@/app/admin/accounts/_components/AccessGate"
import { SandboxGate } from "@/app/admin/sandbox/_components/SandboxGate"
import ChallengeScreen from "@/app/challenge/ChallengeScreen"
import CoachingHome from "@/app/coaching/CoachingHome"
import AuthInitializer from "@/app/components/AuthInitializer"
import LoginPage from "@/app/login/page"
import SignedInOnly from "@/app/privacy/trainer/SignedInOnly"
import SharesClient from "@/app/trainer/shares/SharesClient"
import AgreementGate from "@/components/AgreementGate"
import { ProtectedContent } from "@/components/AuthProvider"
import OAuth2RedirectHandler from "@/components/OAuth2RedirectHandler"
import Providers from "@/components/Providers"
import { tokenForRequest } from "@/lib/session/renewal"
import { readStoredLogin } from "@/lib/session/token"
import { useAuthStore } from "@/store/authStore"

/* Next runs these modules and their first render on the server too: no window, no storage, nobody signed in. */
const nav = vi.hoisted(() => ({ pathname: "/my" }))
vi.mock("next/navigation", () => ({
    useRouter: () => ({ replace: vi.fn(), push: vi.fn() }),
    usePathname: () => nav.pathname,
    useSearchParams: () => new URLSearchParams(),
}))

const PRIVATE = <p>PRIVATE</p>

it("has no browser here", () => {
    expect([typeof window, typeof document, typeof localStorage]).toEqual(["undefined", "undefined", "undefined"])
})

it.each<[string, string, ReactElement]>([
    ["the login page", "/login", <LoginPage key="1" />],
    ["the callback", "/oauth2/redirect", <OAuth2RedirectHandler key="2" />],
    ["a protected page", "/my", <ProtectedContent key="3">{PRIVATE}</ProtectedContent>],
    ["the administration", "/admin/accounts", <AccessGate key="4" requireAdmin>{PRIVATE}</AccessGate>],
    ["the sandbox", "/admin/sandbox", <SandboxGate key="5" />],
    ["the trainer notice", "/privacy/trainer", <SignedInOnly key="6" returnPath="/privacy/trainer">{PRIVATE}</SignedInOnly>],
    ["the challenge", "/challenge", <ChallengeScreen key="7" />],
    ["coaching", "/coaching", <CoachingHome key="8" />],
    ["the shares", "/trainer/shares", <SharesClient key="9" />],
])("renders %s on the server without anything private and without a request", (_name, pathname, screen) => {
    const fetch = vi.fn()
    vi.stubGlobal("fetch", fetch)
    nav.pathname = pathname
    const page = (
        <Providers>
            <AuthInitializer />
            <ProtectedContent>
                <AgreementGate>{screen}</AgreementGate>
            </ProtectedContent>
        </Providers>
    )
    // AuthProvider shows nothing before the browser takes over, so each screen is rendered by itself as well.
    for (const html of [renderToString(page), renderToString(screen)]) expect(html).not.toContain("PRIVATE")
    expect(fetch).not.toHaveBeenCalled()
    vi.unstubAllGlobals()
})

it("knows no login on the server, and none is kept from one request to the next", async () => {
    expect(readStoredLogin()).toEqual({ token: null, renewable: false })
    expect(await tokenForRequest()).toBeNull()
    expect(useAuthStore.getState()).toMatchObject({ token: null, user: null, renewable: false })
})
