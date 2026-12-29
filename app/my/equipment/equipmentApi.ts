/**
 * /api/weight/equipment client (WEIGHT-api.md, GYM). Every call runs for one account, so a login in another tab can neither
 * read nor change someone else's equipment from this screen. Nothing is stored on the device or logged.
 */
import AxiosController from "@/lib/axios/AxiosController"
import { ContractError } from "@/app/trainer/contract"
import { runForAccount } from "@/app/trainer/session"
import { getExerciseCatalog } from "@/services/exerciseService"
import { isLoadUnit } from "@/utils/loadUnit"
import { type Equipment, type EquipmentWrite, type Exercise, mergeWeights, toExercises, toWrite } from "./equipmentModel"

export const EQUIPMENT_API = "/api/weight/equipment"

const isWeight = (value: unknown): value is number => typeof value === "number" && Number.isFinite(value) && value >= 0

function id(value: unknown, field: string): string {
    if (typeof value !== "string" || value.trim() === "") throw new ContractError(field)
    return value
}

const label = (value: unknown): string => (typeof value === "string" ? value.trim() : "")

/** Copies only the fields of the contract. The share flag is strict: a misread one could hide that others can see the row. */
export function parseEquipment(data: unknown): Equipment {
    if (typeof data !== "object" || data === null) throw new ContractError("equipment")
    const d = data as Record<string, unknown>
    if (typeof d.sharedWithTrainer !== "boolean") throw new ContractError("sharedWithTrainer")
    if (!Array.isArray(d.weightsKg) || !d.weightsKg.every(isWeight)) throw new ContractError("weightsKg")
    if (d.unitKg !== null && d.unitKg !== undefined && !isWeight(d.unitKg)) throw new ContractError("unitKg")
    const unit = d.unit ?? undefined
    // Taken for KG, the next save of the row would make it so.
    if (unit !== undefined && !isLoadUnit(unit)) throw new ContractError("unit")
    return {
        id: id(d.id, "id"),
        gymName: label(d.gymName),
        alias: label(d.alias),
        exerciseId: id(d.exerciseId, "exerciseId"),
        ...(unit ? { unit } : {}),
        unitKg: d.unitKg || null,
        weightsKg: mergeWeights(d.weightsKg),
        selected: d.selected === true,
        sharedWithTrainer: d.sharedWithTrainer,
    }
}

export function parseEquipmentList(data: unknown): Equipment[] {
    if (!Array.isArray(data)) throw new ContractError("equipment[]")
    return data.map(parseEquipment)
}

const at = (equipmentId: string) => `${EQUIPMENT_API}/${encodeURIComponent(equipmentId)}`

/** An answer about another row proves nothing about this one. */
function parseSame(data: unknown, equipmentId: string): Equipment {
    const saved = parseEquipment(data)
    if (saved.id !== equipmentId) throw new ContractError("id")
    return saved
}

const equipmentApi = {
    list: (accountId: string): Promise<Equipment[]> =>
        runForAccount(accountId, async () => parseEquipmentList(await AxiosController.get<unknown>(EQUIPMENT_API))),

    /** The contract has no idempotency key: sending one again registers it twice. See `findLostCreate`. */
    create: (accountId: string, write: EquipmentWrite): Promise<Equipment> =>
        runForAccount(accountId, async () => parseEquipment(await AxiosController.post<unknown>(EQUIPMENT_API, toWrite(write)))),

    update: (accountId: string, equipmentId: string, write: EquipmentWrite): Promise<Equipment> =>
        runForAccount(accountId, async () => parseSame(await AxiosController.put<unknown>(at(equipmentId), toWrite(write)), equipmentId)),

    /** Uses it for its exercise instead of the one used so far. */
    select: (accountId: string, equipmentId: string): Promise<Equipment> =>
        runForAccount(accountId, async () => {
            const saved = parseSame(await AxiosController.post<unknown>(`${at(equipmentId)}/select`), equipmentId)
            if (!saved.selected) throw new ContractError("selected")
            return saved
        }),

    /** Any other answer, a 200 page from a proxy included, does not prove that it was deleted. */
    remove: (accountId: string, equipmentId: string): Promise<void> =>
        runForAccount(accountId, async () => {
            await AxiosController.delete<unknown>(at(equipmentId), { validateStatus: (status) => status === 204 })
        }),

    /**
     * For a trainer: what a linked member has chosen to share. The server checks the link, the workout share and the
     * member's choice every time. It takes the link's id (WEIGHT-links.md), so no account id of a member is needed here.
     * Rows that are not marked as shared are dropped.
     */
    listShared: (accountId: string, linkId: string): Promise<Equipment[]> =>
        runForAccount(accountId, async () =>
            parseEquipmentList(await AxiosController.get<unknown>(`/api/weight/members/${encodeURIComponent(linkId)}/equipment`)).filter(
                (item) => item.sharedWithTrainer,
            ),
        ),

    exercises: (accountId: string): Promise<Exercise[]> => runForAccount(accountId, async () => toExercises(await getExerciseCatalog())),
}

export default equipmentApi
