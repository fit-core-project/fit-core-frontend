/**
 * A production build of this app with made-up members, served from one loopback port. Nothing here knows a real host, and
 * files that git ignores, such as .env.local, are never copied into the build.
 */
import { execFileSync, spawnSync } from "node:child_process"
import { cpSync, existsSync, mkdirSync, mkdtempSync, realpathSync, rmSync, symlinkSync } from "node:fs"
import http from "node:http"
import { createRequire } from "node:module"
import { tmpdir } from "node:os"
import path from "node:path"

const FLAGS = {
    NODE_ENV: "production",
    NEXT_TELEMETRY_DISABLED: "1",
    // Empty: the browser asks its own origin, which is the server below.
    NEXT_PUBLIC_API_BASE_URL: "",
    NEXT_PUBLIC_BASE_URL: "",
    NEXT_PUBLIC_API_MODE: "api",
    NEXT_PUBLIC_TRAINER_ENABLED: "true",
    NEXT_PUBLIC_TRAINER_PT_ENABLED: "true",
    NEXT_PUBLIC_TRAINER_HELP_ENABLED: "true",
}

/** Copies the sources and builds them there. The .next of the checkout stays as it is. */
export function buildApp(root) {
    const dir = realpathSync.native(mkdtempSync(path.join(tmpdir(), "fit-core-browser-test-")))
    const remove = () => rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 })
    try {
        const listed = execFileSync("git", ["ls-files", "-z", "--cached", "--others", "--exclude-standard"], { cwd: root, encoding: "utf8" })
        for (const file of listed.split("\0")) {
            if (!file || file.startsWith(".claude/") || !existsSync(path.join(root, file))) continue
            mkdirSync(path.dirname(path.join(dir, file)), { recursive: true })
            cpSync(path.join(root, file), path.join(dir, file))
        }
        symlinkSync(realpathSync.native(path.join(root, "node_modules")), path.join(dir, "node_modules"), "junction")

        const env = Object.fromEntries(Object.entries(process.env).filter(([name]) => !name.startsWith("NEXT_")))
        // Turbopack refuses linked dependencies. The router under test is the same code with either bundler.
        const { status, stdout, stderr } = spawnSync(process.execPath, [path.join(dir, "node_modules/next/dist/bin/next"), "build", "--webpack"], {
            cwd: dir,
            env: { ...env, ...FLAGS },
            encoding: "utf8",
        })
        if (status !== 0) throw new Error(`next build failed\n${stdout}\n${stderr}`)
        return { dir, remove }
    } catch (error) {
        remove()
        throw error
    }
}

/* Made-up people. Every record names its member, so one shown for another member cannot go unnoticed. */

export const TODAY = "2026-12-29"
export const linkOf = (n) => `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`
export const shareOf = (n) => `00000000-0000-4000-9000-${String(n).padStart(12, "0")}`
export const nameOf = (n) => `회원 ${n}`
export const workoutOf = (n) => `합성 운동 ${n}`
const MEMBERS = Array.from({ length: 10 }, (_, index) => index + 1)
const memberOf = (linkId) => MEMBERS.find((n) => linkOf(n) === linkId)
/** Everybody applied at another time. */
const since = (n) => `2026-11-${String(n).padStart(2, "0")}T03:00:00Z`

const pt = { remaining: 10, completed: 2, nextConfirmed: null, nextPending: null, pendingCount: 0, today: [] }
const person = (n) => ({
    linkId: linkOf(n),
    name: nameOf(n),
    sharing: true,
    bodyAllowed: false,
    targetsAllowed: false,
    attention: [],
    lastWorkoutDate: "2026-12-26",
    lastDietDate: "2026-12-26",
    workouts7d: 1,
    dietDays7d: 1,
    pt,
})
const care = (n, days) => ({
    today: TODAY,
    days,
    member: person(n),
    workouts: [
        {
            date: "2026-12-26",
            shareId: shareOf(n),
            durationMinutes: 40,
            exercises: [{ name: workoutOf(n), unit: "KG", sets: [{ kg: 10 + n, reps: 10, kind: "WORKING" }], previousDate: null, previousSets: [], comparison: null }],
        },
    ],
    dietDays: [{ date: "2026-12-26", kcal: 500, proteinG: 30, items: [{ shareId: shareOf(100 + n), meal: "lunch", name: `합성 식사 ${n}`, kcal: 500, proteinG: 30 }] }],
    body: [],
    targets: null,
})
const links = () => MEMBERS.map((n) => ({ linkId: linkOf(n), partnerAlias: nameOf(n), createdAt: since(n) }))

const ANSWERS = [
    [/^\/api\/v1\/auth\/agreements$/, ({ versions }) => ({ ...versions, accepted: true })],
    [/^\/api\/profile\/me$/, () => ({ userId: "synthetic-trainer", email: "trainer@example.invalid", nickname: "합성 트레이너", goalType: "MAINTAIN" })],
    [/^\/api\/trainer\/me$/, () => ({ role: "TRAINER", applicationStatus: "APPROVED" })],
    [/^\/api\/trainer\/links$/, links],
    [/^\/api\/trainer\/invites$/, () => []],
    [/^\/api\/routines\/finals$/, () => ({ content: [], totalElements: 0, totalPages: 0, number: 0, size: 20, first: true, last: true, empty: true })],
    [/^\/api\/trainer\/care$/, () => ({ today: TODAY, members: MEMBERS.map(person) })],
    [/^\/api\/trainer\/care\/([^/]+)$/, ({ n, query }) => care(n, Number(query.get("days")))],
    [
        /^\/api\/trainer\/members$/,
        () => MEMBERS.map((n) => ({ applicationId: shareOf(200 + n), status: "ACTIVE", partnerAlias: nameOf(n), linkId: linkOf(n), createdAt: since(n) })),
    ],
    [/^\/api\/trainer\/members\/capacity$/, () => ({ maxMembers: 20, activeCount: MEMBERS.length, remaining: 20 - MEMBERS.length })],
    [/^\/api\/trainer\/pt\/links\/([^/]+)\/appointments$/, () => []],
    [/^\/api\/trainer\/shares\/received\/([^/]+)$/, () => []],
    [/^\/api\/weight\/members\/([^/]+)\/(?:prescriptions|feedback|equipment)$/, () => []],
    [/^\/api\/exercises\/catalog$/, () => []],
    [/^\/api\/trainer\/help\/guides$/, () => []],
    [/^\/api\/trainer\/coaching\/links\/([^/]+)\/(?:threads|shares\/[^/]+\/comments)$/, () => []],
]

/** Only reads are answered: opening a member must never write anything. */
export async function serveApp(dir, versions) {
    Object.assign(process.env, FLAGS)
    const next = createRequire(path.join(dir, "package.json"))("next")
    const app = next({ dev: false, dir, hostname: "127.0.0.1" })
    await app.prepare()
    const handle = app.getRequestHandler()

    const server = http.createServer((request, response) => {
        const url = new URL(request.url, "http://127.0.0.1")
        if (!url.pathname.startsWith("/api/")) return void handle(request, response)
        const answer = (status, body) => {
            response.writeHead(status, { "Content-Type": "application/json", "Cache-Control": "no-store" })
            response.end(JSON.stringify(body))
        }
        if (request.method !== "GET") return answer(405, {})
        if (request.headers.authorization?.endsWith(".syntheticowner")) {
            if (url.pathname === "/api/trainer/me") return answer(200, { role: "ADMIN", owner: true, applicationStatus: "NONE" })
            if (url.pathname === "/api/v1/auth/mode") {
                return answer(200, {
                    availableModes: ["MEMBER", "TRAINER", "ADMIN"],
                    access: { personal: true, trainer: true, admin: true },
                    mode: "TRAINER",
                    owner: true,
                })
            }
        }
        for (const [pattern, build] of ANSWERS) {
            const match = pattern.exec(url.pathname)
            if (!match) continue
            const n = match[1] === undefined ? undefined : memberOf(decodeURIComponent(match[1]))
            if (match[1] !== undefined && n === undefined) break
            return answer(200, build({ n, query: url.searchParams, versions }))
        }
        answer(404, {})
    })
    await new Promise((resolve, reject) => server.once("error", reject).listen(0, "127.0.0.1", resolve))
    return {
        origin: `http://127.0.0.1:${server.address().port}`,
        close: async () => {
            server.closeAllConnections()
            await new Promise((resolve) => server.close(resolve))
            await app.close()
        },
    }
}

/** Not signed by anybody: it only has to look like a login to this browser. */
export function syntheticLogin({ owner = false } = {}) {
    const encode = (value) => Buffer.from(JSON.stringify(value)).toString("base64url")
    const now = Math.floor(Date.now() / 1000)
    const claims = { uid: "00000000-0000-4000-a000-000000000001", sub: "trainer@example.invalid", auth: "ROLE_USER", iat: now, exp: now + 3600 }
    return `${encode({ alg: "none" })}.${encode(claims)}.${owner ? "syntheticowner" : "synthetic"}`
}
