/**
 * Where the app keeps what belongs to the login of this page: an unfinished workout, drafts, answers, settings.
 *
 * In an ordinary page that is the browser's own storage, as always. In the page of a test role it is a part of this tab's
 * sessionStorage under the role's account, so a role never reads, changes or leaves anything among the owner's data. Once
 * the role has ended it is empty and takes nothing: a late answer cannot store what was just removed.
 */
import { getPersonaPage, isPersonaPage, PERSONA_DATA_PREFIX } from "./page"

function prefix(): string | null {
    const page = getPersonaPage()
    return page.mode === "active" ? `${PERSONA_DATA_PREFIX}${page.entry.userId}:` : null
}

function names(): string[] {
    const start = prefix()
    if (start === null) return []
    const storage = window.sessionStorage
    const keys = Array.from({ length: storage.length }, (_, index) => storage.key(index))
    return keys.flatMap((key) => (key?.startsWith(start) ? [key.slice(start.length)] : []))
}

function withKey<T>(name: string, run: (key: string) => T, ended: T): T {
    const start = prefix()
    return start === null ? ended : run(start + name)
}

const roleStorage: Storage = {
    get length() {
        return names().length
    },
    key: (index) => names()[index] ?? null,
    getItem: (name) => withKey(name, (key) => window.sessionStorage.getItem(key), null),
    setItem: (name, value) => withKey(name, (key) => window.sessionStorage.setItem(key, value), undefined),
    removeItem: (name) => withKey(name, (key) => window.sessionStorage.removeItem(key), undefined),
    clear: () => names().forEach((name) => roleStorage.removeItem(name)),
}

/** Use it wherever localStorage would be used for something that belongs to an account. Throws when storage is blocked. */
export const accountStorage = (): Storage => (isPersonaPage() ? roleStorage : localStorage)

/** The same for sessionStorage. */
export const tabStorage = (): Storage => (isPersonaPage() ? roleStorage : sessionStorage)
