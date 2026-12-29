/**
 * An installed Chrome or Edge without a window, over the DevTools protocol, so the test needs no other package. It has a
 * profile of its own that is deleted afterwards, and it resolves no host but the loopback address.
 */
import { spawn } from "node:child_process"
import { existsSync, mkdtempSync, readFileSync, rmSync } from "node:fs"
import { tmpdir } from "node:os"
import path from "node:path"

const INSTALLED = [
    process.env.CHROME_PATH,
    `${process.env.PROGRAMFILES}\\Google\\Chrome\\Application\\chrome.exe`,
    `${process.env["PROGRAMFILES(X86)"]}\\Google\\Chrome\\Application\\chrome.exe`,
    `${process.env["PROGRAMFILES(X86)"]}\\Microsoft\\Edge\\Application\\msedge.exe`,
    "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome",
    "/usr/bin/google-chrome",
    "/usr/bin/chromium",
    "/usr/bin/chromium-browser",
]
const TIMEOUT_MS = 10_000

const pause = (ms) => new Promise((resolve) => setTimeout(resolve, ms))

async function until(what, check) {
    const end = Date.now() + TIMEOUT_MS
    for (;;) {
        const found = await check()
        if (found) return found
        if (Date.now() > end) throw new Error(`Timed out: ${typeof what === "function" ? await what() : what}`)
        await pause(25)
    }
}

export async function launchChrome() {
    const executable = INSTALLED.find((file) => file && existsSync(file))
    if (!executable) throw new Error("No Chrome or Edge found. Set CHROME_PATH.")
    const profile = mkdtempSync(path.join(tmpdir(), "fit-core-browser-profile-"))
    const chrome = spawn(
        executable,
        [
            "--headless=new",
            "--remote-debugging-port=0",
            `--user-data-dir=${profile}`,
            "--host-resolver-rules=MAP * ~NOTFOUND , EXCLUDE 127.0.0.1",
            "--no-first-run",
            "--no-default-browser-check",
            "--disable-background-networking",
            "--disable-component-update",
            "--disable-extensions",
            "--disable-sync",
            "about:blank",
        ],
        { stdio: "ignore" },
    )
    const exited = new Promise((resolve) => chrome.once("exit", resolve))
    const portFile = path.join(profile, "DevToolsActivePort")
    const [port, endpoint] = await until("Chrome did not start", () => {
        const lines = existsSync(portFile) ? readFileSync(portFile, "utf8").split("\n") : []
        return lines.length > 1 && lines
    })

    const socket = new WebSocket(`ws://127.0.0.1:${port}${endpoint}`)
    await new Promise((resolve, reject) => {
        socket.addEventListener("open", resolve, { once: true })
        socket.addEventListener("error", reject, { once: true })
    })
    let lastId = 0
    const waiting = new Map()
    const listeners = new Map()
    socket.addEventListener("message", ({ data }) => {
        const { id, result, error, method, params, sessionId } = JSON.parse(data)
        if (id === undefined) return listeners.get(sessionId)?.(method, params)
        const { resolve, reject } = waiting.get(id)
        waiting.delete(id)
        if (error) reject(new Error(error.message))
        else resolve(result)
    })
    const send = (method, params = {}, sessionId) =>
        new Promise((resolve, reject) => {
            waiting.set(++lastId, { resolve, reject })
            socket.send(JSON.stringify({ id: lastId, method, params, sessionId }))
        })

    return {
        /** A page with storage of its own. `storage` is there before the first script of the app runs. */
        openPage: async (origin, storage, { width = 1280, height = 900 } = {}) => {
            const { browserContextId } = await send("Target.createBrowserContext")
            const { targetId } = await send("Target.createTarget", { url: "about:blank", browserContextId })
            const { sessionId } = await send("Target.attachToTarget", { targetId, flatten: true })
            const call = (method, params) => send(method, params, sessionId)
            const problems = []
            const requests = []
            listeners.set(sessionId, (method, params) => {
                if (method === "Runtime.exceptionThrown") problems.push(params.exceptionDetails.exception?.description ?? params.exceptionDetails.text)
                if (method === "Runtime.consoleAPICalled" && params.type === "error") {
                    problems.push(params.args.map((arg) => arg.value ?? arg.description).join(" "))
                }
                if (method === "Network.requestWillBeSent") requests.push(params.request.url)
            })
            await call("Runtime.enable")
            await call("Network.enable")
            await call("Page.enable")
            await call("Emulation.setDeviceMetricsOverride", { width, height, deviceScaleFactor: 1, mobile: false })
            await call("Page.addScriptToEvaluateOnNewDocument", {
                source: `if (location.origin === ${JSON.stringify(origin)}) {
                    window.__documentId = Math.random()
                    for (const [area, key, value] of ${JSON.stringify(storage)}) if (window[area].getItem(key) === null) window[area].setItem(key, value)
                }`,
            })

            /** `run` is sent as text, so it sees only its arguments. */
            const evaluate = async (run, ...args) => {
                const { result, exceptionDetails } = await call("Runtime.evaluate", {
                    // An element says only that it is there: it cannot be sent back.
                    expression: `Promise.resolve((${run})(...${JSON.stringify(args)})).then((found) => (found instanceof Node ? true : found))`,
                    awaitPromise: true,
                    returnByValue: true,
                })
                if (exceptionDetails) throw new Error(exceptionDetails.exception?.description ?? exceptionDetails.text)
                return result.value
            }
            const waitFor = (what, run, ...args) =>
                until(
                    async () => `${what}\n${await evaluate(() => `${location.href}\n${document.body.innerText}`)}\n${problems.join("\n")}`,
                    // The page may be between two documents.
                    () => evaluate(run, ...args).catch(() => false),
                )

            return {
                problems,
                requests,
                evaluate,
                waitFor,
                goto: (url) => call("Page.navigate", { url: `${origin}${url}` }),
                bypassServiceWorker: () => call("Network.setBypassServiceWorker", { bypass: true }),
                /** A real press at the middle of the element. Fails when anything else is on top of it there. */
                click: async (selector, text) => {
                    const point = await waitFor(
                        `nothing to press: ${selector} ${text ?? ""}`,
                        async (wanted, label) => {
                            const element = [...document.querySelectorAll(wanted)].find(
                                (node) => node.checkVisibility() && !node.disabled && (label === null || node.textContent.trim() === label),
                            )
                            if (!element) return null
                            element.scrollIntoView({ block: "center", behavior: "instant" })
                            // Wait for the hit box to settle after a route transition and a scroll.
                            const frame = () => new Promise((resolve) => requestAnimationFrame(resolve))
                            await frame()
                            const before = element.getBoundingClientRect()
                            await frame()
                            if (!element.isConnected || !element.checkVisibility()) return null
                            const { left, top, width: w, height: h } = element.getBoundingClientRect()
                            if (before.left !== left || before.top !== top || before.width !== w || before.height !== h) return null
                            const at = { x: left + w / 2, y: top + h / 2 }
                            return element.contains(document.elementFromPoint(at.x, at.y)) ? at : null
                        },
                        selector,
                        text ?? null,
                    )
                    await call("Input.dispatchMouseEvent", { type: "mouseMoved", ...point })
                    for (const type of ["mousePressed", "mouseReleased"]) {
                        await call("Input.dispatchMouseEvent", { type, ...point, button: "left", clickCount: 1 })
                    }
                },
                type: (text) => call("Input.insertText", { text }),
                back: () => evaluate(() => history.back()),
                close: async () => {
                    listeners.delete(sessionId)
                    await send("Target.disposeBrowserContext", { browserContextId })
                },
            }
        },
        close: async () => {
            await send("Browser.close").catch(() => {})
            await exited
            rmSync(profile, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 })
        },
    }
}
