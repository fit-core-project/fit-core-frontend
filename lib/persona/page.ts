/**
 * Who this page belongs to: the signed-in account as always, or one of the owner's test roles.
 *
 * It is decided once, while the page loads, and never changes back. Entering, switching and leaving are full page loads, so
 * nothing in memory of one side is ever used by the other. A role that ends takes its page with it: from then on the page
 * has no login at all and every request from it is refused. It never goes on as the owner.
 *
 * The role lives in sessionStorage, so it belongs to one tab. The login of the owner stays in localStorage, untouched, and
 * the role ends as soon as that is no longer the same account.
 */
import { SANDBOX_PATH } from "@/app/trainer/flag"
import { accountOf, AUTH_STORAGE_KEY, claimsOf, PENDING_LOGOUT_KEY, readSavedLogin } from "@/lib/session/savedLogin"
import { FIRST_PERSONAS, isPersona, isPersonaSet, personaHome, type Persona } from "./persona"

/** This tab: the open role, or why the last one ended until an owner page has taken over. */
export const PERSONA_KEY = "fitcore_persona"
/** What the app keeps for the role, see storage.ts. */
export const PERSONA_DATA_PREFIX = "fitcore_persona_data:"
/** localStorage: changes with every reset, so that roles in other tabs close although their account stays the same. */
export const PERSONA_RESET_KEY = "fitcore_persona_reset"

const END_REASONS = ["left", "owner", "reset", "refused", "identity", "unconfirmed", "broken"] as const
/**
 * - "left": on purpose. "owner": the owner signed out, or somebody else signed in. "reset": the test data was reset.
 * - "refused": the server no longer accepts the role. "identity": an answer about another account.
 * - "unconfirmed": an answer without the role's name on it. "broken": the record of this tab cannot be read.
 */
export type PersonaEnd = (typeof END_REASONS)[number]

/** What the server hands out for a role. `expiresAt` is in milliseconds. */
export interface PersonaLogin {
    persona: Persona
    userId: string
    token: string
    expiresAt: number
}

export interface PersonaEntry extends PersonaLogin {
    /** One per entry, so a restored page can tell that its tab has moved on. */
    id: string
    /** The account that opened the role, as `accountOf` names it. */
    owner: string
    resetMark: string | null
    /** The roles the server had when this one was opened. Missing in a record from before there were more than three. */
    offered?: readonly Persona[]
}

/** What this role can be switched to. Only the owner's start page may ask the server, so the page of a role remembers it. */
export const offeredWith = ({ offered }: PersonaEntry): readonly Persona[] => offered ?? FIRST_PERSONAS

export type PersonaPage =
    /** `ended`: the role this tab had before, on the first owner page after it. */
    | { mode: "owner"; ended: PersonaEnd | null }
    /** `writes`: on their way. `leaving`: the owner asked to go back and the last of them is waited for. */
    | { mode: "active"; entry: PersonaEntry; writes: number; leaving: boolean }
    | { mode: "ended"; reason: PersonaEnd }

export const OWNER_PAGE: PersonaPage = { mode: "owner", ended: null }

function attempt<T>(run: () => T, fallback: T): T {
    try {
        return run()
    } catch {
        return fallback
    }
}

const readShared = (key: string): string | null => attempt(() => window.localStorage.getItem(key), null)

export const readResetMark = (): string | null => readShared(PERSONA_RESET_KEY)

/** Why `entry` may not go on, judged by what all tabs share. */
function problemOf({ owner, resetMark }: PersonaEntry): PersonaEnd | null {
    if (accountOf(readSavedLogin().token) !== owner || readShared(PENDING_LOGOUT_KEY) === "1") return "owner"
    return readResetMark() === resetMark ? null : "reset"
}

const newId = () => `${Date.now().toString(36)}.${Math.random().toString(36).slice(2)}`

const isText = (value: unknown): value is string => typeof value === "string" && value !== ""

function isEntry(value: Partial<PersonaEntry>): value is PersonaEntry {
    const { id, owner, resetMark, persona, userId, token, expiresAt, offered } = value
    return (
        isText(id) &&
        isText(owner) &&
        isText(userId) &&
        isText(token) &&
        isPersona(persona) &&
        typeof expiresAt === "number" &&
        (resetMark === null || typeof resetMark === "string") &&
        (offered === undefined || (isPersonaSet(offered) && offered.includes(persona))) &&
        claimsOf(token)?.sandbox === persona &&
        accountOf(token) === `uid:${userId.toLowerCase()}` &&
        accountOf(token) !== owner
    )
}

/** Null without a record. One that cannot be read ends the role: the tab was no owner page when it was written. */
function readRecord(): PersonaEntry | PersonaEnd | null {
    const saved = attempt(() => window.sessionStorage.getItem(PERSONA_KEY), null)
    if (typeof saved !== "string") return null
    const value = attempt(() => JSON.parse(saved) as (Partial<PersonaEntry> & { ended?: unknown }) | null, null)
    const ended = END_REASONS.find((reason) => reason === value?.ended)
    if (ended) return ended
    return value && isEntry(value) ? value : "broken"
}

const writeRecord = (value: PersonaEntry | { ended: PersonaEnd }) => window.sessionStorage.setItem(PERSONA_KEY, JSON.stringify(value))

/** Removes everything the app kept for a role in this tab. */
function clearPersonaData(): void {
    attempt(() => {
        const storage = window.sessionStorage
        const keys = Array.from({ length: storage.length }, (_, index) => storage.key(index))
        for (const key of keys) if (key?.startsWith(PERSONA_DATA_PREFIX)) storage.removeItem(key)
    }, undefined)
}

/**
 * The only pages that may take over from an ended role. Any other one says so instead (PersonaBoundary): a reload of the
 * page a role was on would otherwise show the owner's own records there, without a word.
 */
const mayTakeOver = (path: string) => path === "/login" || path.replace(/\/+$/, "") === SANDBOX_PATH

function load(): PersonaPage {
    if (typeof window === "undefined") return OWNER_PAGE
    const record = readRecord()
    if (record === null) return OWNER_PAGE
    const reason = typeof record === "string" ? record : problemOf(record)
    if (typeof record !== "string" && reason === null) return { mode: "active", entry: record, writes: 0, leaving: false }
    const ended = reason ?? "broken"
    clearPersonaData()
    if (mayTakeOver(window.location.pathname)) {
        attempt(() => window.sessionStorage.removeItem(PERSONA_KEY), undefined)
        return { mode: "owner", ended }
    }
    attempt(() => writeRecord({ ended }), undefined)
    return { mode: "ended", reason: ended }
}

let page = load()
const listeners = new Set<() => void>()

function change(next: PersonaPage): void {
    page = next
    for (const listener of [...listeners]) listener()
}

export const getPersonaPage = (): PersonaPage => page

export function subscribePersona(listener: () => void): () => void {
    listeners.add(listener)
    return () => void listeners.delete(listener)
}

/** Also true after the role has ended. Whoever asks must not treat such a page as the owner's. */
export const isPersonaPage = (): boolean => page.mode !== "owner"

/** The open role, only while it may go on. Changes nothing, so it can be asked while rendering. */
export const activePersona = (): PersonaEntry | null => (page.mode === "active" && problemOf(page.entry) === null ? page.entry : null)

/** Ends a role that may not go on. Ask right before a request leaves and again before its answer is used. */
export function checkPersona(): PersonaEntry | null {
    if (page.mode !== "active") return null
    const { entry } = page
    const problem = problemOf(entry)
    if (problem) endPersona(problem)
    return problem ? null : entry
}

/** The role is over: what it kept is removed and the tab leaves for the owner's start page. */
export function endPersona(reason: PersonaEnd): void {
    if (page.mode !== "active") return
    window.removeEventListener("beforeunload", askBeforeUnload)
    clearPersonaData()
    attempt(() => writeRecord({ ended: reason }), undefined)
    change({ mode: "ended", reason })
    window.location.replace(SANDBOX_PATH)
}

/** Back to the owner. A write that is on its way is waited for, whether the banner asked for it or 로그아웃. */
export function leavePersona(): void {
    if (page.mode !== "active") return
    if (page.writes > 0) change({ ...page, leaving: true })
    else endPersona("left")
}

/** From the screen that the page of an ended role shows. Pressed by the owner, so the tab may be theirs again. */
export function returnToOwner(): void {
    attempt(() => window.sessionStorage.removeItem(PERSONA_KEY), undefined)
    window.location.assign(SANDBOX_PATH)
}

/** Opens `login` in this tab, from the owner's start page or from another role. Throws when the browser keeps nothing. */
export function openPersona(login: PersonaLogin, owner: string, resetMark: string | null, offered: readonly Persona[]): void {
    clearPersonaData()
    writeRecord({ ...login, id: newId(), owner, resetMark, offered })
    if (page.mode === "active") change({ mode: "ended", reason: "left" })
    window.location.assign(personaHome(login.persona))
}

/** The same role with a newer token. */
export function continuePersona(entry: PersonaEntry, { token, expiresAt }: PersonaLogin): void {
    if (page.mode !== "active" || page.entry.id !== entry.id) return
    const next = { ...page.entry, token, expiresAt }
    attempt(() => writeRecord(next), undefined)
    change({ ...page, entry: next })
}

/* ---------- writes on their way ---------- */

const WRITES_LOCK = "fitcore-persona-writes"
const locks = (): LockManager | undefined => (typeof navigator === "undefined" ? undefined : navigator.locks)

function askBeforeUnload(event: BeforeUnloadEvent): void {
    event.preventDefault()
}

/** Call when a write starts, and what it returns when the write settled. Until then the role is neither switched nor reset. */
export function beginPersonaWrite(): () => void {
    if (page.mode !== "active") return () => {}
    const { id } = page.entry
    if (page.writes === 0) window.addEventListener("beforeunload", askBeforeUnload)
    change({ ...page, writes: page.writes + 1 })
    let settle = () => {}
    const settled = new Promise<void>((resolve) => (settle = resolve))
    // Tells the owner's page in another tab. Without Web Locks that page can only warn.
    void Promise.resolve(locks()?.request(WRITES_LOCK, { mode: "shared" }, () => settled)).catch(() => {})
    let open = true
    return () => {
        if (!open) return
        open = false
        settle()
        if (page.mode !== "active" || page.entry.id !== id) return
        const writes = page.writes - 1
        if (writes === 0) window.removeEventListener("beforeunload", askBeforeUnload)
        const { leaving } = page
        change({ ...page, writes })
        if (writes === 0 && leaving) endPersona("left")
    }
}

/** Runs `reset` when no role in any tab is saving, and closes the open ones first. "busy": one is, and nothing happened. */
export const closePersonasFor = <T>(reset: () => Promise<T>): Promise<T | "busy"> =>
    betweenPersonaWrites(() => {
        attempt(() => window.localStorage.setItem(PERSONA_RESET_KEY, newId()), undefined)
        return reset()
    })

/** The same without closing any role, for what only adds. Two of these never run at once either, whichever tab they are in. */
export async function betweenPersonaWrites<T>(run: () => Promise<T>): Promise<T | "busy"> {
    const manager = locks()
    if (!manager) return run()
    return manager.request(WRITES_LOCK, { ifAvailable: true }, async (lock) => (lock ? run() : ("busy" as const)))
}

/* ---------- what other tabs and the browser do ---------- */

/** The tab went on as somebody else while the browser kept this page. */
function isOutdated(): boolean {
    const record = readRecord()
    if (page.mode === "active") return record === null || typeof record === "string" || record.id !== page.entry.id
    return page.mode === "owner" && record !== null
}

/** Watches everything that can end the role of this page. Mount it once, outside of everything that can be replaced. */
export function watchPersona(): () => void {
    const check = () => void checkPersona()
    const onStorage = ({ key }: StorageEvent) => {
        if (key === null || [AUTH_STORAGE_KEY, PENDING_LOGOUT_KEY, PERSONA_RESET_KEY].includes(key)) check()
    }
    const onPageShow = ({ persisted }: PageTransitionEvent) => {
        if (persisted && page.mode === "ended") return window.location.replace(SANDBOX_PATH)
        if (persisted && isOutdated()) {
            document.documentElement.style.visibility = "hidden"
            return window.location.reload()
        }
        check()
    }
    check()
    window.addEventListener("storage", onStorage)
    window.addEventListener("pageshow", onPageShow)
    window.addEventListener("focus", check)
    document.addEventListener("visibilitychange", check)
    return () => {
        window.removeEventListener("storage", onStorage)
        window.removeEventListener("pageshow", onPageShow)
        window.removeEventListener("focus", check)
        document.removeEventListener("visibilitychange", check)
    }
}
