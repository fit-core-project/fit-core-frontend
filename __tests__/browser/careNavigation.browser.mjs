/**
 * `npm run test:navigation`: opens one member after another in a real browser, against a production build.
 *
 * Next.js keeps routes in the browser. For a prerendered page it files the first address it saw as the page "without a
 * query", and any other query of that page then led back to the first member. A mocked router or `next dev` cannot show
 * this, so neither can the other tests. BROWSER_TEST_APP names a folder that is already built, to skip the build.
 */
import assert from "node:assert/strict"
import { readFileSync } from "node:fs"
import path from "node:path"
import { after, before, describe, it } from "node:test"
import { fileURLToPath } from "node:url"
import { buildApp, linkOf, nameOf, serveApp, shareOf, syntheticLogin, workoutOf } from "./app.mjs"
import { launchChrome } from "./chrome.mjs"

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..")
const CARE = "/trainer/members/care"
const version = (name) => new RegExp(`${name} = "([^"]+)"`).exec(readFileSync(path.join(ROOT, "app/terms/version.ts"), "utf8"))[1]

let built
let app
let chrome

before(async () => {
    built = process.env.BROWSER_TEST_APP ? { dir: path.resolve(process.env.BROWSER_TEST_APP), remove: () => {} } : buildApp(ROOT)
    app = await serveApp(built.dir, { termsVersion: version("TERMS_VERSION"), privacyVersion: version("PRIVACY_VERSION") })
    chrome = await launchChrome()
})

after(async () => {
    await chrome?.close()
    await app?.close()
    built?.remove()
})

/** Every flow has a page of its own: what Next.js remembers lasts as long as the document. */
async function visit(start, flow, { withoutServiceWorker = false } = {}) {
    const page = await chrome.openPage(app.origin, [
        ["localStorage", "fitcore_account_cutover:v1", "done"],
        ["sessionStorage", "fitcore_account_cutover:v1", "done"],
        ["localStorage", "auth-storage", JSON.stringify({ state: { token: syntheticLogin(), renewable: false }, version: 0 })],
    ])
    try {
        if (withoutServiceWorker) await page.bypassServiceWorker()
        await page.goto(start)
        const documentId = await page.waitFor("the first page", () => window.__documentId)
        await flow(page)
        // A page load would hide the fault and lose the search. It would also ask for everything again.
        assert.equal(await page.evaluate(() => window.__documentId), documentId, "the document was loaded again")
        assert.deepEqual(page.problems, [])
        for (const url of page.requests) assert.equal(new URL(url).origin, app.origin)
    } finally {
        await page.close()
    }
}

const recordsLink = (n) => `a[id="care-${linkOf(n)}"]`

/** The address, the name, the records and the request must all be about the same member. */
async function showsRecordsOf(page, n, since) {
    await page.waitFor(`records of ${nameOf(n)}`, (name) => document.querySelector("h1")?.textContent === name && location.pathname.endsWith("/care"), nameOf(n))
    const shown = await page.evaluate(() => ({ linkId: new URLSearchParams(location.search).get("linkId"), text: document.querySelector("main").innerText }))
    assert.equal(shown.linkId, linkOf(n))
    const workouts = shown.text.match(/합성 운동 \d+/g) ?? []
    assert.deepEqual([...new Set(workouts)], [workoutOf(n)])
    if (since === undefined) return
    const asked = page.requests.slice(since).flatMap((url) => /\/api\/trainer\/care\/([^?]+)/.exec(url)?.[1] ?? [])
    assert.deepEqual([...new Set(asked)], [linkOf(n)])
}

/** Presses the link of a member, after making sure that the link itself is right. */
async function openMember(page, n) {
    const href = await page.waitFor(`link of ${nameOf(n)}`, (selector) => document.querySelector(selector)?.getAttribute("href"), recordsLink(n))
    assert.equal(href, `${CARE}?linkId=${linkOf(n)}`)
    const since = page.requests.length
    await page.click(recordsLink(n))
    await showsRecordsOf(page, n, since)
}

async function searchFor(page, text) {
    await page.click("input[type=search]")
    await page.type(text)
    await page.waitFor(`search for ${text}`, (value) => document.querySelector("input[type=search]").value === value, text)
}

/** Filters, visits the calendar and comes back: every step of the reported visit before the other member. */
async function readFirstMember(page) {
    await openMember(page, 1)
    await page.click('[aria-label="기록 종류"] button', "운동")
    await page.waitFor("the exercise filter", () => new URLSearchParams(location.search).get("show") === "workout")
    await page.click("a", "PT 캘린더 열기")
    await page.waitFor(
        "the calendar of the first member",
        (name) => location.pathname === "/pt-calendar" && document.querySelector('[aria-label="회원 고르기"] [aria-pressed=true]')?.textContent === name,
        nameOf(1),
    )
    await page.click("a", "회원 기록으로 돌아가기")
    await showsRecordsOf(page, 1)
    assert.equal(await page.evaluate(() => new URLSearchParams(location.search).get("show")), "workout")
}

const toList = async (page) => {
    await page.click("a", "회원 목록")
    await page.waitFor("the member list", () => location.pathname === "/trainer/members" && document.querySelector('[aria-label="활성 목록"]'))
}

describe("one member after another", { concurrency: true }, () => {
    for (const withoutServiceWorker of [false, true]) {
        it(`opens the member that was pressed after records, filter and calendar of another${withoutServiceWorker ? ", without the service worker" : ""}`, () =>
            visit(
                "/trainer",
                async (page) => {
                    await readFirstMember(page)
                    await toList(page)
                    await searchFor(page, nameOf(9))
                    await page.waitFor("only one member", () => document.querySelectorAll('[aria-label="활성 목록"] > li').length === 1)
                    await openMember(page, 9)

                    // Back leads to the list as it was left, and from there to anybody else.
                    await page.back()
                    await page.waitFor(
                        "the search from before",
                        (text, id) => location.pathname === "/trainer/members" && document.querySelector("input[type=search]")?.value === text && document.activeElement?.id === id,
                        nameOf(9),
                        `care-${linkOf(9)}`,
                    )
                    await openMember(page, 9)
                    await toList(page)
                    await page.click("input[type=search]")
                    await page.evaluate(() => document.querySelector("input[type=search]").select())
                    await page.type(nameOf(4))
                    await openMember(page, 4)
                },
                { withoutServiceWorker },
            ))
    }

    it("opens them from the start screen as well, there and back", () =>
        visit("/trainer", async (page) => {
            for (const n of [1, 9, 1, 5]) {
                await openMember(page, n)
                await page.back()
                await page.waitFor("the start screen", () => location.pathname === "/trainer" && document.querySelector('[aria-label="활성 회원"]'))
            }
        }))

    it("is not misled by a member whose address was opened directly", () =>
        visit(`${CARE}?linkId=${linkOf(1)}&show=workout`, async (page) => {
            await showsRecordsOf(page, 1)
            await toList(page)
            await openMember(page, 9)
            await page.back()
            await page.waitFor("the member list", () => location.pathname === "/trainer/members")
            await page.back()
            await showsRecordsOf(page, 1)
            assert.equal(await page.evaluate(() => new URLSearchParams(location.search).get("show")), "workout")
        }))
})

/** Reached from the records of a member, and each must take over that member and nobody else. */
const TOOLS = [
    { name: "PT 캘린더 열기", path: "/pt-calendar", back: "회원 기록으로 돌아가기" },
    { name: "무게 처방", path: "/trainer/weight", back: "회원 기록으로 돌아가기" },
    { name: "기록 공유", path: "/trainer/shares", back: "회원 기록으로 돌아가기" },
]

describe("the other screens of a member", { concurrency: true }, () => {
    for (const { name, path: pathname, back } of TOOLS) {
        it(`${pathname} opens for the member it was opened from`, () =>
            visit("/trainer/members", async (page) => {
                for (const n of [1, 9]) {
                    await openMember(page, n)
                    await page.click("a", name)
                    await page.waitFor(
                        `${pathname} for ${nameOf(n)}`,
                        (wanted, member) => location.pathname === wanted && document.querySelector('[aria-label="회원 고르기"] [aria-pressed=true]')?.textContent.startsWith(member),
                        pathname,
                        nameOf(n),
                    )
                    assert.equal(await page.evaluate(() => new URLSearchParams(location.search).get("linkId")), linkOf(n))
                    await page.click("a", back)
                    await showsRecordsOf(page, n)
                    await toList(page)
                }
            }))
    }

    it("a comment link opens the thread of the member it was opened from", () =>
        visit("/trainer/members", async (page) => {
            for (const n of [1, 9]) {
                await openMember(page, n)
                const since = page.requests.length
                await page.click('a[href^="/coaching#"]')
                await page.waitFor("the comments", () => location.pathname === "/coaching" && document.querySelector('[aria-label="연결된 상대"] [aria-pressed=true]'))
                assert.equal(await page.evaluate(() => document.querySelector('[aria-label="연결된 상대"] [aria-pressed=true]').textContent), nameOf(n))
                const asked = page.requests.slice(since).flatMap((url) => /\/coaching\/links\/([^/]+)\/shares\/([^/]+)\/comments/.exec(url)?.slice(1) ?? [])
                assert.deepEqual([...new Set(asked)], [linkOf(n), shareOf(n)])
                await page.back()
                await showsRecordsOf(page, n)
                await toList(page)
            }
        }))

    it("the coaching menu does not lead back to a thread", () =>
        visit("/trainer/members", async (page) => {
            await openMember(page, 1)
            await page.waitFor("the prefetched page", () => performance.getEntriesByType("resource").filter(({ name }) => new URL(name).pathname === "/coaching").length > 1)
            await page.click('a[href^="/coaching#"]')
            await page.waitFor("the comments", () => document.querySelector('[aria-label="연결된 상대"] [aria-pressed=true]'))
            await page.back()
            await showsRecordsOf(page, 1)
            await toList(page)
            await page.click('nav[aria-label="트레이너 메뉴"] button', "더보기")
            await page.click("a", "코칭")
            await page.waitFor("the coaching menu", () => location.pathname === "/coaching" && document.querySelector('[aria-label="코칭 메뉴"] [aria-pressed=true]')?.textContent === "알림")
            assert.equal(await page.evaluate(() => location.hash), "")
        }))

    it("the weights of a member do not follow an address with another one", () =>
        visit(`/trainer/weight#member=${linkOf(1)}`, async (page) => {
            const weightsOf = (n) =>
                page.waitFor(
                    `weights of ${nameOf(n)}`,
                    (name) => location.pathname === "/trainer/weight" && document.querySelector('[aria-label="회원 고르기"] [aria-pressed=true]')?.textContent.startsWith(`${name} `),
                    nameOf(n),
                )
            await weightsOf(1)
            await page.click("a", "트레이너 홈")
            await page.click('a[href="/trainer/members"]')
            // Both the previous and next screens contain the same member link.
            await page.waitFor("the member list", () => location.pathname === "/trainer/members" && document.querySelector('[aria-label="활성 목록"]'))
            await openMember(page, 9)
            await page.click("a", "무게 처방")
            await weightsOf(9)
            await page.back()
            await showsRecordsOf(page, 9)
            await toList(page)
            await page.click(`li:has(${recordsLink(4)}) summary`)
            await page.click(`a[href="/trainer/weight#member=${linkOf(4)}"]`)
            await weightsOf(4)
        }))

    it("the calendar opened from the menu has nobody selected", () =>
        visit("/trainer/members", async (page) => {
            await openMember(page, 1)
            await page.click("a", "PT 캘린더 열기")
            await page.waitFor("the calendar", () => location.pathname === "/pt-calendar" && document.querySelector('[aria-label="회원 고르기"] [aria-pressed=true]'))
            await page.click("a", "회원 기록으로 돌아가기")
            await showsRecordsOf(page, 1)
            await toList(page)
            await page.click('a[href="/pt-calendar"]')
            await page.waitFor("the calendar", () => location.pathname === "/pt-calendar" && document.querySelector('[aria-label="회원 고르기"]'))
            assert.equal(await page.evaluate(() => location.search), "")
            assert.equal(await page.evaluate(() => document.querySelectorAll('[aria-label="회원 고르기"] [aria-pressed=true]').length), 0)
        }))
})

describe("invitation gate and owner trainer access", () => {
    for (const [route, expected, width] of [
        ["/", "/login", 360],
        ["/admin/accounts", "/login", 1440],
        ["/trainer/members", "/login", 390],
        ["/my", "/login", 390],
        ["/invite", "/invite", 360],
        ["/signup", "/signup", 390],
        ["/password-reset", "/password-reset", 390],
        ["/terms", "/terms", 360],
        ["/privacy", "/privacy", 390],
    ]) {
        it(`shows ${expected} to a guest opening ${route} at ${width}px without account requests`, async () => {
            const page = await chrome.openPage(app.origin, [], { width, height: 844 })
            try {
                await page.goto(route)
                await page.waitFor("guest screen", (path) => location.pathname === path && document.body.innerText.length > 30, expected)
                assert.equal(await page.evaluate(() => document.documentElement.scrollWidth > window.innerWidth), false)
                assert(!page.requests.some((url) => /\/api\/(admin\/|trainer\/care|profile\/me)/.test(url)))
            } finally {
                await page.close()
            }
        })
    }

    it("quarantines stale role tabs without requesting the real account", async () => {
        const page = await chrome.openPage(app.origin, [
            ["sessionStorage", "fitcore_account_cutover:v1", "done"],
            ["sessionStorage", "fitcore_persona", JSON.stringify({ persona: "MEMBER_2", accessToken: "retired" })],
            ["localStorage", "auth-storage", JSON.stringify({ state: { token: syntheticLogin({ owner: true }), renewable: false }, version: 0 })],
        ], { width: 360, height: 740 })
        try {
            await page.goto("/trainer/members")
            await page.waitFor("explicit account return", () => document.querySelector('main [role="alert"]') && document.querySelector("main button"))
            assert(!page.requests.some((url) => url.includes("/api/")))
            assert.equal(await page.evaluate(() => document.querySelector("main nav")), null)
        } finally {
            await page.close()
        }
    })

    for (const width of [320, 1440]) {
        it(`shows only three owner modes in settings, with a fixed last navigation slot at ${width}px`, async () => {
            const page = await chrome.openPage(app.origin, [
                ["localStorage", "fitcore_account_cutover:v1", "done"],
                ["sessionStorage", "fitcore_account_cutover:v1", "done"],
                ["localStorage", "auth-storage", JSON.stringify({ state: { token: syntheticLogin({ owner: true }), renewable: false }, version: 0 })],
            ], { width, height: 844 })
            try {
                await page.goto("/trainer/members")
                await page.waitFor("own members", () => document.querySelector('[aria-label="활성 목록"]'))
                assert.equal(await page.evaluate(() => document.querySelector('a[href="/admin/sandbox"]')), null)
                assert.equal(await page.evaluate(() => document.documentElement.scrollWidth > window.innerWidth), false)
                assert.equal(await page.evaluate(() => document.querySelectorAll('nav[aria-label="모드 전환"]').length), 0)
                assert.equal(await page.evaluate(() => document.querySelector('nav[aria-label="주요 메뉴"] a:last-child')?.getAttribute("href")), "/my?tab=settings")
                await page.click('a[href="/my?tab=settings"]')
                await page.waitFor("mode links", () => document.querySelectorAll('nav[aria-label="모드 전환"] a').length === 3)
                const links = await page.evaluate(() => [...document.querySelectorAll('nav[aria-label="모드 전환"] a')].map((a) => a.getAttribute("href")))
                assert.deepEqual(links, ["/", "/trainer", "/admin/accounts"])
                assert.equal(await page.evaluate(() => document.documentElement.scrollWidth > window.innerWidth), false)
                assert(!page.requests.some((url) => url.includes("/api/v1/admin/sandbox")))
            } finally {
                await page.close()
            }
        })
    }
})
