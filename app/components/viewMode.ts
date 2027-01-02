/**
 * Which modes the signed-in account may open, as the server says. Kept in memory for one login only: another account, or
 * signing in again, starts without an answer and with the personal menu.
 *
 * GET and PUT /api/v1/auth/mode (role.md, section 4). A server without it, and the page of a test role, for which that
 * route is closed, are asked for the account role instead. Then only this tab remembers the choice.
 */
import { create } from "zustand"
import AxiosController from "@/lib/axios/AxiosController"
import { VIEW_MODE_PATH } from "@/lib/axios/viewModePath"
import { isPersonaPage } from "@/lib/persona/page"
import { ContractError } from "@/app/trainer/contract"
import { classifyTrainerError } from "@/app/trainer/errors"
import { runForAccount } from "@/app/trainer/session"
import { httpStatusOf } from "@/utils/activeWorkout"
import type { Mode } from "./modes"

const ROLE_PATH = "/api/trainer/me"

const SERVER_NAME = { personal: "MEMBER", trainer: "TRAINER", admin: "ADMIN" } as const satisfies Record<Mode, string>
const MODES = Object.keys(SERVER_NAME) as Mode[]

export interface ViewMode {
    /** What this app has screens for and the server accepts from this login. Always with "personal". */
    modes: readonly Mode[]
    chosen: Mode
    /** The server remembers the choice of this login. */
    kept: boolean
    /** Only the owner has the AI budget in the admin menu. */
    owner: boolean
}

type Fields = Record<string, unknown>

function fields(value: unknown, name: string): Fields {
    if (typeof value !== "object" || value === null || Array.isArray(value)) throw new ContractError(name)
    return value as Fields
}

function modeNamed(value: unknown, name: string): Mode {
    const mode = MODES.find((candidate) => SERVER_NAME[candidate] === value)
    if (!mode) throw new ContractError(name)
    return mode
}

/**
 * `availableModes` alone is not enough: it has every mode up to the highest one, so an operator has ADMIN and TRAINER
 * without any screen of this app being open. Only `access` says what would answer. The owner is a trainer with it, and
 * app/trainer/actingRole.ts makes the trainer screens show that.
 */
export function parseViewMode(data: unknown): ViewMode {
    const { mode, availableModes, access, owner } = fields(data, "mode")
    if (!Array.isArray(availableModes)) throw new ContractError("availableModes")
    const open = fields(access, "access")
    return {
        modes: MODES.filter((name) => name === "personal" || (availableModes.includes(SERVER_NAME[name]) && open[name] === true)),
        chosen: modeNamed(mode, "mode"),
        kept: true,
        owner: owner === true,
    }
}

/** From GET /api/trainer/me. */
export function viewModeOfRole(data: unknown): ViewMode {
    const { role, owner } = fields(data, "me")
    const own = modeNamed(role, "role")
    return { modes: own === "personal" ? [own] : ["personal", own], chosen: own, kept: false, owner: own === "admin" && owner === true }
}

async function askViewMode(accountId: string): Promise<ViewMode> {
    const get = (path: string) => runForAccount(accountId, () => AxiosController.get<unknown>(path))
    if (!isPersonaPage()) {
        try {
            return parseViewMode(await get(VIEW_MODE_PATH))
        } catch (error) {
            // Whatever the server answered instead, the role is still known. Without any answer there is nothing to go by.
            if (httpStatusOf(error) === null && !(error instanceof ContractError)) throw error
        }
    }
    return viewModeOfRole(await get(ROLE_PATH))
}

interface ViewModeState {
    /** `loginKeyOf` the login that everything here is about. */
    login: string | null
    view: ViewMode | null
    /** The mode of the last screen that belongs to one, for the screens that every mode shares. */
    last: Mode | null
}

const EMPTY: Omit<ViewModeState, "login"> = { view: null, last: null }

export const useViewModeStore = create<ViewModeState>()(() => ({ login: null, ...EMPTY }))

/** A role can be given or taken while the app stays open. */
const MAX_AGE_MS = 5 * 60_000
let answeredAt = 0
let running: object | null = null
let press = 0

function settle(login: string, view: ViewMode | null): void {
    if (useViewModeStore.getState().login !== login) return
    answeredAt = Date.now()
    useViewModeStore.setState({ view })
}

/** Asks once for everything that shows the mode. Without an answer the next screen asks again. Never rejects. */
export async function refreshViewMode(login: string, accountId: string, force = false): Promise<void> {
    const state = useViewModeStore.getState()
    if (state.login !== login) {
        running = null
        useViewModeStore.setState({ login, ...EMPTY })
    } else if (running || (state.view && !force && Date.now() - answeredAt < MAX_AGE_MS)) {
        return
    }
    const run = {}
    running = run
    const before = press
    try {
        const view = await askViewMode(accountId)
        // A choice made in the meantime is newer than this answer.
        if (running === run) settle(login, press === before ? view : { ...view, chosen: useViewModeStore.getState().view?.chosen ?? view.chosen })
    } catch (error) {
        // Refused: menus of a role the account may no longer have must not stay. A lost connection says nothing.
        if (running === run && ["forbidden", "unauthorized", "session"].includes(classifyTrainerError(error))) settle(login, null)
    } finally {
        if (running === run) running = null
    }
}

export function rememberMode(login: string, mode: Mode): void {
    const state = useViewModeStore.getState()
    if (state.login === login && state.last !== mode) useViewModeStore.setState({ last: mode })
}

/** The screen opens at once and does not wait for this: the mode is no permission, so nothing depends on the answer. */
export async function chooseMode(login: string, accountId: string, mode: Mode): Promise<void> {
    const { login: current, view } = useViewModeStore.getState()
    if (current !== login || !view) return
    const isNew = view.chosen !== mode
    useViewModeStore.setState({ last: mode, view: { ...view, chosen: mode } })
    if (!view.kept || !isNew) return
    const mine = ++press
    try {
        const answer = await runForAccount(accountId, () => AxiosController.put<unknown>(VIEW_MODE_PATH, { mode: SERVER_NAME[mode] }))
        if (mine === press) settle(login, parseViewMode(answer))
    } catch {
        // Not allowed any more, or not saved. What the account may open now decides what the menus show. If somebody else has
        // signed in since, the menus are theirs and asking for this login would empty them.
        if (mine === press && useViewModeStore.getState().login === login) await refreshViewMode(login, accountId, true)
    }
}
