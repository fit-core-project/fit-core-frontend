/**
 * The invitation somebody is about to use.
 *
 * The code is a secret that opens an account or a connection. It lives in the memory of this page only: never in storage,
 * a log or an address this app builds. The link brings it in the fragment, which is taken out of the address bar as soon as
 * it is read. A trip to a login provider or a reload therefore loses it. What a sign-up claimed is then found on the server
 * (GET /pending), and for anything else the member opens the link again.
 */
import { useSyncExternalStore } from "react"
import { INVITE_PATH } from "@/lib/axios/authRedirect"
import { tabStorage } from "@/lib/persona/storage"
import { scrubAddress } from "@/utils/addressBar"

/** 43 URL-safe characters, case-sensitive: from a trainer or the owner (invite.md). */
const INVITATION = /^[A-Za-z0-9_-]{43}$/
/** 64 hex characters: a grant for the administration (role.md). It can only be used to sign up by email. */
const DELEGATION = /^[0-9a-f]{64}$/

export const isDelegationToken = (code: string): boolean => DELEGATION.test(code)
export const isInviteCode = (value: unknown): value is string =>
    typeof value === "string" && (INVITATION.test(value) || DELEGATION.test(value))

const CODE_PREFIX = "code="
/** Whitespace and the invisible characters a chat app adds when a link is copied. */
const NOISE = /[\s\u200B-\u200D\u2060\uFEFF]+/

/** The code of `#code=...`, exactly as it is. Null for anything else, a cut-off link included. */
export function codeFromHash(hash: string): string | null {
    const value = hash.replace(/^#/, "")
    const code = value.startsWith(CODE_PREFIX) ? value.slice(CODE_PREFIX.length) : ""
    return isInviteCode(code) ? code : null
}

/** What somebody pasted: the code alone, the link, or a whole chat message with the link in it. */
export function codeFromInput(input: string): string | null {
    const words = input.split(NOISE).filter(Boolean)
    const linked = words.flatMap((word) => {
        const start = word.indexOf(`#${CODE_PREFIX}`)
        const found = start < 0 ? null : /^#code=([A-Za-z0-9_-]+)/.exec(word.slice(start))
        return found ? [found[1]] : []
    })
    // A link says for sure which part is the code. Without one the text has to be the code and nothing else.
    const candidates = linked.length > 0 ? linked : [words.join("")]
    const codes = new Set(candidates.filter(isInviteCode))
    return codes.size === 1 ? [...codes][0] : null
}

/* ---------- held in memory ---------- */

/**
 * `turn` goes up with every code that comes in, the same one included: a refusal is not always final (a trainer without a
 * free seat refuses as well), so whoever opens or pastes the same invitation again wants it checked again.
 */
export interface HeldInvite {
    code: string
    turn: number
}

let held: HeldInvite | null = null
let turns = 0
const listeners = new Set<() => void>()

const readHeld = (): HeldInvite | null => held
export const heldInvite = (): string | null => held?.code ?? null

export function holdInvite(code: string): void {
    if (!isInviteCode(code)) return
    held = { code, turn: ++turns }
    for (const listener of [...listeners]) listener()
}

/** `code`: only if it is still this one. A link opened in the meantime is kept. */
export function dropInvite(code: string | null = heldInvite()): void {
    if (held === null || held.code !== code) return
    held = null
    for (const listener of [...listeners]) listener()
}

function subscribe(listener: () => void): () => void {
    listeners.add(listener)
    return () => void listeners.delete(listener)
}

export const useHeldInvite = (): HeldInvite | null => useSyncExternalStore(subscribe, readHeld, () => null)

/**
 * Takes the code out of the address of /invite. "unreadable": an invitation link that was cut off or changed. An earlier
 * code is dropped then as well, so that the member never accepts another invitation than the one just opened. Any other
 * fragment, like the one of the skip link, is not ours.
 */
export function takeInviteFromAddress(): "taken" | "unreadable" | "none" {
    const { hash } = window.location
    if (!/^#code\b/.test(hash)) return "none"
    const code = codeFromHash(hash)
    scrubAddress(INVITE_PATH)
    if (code) holdInvite(code)
    else dropInvite()
    return code ? "taken" : "unreadable"
}

/** `turn` goes up with every link, so what came of an earlier one is not shown for it. */
export interface InviteLink {
    state: "unread" | ReturnType<typeof takeInviteFromAddress>
    turn: number
}

const UNREAD: InviteLink = { state: "unread", turn: 0 }
let link = UNREAD
let watchers = 0

/** Another link opened in the same tab only changes the fragment, without loading the page again. */
function watchAddress(listener: () => void): () => void {
    const read = () => {
        const state = takeInviteFromAddress()
        if (state === "none" && link.state !== "unread") return
        link = { state, turn: link.turn + 1 }
        listener()
    }
    window.addEventListener("hashchange", read)
    watchers++
    read()
    return () => {
        window.removeEventListener("hashchange", read)
        watchers--
        // Strict Mode subscribes again at once, and the address has been cleared by then.
        queueMicrotask(() => {
            if (watchers === 0) link = UNREAD
        })
    }
}

/** For the page the links lead to. Nothing is known, and nothing may be asked or said, while it is "unread". */
export const useInviteLink = (): InviteLink => useSyncExternalStore(watchAddress, () => link, () => UNREAD)

/* ---------- what this tab was doing ---------- */

export type InviteKind = "TRAINER" | "MEMBER" | "APPLICATION" | "DELEGATION"

const KINDS: readonly InviteKind[] = ["TRAINER", "MEMBER", "APPLICATION", "DELEGATION"]
const VISIT_KEY = "fitcore_invite_visit"

/**
 * Left behind before the page is lost to a login, so /invite can say how to go on. It names the sort of invitation and never
 * the invitation. `kind` is null when the server could not be asked.
 */
export interface InviteVisit {
    via: "signup" | "login"
    kind: InviteKind | null
}

export function rememberInviteVisit({ via, kind }: InviteVisit): void {
    try {
        tabStorage().setItem(VISIT_KEY, `${via}:${kind ?? ""}`)
    } catch {
        // storage blocked: /invite then shows its general text
    }
}

export function readInviteVisit(): InviteVisit | null {
    if (typeof window === "undefined") return null
    try {
        const [via, kind] = (tabStorage().getItem(VISIT_KEY) ?? "").split(":")
        if (via !== "signup" && via !== "login") return null
        return { via, kind: KINDS.find((item) => item === kind) ?? null }
    } catch {
        return null
    }
}

export function forgetInviteVisit(): void {
    try {
        tabStorage().removeItem(VISIT_KEY)
    } catch {
        // storage blocked: nothing was kept either
    }
}
