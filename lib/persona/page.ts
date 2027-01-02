/**
 * The owner's test roles are gone. What is left is the quarantine of a tab that an older version had opened one in.
 *
 * Such a tab keeps its record in sessionStorage. What was typed or saved there belongs to a test account, so the page must
 * never go on as the real one by itself: it has no login, sends nothing and stores nothing until the button of
 * PersonaBoundary is pressed. Only the mark is removed then. Whatever else the role left in the tab stays where it is, under
 * names that nothing reads any more.
 *
 * It is decided once, while the page loads. Every request, login and storage helper asks `isPersonaPage` first.
 */

/** sessionStorage of the tab: the open role of an older version, or why it had ended. */
export const PERSONA_KEY = "fitcore_persona"
/** What replaces it. Older versions cannot read it as a role either, so a rollback does not bring one back. */
const RETIRED = JSON.stringify({ ended: "retired" })

export interface PersonaPage {
    /** "ended": quarantined. */
    mode: "owner" | "ended"
}

export const OWNER_PAGE: PersonaPage = { mode: "owner" }
const QUARANTINED: PersonaPage = { mode: "ended" }

/** Whatever the record says, readable or not: the tab was no page of the real account when it was written. */
function hasRecord(): boolean {
    try {
        return typeof window.sessionStorage.getItem(PERSONA_KEY) === "string"
    } catch {
        // Storage blocked: no role was ever opened in it.
        return false
    }
}

function load(): PersonaPage {
    if (typeof window === "undefined" || !hasRecord()) return OWNER_PAGE
    try {
        // The mark stays, the token of the role does not.
        window.sessionStorage.setItem(PERSONA_KEY, RETIRED)
    } catch {
        // The record is still there, and it is never read for more than its presence.
    }
    return QUARANTINED
}

const page = load()

export const getPersonaPage = (): PersonaPage => page

/** True in a quarantined tab. Whoever asks must not treat such a page as the real account's. */
export const isPersonaPage = (): boolean => page.mode !== "owner"

/** Pressed by the person in front of the tab, so it may be theirs again. A full load: nothing in memory goes along. */
export function returnToOwner(): void {
    try {
        window.sessionStorage.removeItem(PERSONA_KEY)
    } catch {
        // The next page is quarantined again.
    }
    window.location.replace("/")
}

/** A page that the browser brings back may be from before the tab was quarantined, or released. Mount it once. */
export function watchPersona(): () => void {
    const onPageShow = ({ persisted }: PageTransitionEvent) => {
        if (!persisted || hasRecord() === isPersonaPage()) return
        document.documentElement.style.visibility = "hidden"
        window.location.reload()
    }
    window.addEventListener("pageshow", onPageShow)
    return () => window.removeEventListener("pageshow", onPageShow)
}
