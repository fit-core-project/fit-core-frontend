import { runForAccount } from "@/app/trainer/session"
import type { GrantType } from "./delegationAccessApi"
import accessApi from "./delegationAccessClient"

/**
 * Which grants this login holds, remembered so that a menu does not ask again every time it is drawn. In memory only, and
 * only good for choosing links: the screens behind them ask the server themselves.
 */

/** Long enough for going back and forth, short enough that a grant given or taken elsewhere shows up soon. */
const FRESH_MS = 5 * 60_000

interface Entry {
    login: string
    askedAt: number
    /** Null until the first answer. */
    grants: readonly GrantType[] | null
}

let entry: Entry | null = null
const listeners = new Set<() => void>()

function keep(next: Entry | null): void {
    entry = next
    for (const listener of [...listeners]) listener()
}

export function subscribeOwnGrants(listener: () => void): () => void {
    listeners.add(listener)
    return () => void listeners.delete(listener)
}

/** Null while nothing is known about this login. */
export const ownGrants = (login: string): readonly GrantType[] | null => (entry?.login === login ? entry.grants : null)

/**
 * Asks unless the answer is still fresh or on its way. The request belongs to no screen, so leaving one does not cancel it
 * for the next. `runForAccount` keeps the answer about an account that another tab signed in with from being kept here.
 */
export async function askOwnGrants(accountId: string, login: string): Promise<void> {
    if (entry?.login === login && Date.now() - entry.askedAt < FRESH_MS) return
    const asked: Entry = { login, askedAt: Date.now(), grants: ownGrants(login) }
    keep(asked)
    try {
        const access = await runForAccount(accountId, () => accessApi.getAccess())
        if (entry === asked) keep({ ...asked, grants: access?.grants ?? [] })
    } catch {
        // Nothing is offered on a guess. The next visit asks again.
        if (entry === asked) keep(null)
    }
}

/** Call when a grant may have started in this tab. */
export const forgetOwnGrants = (): void => keep(null)
