import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest"
import { AppInstallProvider, AppInstallRow, BETA_APP_NOTICE } from "@/components/AppInstall"
import { announce, buttons, installDom, mount, press, text, unmount } from "./flow-harness"

/* What the settings say about installing. The beta APK is only a launcher for the browser, and the page cannot detect it. */

let standalone = false

beforeAll(installDom)
afterAll(() => vi.unstubAllGlobals())
beforeEach(() => {
    standalone = false
    vi.stubGlobal("navigator", {})
    Object.assign(window, { matchMedia: () => ({ matches: standalone, addEventListener: () => {}, removeEventListener: () => {} }) })
})
afterEach(unmount)

const open = () =>
    mount(
        <AppInstallProvider>
            <AppInstallRow />
        </AppInstallProvider>,
    )

describe("the install row", () => {
    it("says that the beta app opens the browser, before anything is pressed", async () => {
        await open()
        expect(BETA_APP_NOTICE).toBe("Android 베타 앱(APK)은 이 사이트를 브라우저로 열어 줘요. 이미 쓰고 있다면 더 설치하지 않아도 돼요.")
        expect(text()).toContain(BETA_APP_NOTICE)
        expect(text()).not.toContain("설치된 앱")
    })

    it("says so too when the browser offers its own install dialog", async () => {
        await open()
        const prompt = vi.fn(async () => {})
        await announce("beforeinstallprompt", { prompt, userChoice: Promise.resolve({ outcome: "dismissed" }) })
        expect(text()).toContain(BETA_APP_NOTICE)
        await press("앱 설치")
        expect(prompt).toHaveBeenCalledTimes(1)
        expect(text()).not.toContain("설치된 앱")
        expect(buttons("설치 방법")).toHaveLength(1)
    })

    it("does not promise records without a connection", async () => {
        await open()
        await press("설치 방법")
        expect(text()).toContain("연결이 끊기면 기록을 불러오거나 저장할 수 없어요.")
        expect(text()).not.toMatch(/오프라인에서도|연결 없이도|안전하게/)
    })

    it("leaves the notice out in the home screen app", async () => {
        standalone = true
        await open()
        expect(text()).toContain("설치된 앱")
        expect(text()).not.toContain("APK")
        expect([...buttons("앱 설치"), ...buttons("설치 방법")]).toEqual([])
    })
})
