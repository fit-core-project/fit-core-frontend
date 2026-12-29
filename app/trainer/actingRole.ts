/**
 * The owner as a trainer. GET /api/trainer/me keeps answering ADMIN with `owner: true` in every mode, so the trainer screens
 * need a role of their own to show. It is worked out here and nowhere else, and it only chooses screens: the server checks
 * every request again and answers with the members of this account alone.
 *
 * Only `access.trainer` of GET /api/v1/auth/mode opens it, and only for the owner. A delegated admin, a member and a test
 * role stay what the server calls them, without another request. Whatever belongs to the owner as an admin (/admin, the
 * test roles, the AI budget) must go on with the role from the server, so never pass this one there.
 */
import { useViewModeStore, parseViewMode, type ViewMode } from "@/app/components/viewMode"
import { useLoginKey } from "@/hooks/useLogin"
import { VIEW_MODE_PATH } from "@/lib/axios/viewModePath"
import { isPersonaPage } from "@/lib/persona/page"
import { httpStatusOf } from "@/utils/activeWorkout"
import type { TrainerRole } from "./contract"

interface Identity {
    role: TrainerRole
    owner?: boolean
}

const isOwner = ({ role, owner }: Identity): boolean => role === "ADMIN" && owner === true && !isPersonaPage()

const isOpenIn = ({ owner, modes }: ViewMode): boolean => owner && modes.includes("trainer")

/** What a server says that has no modes, or none for this login. Anything else that fails is no answer to the question. */
const CLOSED: readonly (number | null)[] = [401, 403, 404]

/**
 * For a screen of the trainer area, which is always in the trainer mode where there is one. `me` is the answer of
 * GET /api/trainer/me and `get` the caller's own request, so that its account check and its signal hold for this one too.
 *
 * The mode that was chosen does not matter here: its PUT may still be on the way, and a bookmark comes without any choice.
 */
export async function actAsTrainer<T extends Identity>(me: T, get: (path: string) => Promise<unknown>): Promise<T> {
    if (!isOwner(me)) return me
    try {
        return isOpenIn(parseViewMode(await get(VIEW_MODE_PATH))) ? { ...me, role: "TRAINER" } : me
    } catch (error) {
        if (CLOSED.includes(httpStatusOf(error))) return me
        throw error
    }
}

/** For a screen that every mode shares, like /my. There the owner is a trainer only while that is the mode of the menus. */
export function useActingRole<T extends Identity>(me: T | null): T | null {
    const login = useLoginKey()
    const asTrainer = useViewModeStore(
        ({ login: known, view, last }) => login !== null && known === login && view !== null && isOpenIn(view) && (last ?? view.chosen) === "trainer",
    )
    return me && asTrainer && isOwner(me) ? { ...me, role: "TRAINER" } : me
}
