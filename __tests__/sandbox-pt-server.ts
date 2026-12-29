/**
 * An in-memory server for the PT screen tests, with the rules read from the backend source: roles, versions, times,
 * request ids, both consents and the preview hash. A wrong role gets 403, which closes the real session, so a screen
 * that asks for something of the other role fails its test. It is a model and not the backend.
 */
import { createHash } from "node:crypto"
import { PERSONAS, type Persona } from "@/app/admin/sandbox/_lib/sandboxContract"
import { SandboxRequestError, type SandboxRequest, type SandboxSend } from "@/app/admin/sandbox/_lib/sandboxTransport"
import { kstClock } from "@/app/pt-calendar/calendar"

type Member = Exclude<Persona, "TRAINER">
type Fields = Record<string, unknown>

let ids = 0
export const uuid = (n = ++ids) => `00000000-0000-4000-8000-${n.toString(16).padStart(12, "0")}`

export const LINK_1 = uuid()
export const LINK_2 = uuid()
export const WORKOUT = uuid()
export const MEAL = uuid()
export const TODAY = "2026-12-29"
/** Tuesday 2026-12-29, 10:00 in Korea. */
export const NOW = Date.UTC(2026, 11, 29, 1, 0)
const DAY_MS = 86_400_000

interface Row {
    id: string
    linkId: string
    date: string
    startTime: string
    endTime: string
    status: "PENDING" | "CONFIRMED" | "DECLINED" | "CANCELLED"
    version: number
}

interface Share {
    shareId: string
    linkId: string
    itemType: string
    itemId: string
    approvedAt: string
    expiresAt: string
    content: Fields
}

const NOTICE = {
    title: "민감정보 공유 안내",
    purpose: "공유 목적",
    items: "공유 항목",
    recipient: "연결한 트레이너",
    retention: "30일",
    refusal: "거부할 수 있어요",
    withdrawal: "언제든 철회할 수 있어요",
}

const fail = (status: number, code?: string): never => {
    throw new SandboxRequestError("ERR_BAD_RESPONSE", { status, data: { code } })
}

export const lost = () => new SandboxRequestError("ERR_NETWORK")

const at = (date: string, time: string) => Date.parse(`${date}T${time}:00+09:00`)

export class SandboxServer {
    requests: SandboxRequest[] = []
    rows: Row[] = []
    shares: Share[] = []
    links = [
        { linkId: LINK_1, member: "MEMBER_1" as Member, alias: "회원 하나" },
        { linkId: LINK_2, member: "MEMBER_2" as Member, alias: "회원 둘" },
    ]
    consents = Object.fromEntries(
        PERSONAS.filter((persona) => persona !== "TRAINER").map((persona) => [persona, { service: true, sensitive: false }]),
    ) as Record<Member, { service: boolean; sensitive: boolean }>
    shareConsent = new Set<string>()
    noticeVersion = "share-v1"
    workouts: Fields[] = [
        {
            id: WORKOUT,
            workoutDate: "2026-12-28",
            durationMin: 40,
            sessionNote: "비공개 메모",
            sets: [
                {
                    exerciseOrder: 1,
                    exerciseId: "1",
                    exerciseNameSnapshot: "스쿼트",
                    setIndex: 1,
                    setType: "working",
                    reps: 8,
                    weightKg: 60,
                    restSec: 90,
                },
            ],
        },
    ]
    meals: Fields[] = [
        {
            id: MEAL,
            date: TODAY,
            foodName: "현미밥",
            mealType: "lunch",
            kcal: 300,
            proteinG: 6,
            amountRaw: "비공개 메모",
        },
    ]
    /** Ids are numbers here and texts in a workout, as on the server. */
    catalog: Fields[] = [
        { id: 1, nameKr: "스쿼트", nameEn: "Squat", primaryMuscle: "quads", equipment: "barbell", tier: 1 },
        { id: 2, nameKr: "벤치프레스", nameEn: "Bench Press", primaryMuscle: "chest", equipment: "barbell", tier: 1 },
        { id: 3, nameKr: "덤벨 벤치프레스", nameEn: "Dumbbell Bench Press", primaryMuscle: "chest", equipment: null, tier: 2 },
    ]
    private ledger = new Map<string, { version: number; grants: { quantity: number; at: number }[]; settled: Map<string, number> }>()
    private seen = new Set<string>()
    /** Takes a request over. `handle` is what the server would do and answer. */
    intercept: ((request: SandboxRequest, handle: () => unknown) => unknown) | null = null

    readonly send: SandboxSend = async (request) => {
        this.requests.push(request)
        const handle = () => {
            const answer = this.answer(request)
            return answer === undefined ? null : JSON.parse(JSON.stringify(answer))
        }
        return this.intercept ? await this.intercept(request, handle) : handle()
    }

    /** Requests of the screen, without the check that precedes each of them. */
    sent(method?: string) {
        return this.requests.filter((item) => item.path !== "/api/trainer/me" && (!method || item.method === method))
    }

    ledgerOf(linkId: string) {
        let found = this.ledger.get(linkId)
        if (!found) this.ledger.set(linkId, (found = { version: 0, grants: [], settled: new Map() }))
        return found
    }

    /** A confirmed lesson that ended earlier today. */
    addEnded(linkId: string, startTime = "09:00", endTime = "09:50"): Row {
        const row: Row = { id: uuid(), linkId, date: TODAY, startTime, endTime, status: "CONFIRMED", version: 1 }
        this.rows.push(row)
        return row
    }

    grant(linkId: string, quantity: number, when = NOW - DAY_MS) {
        const ledger = this.ledgerOf(linkId)
        ledger.version++
        ledger.grants.push({ quantity, at: when })
    }

    private answer({ method, path, persona, body }: SandboxRequest): unknown {
        if (persona === null) return fail(403)
        const [route, search = ""] = path.split("?")
        const query = new URLSearchParams(search)
        const parts = route.split("/").slice(2)
        const trainer = persona === "TRAINER"
        if (path === "/api/trainer/me") return { role: trainer ? "TRAINER" : "MEMBER", owner: false }

        if (path === "/api/trainer/links") {
            return this.links
                .filter((link) => trainer || link.member === persona)
                .map(({ linkId, alias }) => ({
                    linkId,
                    partnerAlias: trainer ? alias : "샌드박스 트레이너",
                    createdAt: "2026-12-01T03:00:00Z",
                }))
        }
        const mine = (linkId: string) => {
            const link = this.links.find((item) => item.linkId === linkId && (trainer || item.member === persona))
            return link ?? fail(404)
        }
        if (parts[0] === "trainer" && parts[1] === "pt") {
            mine(parts[3])
            return parts[4] === "appointments"
                ? this.appointment(method, parts[3], parts[5], parts[6], query, trainer, body as Fields)
                : this.session(method, parts[3], parts.slice(5), trainer, body as Fields)
        }
        if (parts[0] === "trainer" && parts[1] === "privacy") {
            return trainer ? fail(403) : this.privacy(method, persona as Member, parts[3], body as Fields)
        }
        if (parts[0] === "trainer" && parts[1] === "shares") {
            return this.share(method, persona, parts.slice(2), mine, body as Fields)
        }
        if (trainer) return fail(403)
        switch (`${method} ${route}`) {
            case "GET /api/workouts/recent": {
                const page = Number(query.get("page"))
                const size = Number(query.get("size"))
                const newestFirst = [...this.workouts].sort((a, b) =>
                    String(b.workoutDate).localeCompare(String(a.workoutDate)),
                )
                return {
                    content: newestFirst.slice(page * size, (page + 1) * size),
                    last: (page + 1) * size >= newestFirst.length,
                }
            }
            case "GET /api/diet-logs/summary": {
                const date = query.get("date")
                return { date, items: this.meals.filter((meal) => meal.date === date) }
            }
            case "GET /api/exercises/catalog":
                return this.catalog
            case "POST /api/workouts":
                return this.createWorkout(body as Fields)
            case "POST /api/diet-logs":
                return this.createMeals(body)
        }
        return fail(404)
    }

    /** Neither create knows a repeated request: the same body twice is stored twice. */
    private createWorkout(body: Fields) {
        const sets = body.sets as Fields[]
        const within = (value: unknown, min: number, max: number) =>
            typeof value === "number" && value >= min && value <= max
        const named = (value: unknown, max: number) =>
            typeof value === "string" && value.trim() !== "" && value.length <= max
        const valid =
            /^\d{4}-\d{2}-\d{2}$/.test(String(body.workoutDate)) &&
            String(body.splitLabel ?? "").length <= 64 &&
            named(body.readinessLevel, 16) &&
            (body.durationMin === null || within(body.durationMin, 0, 32_767)) &&
            Array.isArray(sets) &&
            within(sets.length, 1, 500) &&
            new Set(sets.map(({ exerciseOrder, setIndex }) => `${exerciseOrder}:${setIndex}`)).size === sets.length &&
            sets.every(
                (set) =>
                    within(set.exerciseOrder, 1, 100) &&
                    within(set.setIndex, 1, 500) &&
                    named(set.exerciseId, 128) &&
                    named(set.exerciseNameSnapshot, 128) &&
                    within(set.reps, 1, 50) &&
                    (set.weightKg === null || within(set.weightKg, 0.01, 500)) &&
                    (set.restSec === null || within(set.restSec, 0, 600)) &&
                    typeof set.isFailure === "boolean",
            )
        if (!valid) return fail(400)
        const workout: Fields = { ...body, id: uuid() }
        this.workouts.push(workout)
        return workout
    }

    private createMeals(body: unknown) {
        if (!Array.isArray(body) || body.length < 1 || body.length > 100) return fail(400)
        const created = (body as Fields[]).map((item): Fields => {
            const macros = [item.proteinG, item.carbsG, item.fatG] as (number | null)[]
            const [protein, carbs, fat] = macros.map((value) => value ?? 0)
            const calculated = macros.some((value) => value !== null) ? Math.round(protein * 4 + carbs * 4 + fat * 9) : null
            const kcal = (item.kcal as number | null) ?? calculated
            const name = item.foodName
            if (typeof name !== "string" || name.trim() === "" || name.length > 255) return fail(400)
            if (kcal === null || item.source !== "manual" || (item.kcal as number) > 5000) return fail(400)
            return { ...item, id: uuid(), date: item.logDate, kcal }
        })
        this.meals.push(...created)
        return created
    }

    private appointment(
        method: string,
        linkId: string,
        id: string | undefined,
        action: string | undefined,
        query: URLSearchParams,
        trainer: boolean,
        body: Fields,
    ): unknown {
        const active = ({ status }: Row) => status === "PENDING" || status === "CONFIRMED"
        if (method === "GET") {
            const [from, to] = [query.get("from")!, query.get("to")!]
            return this.rows.filter((row) => row.linkId === linkId && row.date >= from && row.date <= to)
        }
        if (id === undefined) {
            if (!trainer) return fail(403)
            const { date, startTime, endTime } = body as { date: string; startTime: string; endTime: string }
            if (at(date, startTime) <= Date.now() || startTime >= endTime) return fail(400)
            const taken = (row: Row) =>
                active(row) && row.date === date && row.startTime < endTime && startTime < row.endTime
            if (this.rows.some(taken)) return fail(409)
            const row: Row = { id: uuid(), linkId, date, startTime, endTime, status: "PENDING", version: 0 }
            this.rows.push(row)
            return row
        }
        const row = this.rows.find((item) => item.id === id && item.linkId === linkId) ?? fail(404)
        if (trainer && action !== "cancel") return fail(403)
        if (row.version !== body.version || !active(row)) return fail(409)
        if (action !== "cancel" && row.status !== "PENDING") return fail(409)
        if (action === "accept" && at(row.date, row.startTime) <= Date.now()) return fail(409)
        if (action === "cancel" && at(row.date, row.endTime) <= Date.now()) return fail(409)
        row.status = action === "accept" ? "CONFIRMED" : action === "decline" ? "DECLINED" : "CANCELLED"
        row.version++
        return row
    }

    private summary(linkId: string) {
        const { version, grants, settled } = this.ledgerOf(linkId)
        const rows = this.rows.filter((row) => row.linkId === linkId)
        const deducted = [...settled.values()].reduce((sum, value) => sum + Math.max(0, value), 0)
        const registered = grants.length ? grants.reduce((sum, { quantity }) => sum + quantity, 0) : null
        const over = (row: Row) => at(row.date, row.endTime) <= Date.now()
        const unprocessed = rows.filter((row) => row.status === "CONFIRMED" && over(row) && !settled.has(row.id))
        return {
            version,
            registered,
            completed: [...settled.values()].filter((value) => value >= 0).length,
            deducted,
            remaining: registered === null ? null : registered - deducted,
            futureConfirmed: rows.filter((row) => row.status === "CONFIRMED" && !over(row)).length,
            weekConfirmed: 0,
            weekPending: 0,
            nextAppointment:
                rows.find((row) => (row.status === "PENDING" || row.status === "CONFIRMED") && !over(row)) ?? null,
            unprocessed,
            unprocessedCount: unprocessed.length,
        }
    }

    private session(method: string, linkId: string, rest: string[], trainer: boolean, body: Fields): unknown {
        if (method === "GET") return this.summary(linkId)
        if (!trainer) return fail(403)
        const requestId = body.requestId as string
        if (this.seen.has(requestId)) return this.summary(linkId)
        const ledger = this.ledgerOf(linkId)
        if (body.version !== ledger.version) return fail(409)
        if (rest[0] === "grants") {
            ledger.grants.push({ quantity: body.quantity as number, at: Date.now() })
        } else {
            const row = this.rows.find((item) => item.id === rest[1]) ?? fail(404)
            const end = at(row.date, row.endTime)
            if (row.status !== "CONFIRMED" || row.version !== body.appointmentVersion) return fail(409)
            if (end > Date.now() || ledger.settled.has(row.id)) return fail(409)
            // Lessons registered after this one ended never pay for it.
            const counted = ledger.grants.some((grant) => grant.at <= end)
            if (body.outcome === "NO_SHOW") ledger.settled.set(row.id, -1)
            else {
                if (counted && (this.summary(linkId).remaining ?? 0) <= 0) return fail(409)
                ledger.settled.set(row.id, counted ? 1 : 0)
            }
        }
        this.seen.add(requestId)
        ledger.version++
        return this.summary(linkId)
    }

    private privacy(method: string, member: Member, purpose: string | undefined, body: Fields): unknown {
        const state = this.consents[member]
        if (method === "PUT") {
            if (purpose !== "SENSITIVE") return fail(400)
            if (!state.service || body.version !== "s1" || body.confirmed !== true) return fail(409)
            state.sensitive = true
        }
        const item = (name: string, granted: boolean) => ({
            purpose: name,
            granted,
            available: name !== "QUALITY",
            reconsentRequired: false,
            version: "s1",
            grantedAt: granted ? "2026-12-01T03:00:00Z" : null,
            withdrawnAt: null,
            notice: NOTICE,
        })
        return {
            consents: [item("SERVICE", state.service), item("SENSITIVE", state.sensitive), item("QUALITY", false)],
        }
    }

    /** What both sides see of a record. It has none of the private fields. */
    private content(itemType: string, itemId: string): Fields {
        const none = { date: null, minutes: null, exercises: null, food: null }
        if (itemType === "WORKOUT") {
            const workout = this.workouts.find(({ id }) => id === itemId) ?? fail(404)
            const exercises = new Map<unknown, { name: unknown; sets: Fields[] }>()
            for (const { exerciseOrder, exerciseId, exerciseNameSnapshot, ...set } of workout.sets as Fields[]) {
                // A name the member typed is never given to the trainer, only one of the catalog. The id decides first.
                const known =
                    this.catalog.find(({ id }) => String(id) === exerciseId) ??
                    this.catalog.find(({ nameKr }) => nameKr === exerciseNameSnapshot)
                const exercise = exercises.get(exerciseOrder) ?? { name: known?.nameKr ?? "직접 입력한 운동", sets: [] }
                const { setType, reps, weightKg, restSec } = set
                exercise.sets.push({ setIndex: exercise.sets.length + 1, setType, reps, weightKg, restSec })
                exercises.set(exerciseOrder, exercise)
            }
            return { ...none, date: workout.workoutDate, minutes: workout.durationMin, exercises: [...exercises.values()] }
        }
        const meal = this.meals.find(({ id }) => id === itemId) ?? fail(404)
        const { mealType, foodName, kcal, amountG = null, proteinG = null, carbsG = null, fatG = null } = meal
        return { ...none, date: meal.date, food: { mealType, name: foodName, amountG, kcal, proteinG, carbsG, fatG } }
    }

    private share(
        method: string,
        persona: Persona,
        parts: string[],
        mine: (linkId: string) => { member: Member },
        body: Fields,
    ): unknown {
        const live = (share: Share) => Date.parse(share.expiresAt) > Date.now()
        if (parts[0] === "received") {
            if (persona !== "TRAINER") return fail(403)
            mine(parts[1])
            const shares = this.shares.filter((share) => share.linkId === parts[1] && live(share))
            if (parts[2] === undefined) {
                return shares.map(({ shareId, itemType, approvedAt, expiresAt, content }) => ({
                    shareId,
                    itemType,
                    approvedAt,
                    expiresAt,
                    date: content.date,
                }))
            }
            return shares.find(({ shareId }) => shareId === parts[2]) ?? fail(404, "SHARE_NOT_FOUND")
        }
        if (persona === "TRAINER") return fail(403)
        const { sensitive } = this.consents[persona]
        const consentOf = (linkId: string) => ({
            linkId,
            granted: sensitive && this.shareConsent.has(linkId),
            grantedAt: null,
            sensitiveAllowed: sensitive,
            noticeVersion: this.noticeVersion,
            notice: [{ title: "제공받는 사람", text: "연결한 트레이너" }],
        })
        if (parts[0] === "links") {
            const linkId = parts[1]
            mine(linkId)
            if (parts[2] === undefined) return this.shares.filter((share) => share.linkId === linkId && live(share))
            if (method === "PUT") {
                if (!sensitive) return fail(409, "SHARE_SENSITIVE_CONSENT_REQUIRED")
                if (body.noticeVersion !== this.noticeVersion) return fail(409, "SHARE_NOTICE_CHANGED")
                this.shareConsent.add(linkId)
            }
            if (method === "DELETE") {
                this.shareConsent.delete(linkId)
                this.shares = this.shares.filter((share) => share.linkId !== linkId)
                return undefined
            }
            return consentOf(linkId)
        }
        if (method === "DELETE") {
            const found = this.shares.find(({ shareId }) => shareId === parts[0]) ?? fail(404, "SHARE_NOT_FOUND")
            this.shares = this.shares.filter((share) => share !== found)
            return undefined
        }
        const { linkId, itemType, itemId } = body as { linkId: string; itemType: string; itemId: string }
        mine(linkId)
        if (!sensitive) return fail(409, "SHARE_SENSITIVE_CONSENT_REQUIRED")
        if (!this.shareConsent.has(linkId)) return fail(409, "SHARE_CONSENT_REQUIRED")
        const content = this.content(itemType, itemId)
        const previewHash = createHash("sha256").update(JSON.stringify(content)).digest("hex")
        if (parts[0] === "preview") {
            return { linkId, itemType, itemId, previewHash, noticeVersion: this.noticeVersion, shareDays: 30, content }
        }
        if (body.confirmed !== true) return fail(400)
        if (body.previewHash !== previewHash) return fail(409, "SHARE_PREVIEW_CHANGED")
        const existing = this.shares.find((share) => share.linkId === linkId && share.itemId === itemId)
        if (existing) return existing
        const share: Share = {
            shareId: uuid(),
            linkId,
            itemType,
            itemId,
            approvedAt: new Date().toISOString(),
            expiresAt: new Date(Date.now() + 30 * DAY_MS).toISOString(),
            content,
        }
        this.shares.push(share)
        return share
    }

    clock = () => kstClock()
}
