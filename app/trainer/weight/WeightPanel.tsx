"use client"

import { useCallback, useMemo, useState } from "react"
import { Button, ButtonLink, EmptyState, Notice, Section, Skeleton, Surface } from "@/components/ui"
import { getKstToday } from "@/utils/date"
import { type Outcome, OutcomeNotice } from "../members/useMembershipAction"
import { ConfirmSheet, RefreshButton } from "../shared"
import type { AccountResource } from "../useAccountResource"
import { ExercisePicker } from "./ExercisePicker"
import { equipmentName, equipmentWeights, PrescriptionForm, type ServerCopy } from "./PrescriptionForm"
import { PrescriptionSummary } from "./PrescriptionSummary"
import { type LiveRead, useLiveRead } from "./useLiveRead"
import { useOneAtATime } from "./useOneAtATime"
import weightApi, { type Exercise, type Prescription, type PrescriptionBody, type SharedEquipment } from "./weightApi"
import {
    checkForm,
    classifyWeightError,
    EQUIPMENT_PATH,
    exerciseNames,
    type FormValues,
    isDenied,
    isUnanswered,
    samePrescription,
    toForm,
    upsertPrescription,
    weightErrorText,
    writeErrorText,
} from "./weightModel"
import { WeightHistory } from "./WeightHistory"

/** As often as an open shared record is checked. The server refuses at once; this is how soon the screen notices. */
export const RECHECK_MS = 15_000

type Editor = { step: "pick" } | { step: "edit"; exerciseId: string; base: Prescription | null; values: FormValues }

/**
 * One member's prescriptions and results. Mount with a key per link: nothing of one member may carry over to another.
 * Everything here ends the moment the member stops sharing, the draft included.
 */
export function WeightPanel({
    accountId,
    linkId,
    memberName,
    catalog,
}: {
    accountId: string
    linkId: string
    memberName: string
    catalog: AccountResource<Exercise[]>
}) {
    const load = useCallback(() => weightApi.memberPrescriptions(accountId, linkId), [accountId, linkId])
    const live = useLiveRead(load, RECHECK_MS)
    const loadEquipment = useCallback(() => weightApi.memberEquipment(accountId, linkId), [accountId, linkId])
    // Each machine is shared on its own, so it can end while the prescriptions stay readable.
    const equipment = useLiveRead(loadEquipment, RECHECK_MS)

    const [editor, setEditor] = useState<Editor | null>(null)
    const [removing, setRemoving] = useState<Prescription | null>(null)
    const [outcome, setOutcome] = useState<Outcome | null>(null)
    const { busy, run } = useOneAtATime()

    const today = getKstToday()
    const names = useMemo(() => new Map((catalog.data ?? []).map(({ id, name }) => [id, name])), [catalog.data])

    if (live.status === "denied" && (editor || removing || outcome)) {
        setEditor(null)
        setRemoving(null)
        setOutcome(null)
    }

    /** After a failure that leaves the result open, the list is read again and says what is true. */
    const write = (action: "save" | "delete", request: () => Promise<void>) =>
        run(async () => {
            setOutcome(null)
            try {
                await request()
            } catch (cause) {
                const kind = classifyWeightError(cause)
                if (action === "delete" && kind === "notFound") setOutcome({ tone: "info", text: "이미 없는 처방이에요." })
                else setOutcome({ tone: "danger", text: writeErrorText(kind, action) })
                if (isDenied(kind) || isUnanswered(kind) || kind === "conflict") live.refresh()
            }
            setRemoving(null)
        })

    const save = (draft: Extract<Editor, { step: "edit" }>, body: PrescriptionBody) =>
        void write("save", async () => {
            const saved = await weightApi.savePrescription(accountId, linkId, draft.exerciseId, body)
            live.apply((rows) => upsertPrescription(rows, saved))
            setEditor(null)
            setOutcome({ tone: "info", text: "처방을 저장했어요. 회원이 공유를 켜 둔 동안 회원 화면에도 보여요." })
        })

    const remove = (target: Prescription) =>
        void write("delete", async () => {
            await weightApi.deletePrescription(accountId, linkId, target.exerciseId)
            live.apply((rows) => rows.filter((row) => row.exerciseId !== target.exerciseId))
            setOutcome({ tone: "info", text: "처방을 지웠어요." })
        })

    if (live.status === "denied") {
        return (
            <EmptyState
                title="지금은 볼 수 없어요"
                body="회원이 무게 공유를 켜야 처방하고 기록을 볼 수 있어요. 공유를 껐거나 연결이 끝났을 수도 있어요."
                action={<Button onClick={live.reload}>다시 확인</Button>}
            />
        )
    }

    const rows = live.data
    const edit = (exerciseId: string) => {
        const base = rows?.find((row) => row.exerciseId === exerciseId) ?? null
        setOutcome(null)
        setEditor({ step: "edit", exerciseId, base, values: toForm(base) })
    }
    const labels = exerciseNames([...(rows ?? []).map((row) => row.exerciseId), ...(editor?.step === "edit" ? [editor.exerciseId] : [])], names)
    const nameOf = (exerciseId: string) => labels.get(exerciseId) ?? ""

    return (
        <div className="page-grid">
            <ConfirmSheet
                open={removing !== null && live.status === "ready"}
                title="이 처방을 지울까요?"
                description={removing ? `${memberName} · ${nameOf(removing.exerciseId)}` : ""}
                confirmLabel="처방 지우기"
                danger
                busy={busy}
                onConfirm={() => removing && remove(removing)}
                onClose={() => {
                    if (!busy) setRemoving(null)
                }}
            >
                <p className="text-body-sm text-ink">회원 화면에서도 사라져요. 회원이 남긴 기록은 그대로예요.</p>
            </ConfirmSheet>

            <div className="page-stack">
                <OutcomeNotice outcome={outcome} />

                <Section
                    title="무게 처방"
                    action={<RefreshButton resource={{ loading: live.status === "loading", reload: live.reload }} label="무게 처방" />}
                >
                    {live.status === "loading" && <Skeleton className="h-40 rounded-panel" />}
                    {live.status === "error" && (
                        <Notice tone="danger" title="처방을 불러오지 못했어요">
                            <p>{weightErrorText(live.error)}</p>
                            {editor?.step === "edit" && <p>적던 내용은 아래에 그대로 있어요.</p>}
                            <Button className="mt-2" onClick={live.reload}>
                                다시 불러오기
                            </Button>
                        </Notice>
                    )}

                    {/* Out of sight while access is being confirmed. What was typed stays in the state above. */}
                    {live.status !== "loading" && editor?.step === "pick" && (
                        <ExercisePicker
                            catalog={catalog}
                            prescribed={new Set(rows?.map((row) => row.exerciseId))}
                            onPick={(exercise) => edit(exercise.id)}
                            onCancel={() => setEditor(null)}
                        />
                    )}
                    {live.status !== "loading" && editor?.step === "edit" && (
                        <PrescriptionForm
                            values={editor.values}
                            base={editor.base}
                            server={serverCopy(editor, rows, today)}
                            equipment={(rows && equipment.data ? equipment.data : []).filter((item) => item.exerciseId === editor.exerciseId)}
                            memberName={memberName}
                            exerciseName={nameOf(editor.exerciseId)}
                            today={today}
                            busy={busy}
                            onChange={(values) => setEditor({ ...editor, values })}
                            onSave={(body) => save(editor, body)}
                            onCancel={() => setEditor(null)}
                        />
                    )}

                    {rows && !editor && (
                        <>
                            {rows.length === 0 ? (
                                <EmptyState title="아직 처방이 없어요" body="운동을 고르고 무게와 횟수를 정해 주세요." />
                            ) : (
                                <Surface>
                                    <ul className="flex flex-col divide-y divide-hairline">
                                        {rows.map((row) => (
                                            <li key={row.exerciseId} className="flex flex-col gap-2 py-4 first:pt-0 last:pb-0">
                                                <PrescriptionSummary name={nameOf(row.exerciseId)} item={row} today={today} />
                                                <div className="-ml-3 flex gap-1">
                                                    <Button
                                                        variant="ghost"
                                                        disabled={busy}
                                                        aria-label={`${nameOf(row.exerciseId)} 처방 수정`}
                                                        onClick={() => edit(row.exerciseId)}
                                                    >
                                                        수정
                                                    </Button>
                                                    <Button
                                                        variant="danger-ghost"
                                                        disabled={busy}
                                                        aria-label={`${nameOf(row.exerciseId)} 처방 지우기`}
                                                        onClick={() => {
                                                            setOutcome(null)
                                                            setRemoving(row)
                                                        }}
                                                    >
                                                        지우기
                                                    </Button>
                                                </div>
                                            </li>
                                        ))}
                                    </ul>
                                </Surface>
                            )}
                            <Button
                                variant="primary"
                                size="lg"
                                block
                                disabled={busy}
                                onClick={() => {
                                    setOutcome(null)
                                    setEditor({ step: "pick" })
                                }}
                            >
                                운동 골라 처방하기
                            </Button>
                        </>
                    )}
                </Section>
            </div>

            {rows && (
                <div className="page-stack">
                    <WeightHistory
                        accountId={accountId}
                        linkId={linkId}
                        prescriptions={rows}
                        catalog={names}
                        today={today}
                        onDenied={live.refresh}
                    />
                    <EquipmentSection equipment={equipment} catalog={names} />
                </div>
            )}
        </div>
    )
}

/** What the latest read says about the prescription in the form. After an unanswered save it may already be there. */
function serverCopy(editor: Extract<Editor, { step: "edit" }>, rows: readonly Prescription[] | null, today: string): ServerCopy {
    if (!rows) return "same"
    const now = rows.find((row) => row.exerciseId === editor.exerciseId) ?? null
    if (samePrescription(now, editor.base)) return "same"
    return samePrescription(now, checkForm(editor.values, editor.base, today).body) ? "saved" : "changed"
}

/** The member's machines, each shared by the member on the equipment screen. Prescribing works without any. */
function EquipmentSection({ equipment, catalog }: { equipment: LiveRead<SharedEquipment[]>; catalog: ReadonlyMap<string, string> }) {
    const names = exerciseNames(
        (equipment.data ?? []).map((item) => item.exerciseId),
        catalog,
    )
    return (
        <Section title="회원이 공유한 장비">
            {equipment.status === "loading" ? (
                <Skeleton className="h-24 rounded-panel" />
            ) : equipment.status === "error" ? (
                <Notice tone="danger" title="장비를 불러오지 못했어요">
                    <p>{weightErrorText(equipment.error)}</p>
                    <Button className="mt-2" onClick={equipment.reload}>
                        다시 불러오기
                    </Button>
                </Notice>
            ) : (
                <Surface tone="sunken">
                    {equipment.data && equipment.data.length > 0 ? (
                        <ul className="flex flex-col gap-3">
                            {equipment.data.map((item) => (
                                <li key={item.id}>
                                    <p className="text-body-sm font-bold break-words text-ink">{equipmentName(item)}</p>
                                    <p className="text-body-sm break-words text-ink-2 tabular-nums">
                                        {[item.exerciseId === null ? null : names.get(item.exerciseId), equipmentWeights(item)].filter(Boolean).join(" · ")}
                                    </p>
                                </li>
                            ))}
                        </ul>
                    ) : (
                        <p className="text-body-sm text-ink-2">볼 수 있는 장비가 없어요. 회원이 장비를 하나씩 골라 공유하면 여기에 보여요.</p>
                    )}
                </Surface>
            )}
            <ButtonLink href={EQUIPMENT_PATH} prefetch={false} className="self-start">
                내 헬스장 장비 관리
            </ButtonLink>
        </Section>
    )
}
