"use client"

import { useRef, useState } from "react"
import { classifyTrainerError, trainerErrorMessage } from "@/app/trainer/errors"
import { SessionChangedError } from "@/app/trainer/session"
import { useAccountResource } from "@/app/trainer/useAccountResource"
import { httpStatusOf } from "@/utils/activeWorkout"
import { requestOutcome } from "@/utils/requestOutcome"
import equipmentApi from "./equipmentApi"
import { type Equipment, type EquipmentFields, type EquipmentWrite, findLostCreate, MAX_EQUIPMENT, toUpdate, withSaved } from "./equipmentModel"

export type Result = { kind: "done" } | { kind: "failed"; message: string } | { kind: "ignored" }

/** A registration that was sent and never answered. Nothing is registered until the member has seen what became of it. */
export interface LostCreate {
    write: EquipmentWrite
    /** What was there before it was sent. */
    knownIds: ReadonlySet<string>
    check: "checking" | "failed" | "missing"
}

export type CreateResult = Result | { kind: "lost" }

export type EquipmentAction = "save" | "select" | "share" | "delete" | "rename"

const DONE: Result = { kind: "done" }
const failed = (message: string): Result => ({ kind: "failed", message })

const GONE = "이미 삭제된 장비예요. 목록을 새로 불러왔어요."
const NOT_SENT = "지금 저장된 내용을 확인하지 못해서 아무것도 바꾸지 않았어요. 잠시 뒤 다시 시도해 주세요."

/** `uncertain`: what to say when the server may have done it. */
function failureMessage(error: unknown, uncertain: string): string {
    if (!(error instanceof SessionChangedError)) {
        if (requestOutcome(error) === "unknown") return uncertain
        if (httpStatusOf(error) === 409) return `저장하지 않았어요. 장비는 ${MAX_EQUIPMENT}대까지 등록할 수 있으니, 쓰지 않는 장비를 지운 뒤 다시 등록해 주세요.`
        if (httpStatusOf(error) === 400) return "저장하지 않았어요. 적은 내용을 확인해 주세요."
    }
    return trainerErrorMessage("load", classifyTrainerError(error))
}

/**
 * The equipment of one account and everything that changes it. One change runs at a time and is sent once per press. After
 * each one the list is read again, because only the server knows which equipment is in use for an exercise.
 */
export function useEquipment(accountId: string) {
    const list = useAccountResource(accountId, equipmentApi.list)
    const [busy, setBusy] = useState<{ action: EquipmentAction; id: string | null } | null>(null)
    const [lost, setLost] = useState<LostCreate | null>(null)
    // State updates only on the next render; two taps in one frame would both pass a state check.
    const lock = useRef(false)

    async function exclusive<T>(action: EquipmentAction, id: string | null, task: () => Promise<T>): Promise<T | { kind: "ignored" }> {
        if (lock.current) return { kind: "ignored" }
        lock.current = true
        setBusy({ action, id })
        try {
            return await task()
        } finally {
            lock.current = false
            setBusy(null)
        }
    }

    const accept = (saved: Equipment) => list.mutate((items) => withSaved(items, saved))

    /** The rows as they are on the server now. Also shown, so a refused change explains itself. */
    const readNow = async (): Promise<Equipment[]> => {
        const items = await equipmentApi.list(accountId)
        list.mutate(() => items)
        return items
    }

    /** Changes one row, starting from what the server has now. */
    const change = async (id: string, build: (current: Equipment) => EquipmentWrite, uncertain: string): Promise<Equipment | Result> => {
        let current: Equipment | undefined
        try {
            current = (await readNow()).find((item) => item.id === id)
        } catch (error) {
            return failed(failureMessage(error, NOT_SENT))
        }
        if (!current) return failed(GONE)
        try {
            const saved = await equipmentApi.update(accountId, id, build(current))
            accept(saved)
            return saved
        } catch (error) {
            return failed(httpStatusOf(error) === 404 ? GONE : failureMessage(error, uncertain))
        } finally {
            list.reload()
        }
    }

    const settle = async (sent: Omit<LostCreate, "check">): Promise<CreateResult> => {
        setLost({ ...sent, check: "checking" })
        try {
            const found = findLostCreate(sent.write, sent.knownIds, await readNow())
            setLost(found ? null : { ...sent, check: "missing" })
            return found ? DONE : { kind: "lost" }
        } catch {
            setLost({ ...sent, check: "failed" })
            return { kind: "lost" }
        }
    }

    const send = async (write: EquipmentWrite, knownIds: ReadonlySet<string>, again: boolean): Promise<CreateResult> => {
        try {
            const saved = await equipmentApi.create(accountId, write)
            accept(saved)
            setLost(null)
            list.reload()
            return DONE
        } catch (error) {
            const certain = error instanceof SessionChangedError || requestOutcome(error) === "refused"
            // Only reads follow an unanswered registration. Whether to send it again is up to the member.
            if (!certain) return settle({ write, knownIds })
            // A refused second try says nothing about the first one, unless the values themselves were refused.
            if (again && httpStatusOf(error) === 400) setLost(null)
            return failed(failureMessage(error, ""))
        }
    }

    return {
        list,
        busy,
        lost,

        create: (write: EquipmentWrite): Promise<CreateResult> =>
            lost ? Promise.resolve({ kind: "ignored" }) : exclusive("save", null, () => send(write, new Set(list.data?.map((item) => item.id)), false)),

        checkLost: (): Promise<CreateResult> => (lost ? exclusive("save", null, () => settle(lost)) : Promise.resolve({ kind: "ignored" })),

        /** Possible only after the list was read and did not have it. */
        resendLost: (): Promise<CreateResult> =>
            lost?.check === "missing" ? exclusive("save", null, () => send(lost.write, lost.knownIds, true)) : Promise.resolve({ kind: "ignored" }),

        dropLost: () => {
            if (lock.current) return
            setLost(null)
            list.reload()
        },

        update: (id: string, fields: EquipmentFields): Promise<Result> =>
            exclusive("save", id, async () => {
                const saved = await change(
                    id,
                    (current) => toUpdate(current, fields),
                    "저장됐는지 확인하지 못했어요. 다시 저장해도 두 번 등록되지 않아요.",
                )
                return "kind" in saved ? saved : DONE
            }),

        setShared: (id: string, shared: boolean): Promise<Result> =>
            exclusive("share", id, async () => {
                const uncertain = shared
                    ? "공유가 켜졌는지 확인하지 못했어요. 목록에서 공유 상태를 확인해 주세요."
                    : "공유가 꺼졌는지 확인하지 못했어요. 목록에서 공유 상태를 확인하고, 아직 공유 중이면 다시 꺼 주세요."
                const saved = await change(id, (current) => toUpdate(current, { sharedWithTrainer: shared }), uncertain)
                if ("kind" in saved) return saved
                return saved.sharedWithTrainer === shared ? DONE : failed(uncertain)
            }),

        select: (id: string): Promise<Result> =>
            exclusive("select", id, async () => {
                try {
                    accept(await equipmentApi.select(accountId, id))
                    return DONE
                } catch (error) {
                    return failed(httpStatusOf(error) === 404 ? GONE : failureMessage(error, "바뀌었는지 확인하지 못했어요. 목록에서 사용 중인 장비를 확인해 주세요."))
                } finally {
                    list.reload()
                }
            }),

        remove: (id: string): Promise<Result> =>
            exclusive("delete", id, async () => {
                try {
                    await equipmentApi.remove(accountId, id)
                } catch (error) {
                    // Already gone is what the member asked for.
                    if (httpStatusOf(error) !== 404) return failed(failureMessage(error, "삭제됐는지 확인하지 못했어요. 목록을 확인하고, 남아 있으면 다시 삭제해 주세요."))
                } finally {
                    list.reload()
                }
                list.mutate((items) => items.filter((item) => item.id !== id))
                return DONE
            }),

        /** The server has no gym of its own, so its name is changed on every row. Stops at the first one that fails. */
        renameGym: (from: string, to: string): Promise<Result> =>
            exclusive("rename", null, async () => {
                let rows: Equipment[]
                try {
                    rows = (await readNow()).filter((item) => item.gymName === from)
                } catch (error) {
                    return failed(failureMessage(error, NOT_SENT))
                }
                if (rows.length === 0) return failed("이 헬스장에 등록한 장비가 없어요. 목록을 새로 불러왔어요.")
                let renamed = 0
                try {
                    for (const row of rows) {
                        accept(await equipmentApi.update(accountId, row.id, toUpdate(row, { gymName: to })))
                        renamed += 1
                    }
                    return DONE
                } catch (error) {
                    const reason = failureMessage(error, "연결이 끊겼어요.")
                    return failed(`장비 ${rows.length}개 중 ${renamed}개만 이름을 바꿨어요. ${reason} 다시 누르면 남은 장비를 이어서 바꿔요.`)
                } finally {
                    list.reload()
                }
            }),
    }
}
