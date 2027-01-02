/**
 * Where the app keeps what belongs to the login of this page: an unfinished workout, drafts, answers, settings.
 *
 * That is the browser's own storage. Only a tab quarantined from an old test role (see page.ts) has none: it reads nothing of
 * the real account, and nothing from it is kept.
 */
import { isPersonaPage } from "./page"

const NO_STORAGE: Storage = {
    length: 0,
    key: () => null,
    getItem: () => null,
    setItem: () => {},
    removeItem: () => {},
    clear: () => {},
}

/** Use it wherever localStorage would be used for something that belongs to an account. Throws when storage is blocked. */
export const accountStorage = (): Storage => (isPersonaPage() ? NO_STORAGE : localStorage)

/** The same for sessionStorage. */
export const tabStorage = (): Storage => (isPersonaPage() ? NO_STORAGE : sessionStorage)
