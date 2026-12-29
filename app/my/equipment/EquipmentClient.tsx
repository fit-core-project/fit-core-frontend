"use client"

import { useEffect, useRef, useState } from "react"
import { Check, Copy, Dumbbell, Pencil, Plus, Share2, Trash2 } from "lucide-react"
import { toast } from "sonner"
import { trainerErrorMessage } from "@/app/trainer/errors"
import { isTrainerEnabled } from "@/app/trainer/flag"
import { ConfirmSheet } from "@/app/trainer/shared"
import { useAccountResource } from "@/app/trainer/useAccountResource"
import { Button, ButtonLink, EmptyState, Notice, Section, Sheet, Skeleton, Surface, Tag, TextField, ToggleChip } from "@/components/ui"
import { useLoginKey, useSignedIn } from "@/hooks/useLogin"
import { useSettingsStore } from "@/store/settingsStore"
import { LOAD_UNIT_LABEL } from "@/utils/loadUnit"
import equipmentApi from "./equipmentApi"
import { EquipmentForm } from "./EquipmentForm"
import { type Equipment, type EquipmentFields, gymNamesOf, groupByExercise, NAME_MAX_LENGTH, toOwnCopy, weightsSummary, type WeightUnit } from "./equipmentModel"
import { ImportEntry, ImportSheet } from "./SharedImport"
import { type LostCreate, type Result, useEquipment } from "./useEquipment"

/** /my needs a login (ProtectedContent). Keyed by it, so nothing of one account stays for the next one. */
export default function EquipmentClient() {
    const login = useLoginKey()
    const signedIn = useSignedIn()
    if (!signedIn || signedIn.demo) return <LoadingBlock />
    return <EquipmentHome key={login} accountId={signedIn.accountId} />
}

function LoadingBlock() {
    return (
        <div className="flex flex-col gap-3" aria-busy="true">
            <span className="sr-only">장비를 불러오는 중…</span>
            <Skeleton className="h-11 w-40" />
            <Skeleton className="h-32 w-full rounded-panel" />
            <Skeleton className="h-32 w-full rounded-panel" />
        </div>
    )
}

type Open =
    | { sheet: "import" }
    | { sheet: "new"; initial?: EquipmentFields; fromMember?: boolean }
    | { sheet: "edit" | "more" | "share" | "delete"; item: Equipment }
    | { sheet: "rename"; gym: string }

function EquipmentHome({ accountId }: { accountId: string }) {
    const equipment = useEquipment(accountId)
    const exercises = useAccountResource(accountId, equipmentApi.exercises)
    const weightUnit = useSettingsStore((state) => state.weightUnit)
    const [open, setOpen] = useState<Open | null>(null)
    const [error, setError] = useState<string | null>(null)
    const [gymFilter, setGymFilter] = useState<string | null>(null)
    const { list, busy, lost } = equipment

    const show = (next: Open | null) => {
        setError(null)
        setOpen(next)
    }

    const exerciseName = (exerciseId: string): string => {
        const found = exercises.data?.find((item) => item.id === exerciseId)?.name
        if (found) return found
        if (exercises.data) return "운동 목록에 없는 운동"
        return exercises.loading ? "운동 이름을 불러오는 중" : "운동 이름을 불러오지 못했어요"
    }

    /** Closes the open sheet, or tells in it why nothing happened. */
    const finish = (result: Result, message: string) => {
        if (result.kind === "failed") setError(result.message)
        if (result.kind !== "done") return
        show(null)
        toast.success(message)
    }

    if (!list.data) {
        if (!list.error) return <LoadingBlock />
        return (
            <Notice tone="danger" title="장비 목록을 불러오지 못했어요">
                <p>{list.error === "notFound" ? "지금은 장비 기능을 쓸 수 없어요." : trainerErrorMessage("load", list.error)}</p>
                <p>운동 시작과 기록은 장비 목록 없이도 그대로 할 수 있어요.</p>
                <div className="mt-3 flex flex-wrap gap-2">
                    <Button variant="secondary" onClick={list.reload}>
                        다시 불러오기
                    </Button>
                    <ButtonLink variant="ghost" href="/workout">
                        운동하러 가기
                    </ButtonLink>
                </div>
            </Notice>
        )
    }

    const items = list.data
    const gymNames = gymNamesOf(items)
    // The chosen gym can disappear with its last equipment or with its name.
    const gym = gymFilter !== null && gymNames.includes(gymFilter) ? gymFilter : null
    const groups = groupByExercise(gym === null ? items : items.filter((item) => item.gymName === gym), exerciseName)
    const isBusy = (action: string, id: string) => busy?.action === action && busy.id === id
    /** The row the open sheet is about, as it is now. A change that failed half-way must not leave an old state on screen. */
    const target = open && "item" in open ? (items.find((item) => item.id === open.item.id) ?? open.item) : null

    const select = async (item: Equipment) => {
        const result = await equipment.select(item.id)
        if (result.kind === "done") toast.success(`${exerciseName(item.exerciseId)}에 ${nameOf(item)} 장비를 써요.`)
        if (result.kind === "failed") toast.error(result.message)
    }

    /** What was just saved must not be hidden because another gym is shown. A copy usually goes to another one. */
    const showGymOf = (saved: Pick<Equipment, "gymName">) => gym !== null && setGymFilter(saved.gymName)

    const stopSharing = async (item: Equipment) => finish(await equipment.setShared(item.id, false), "공유를 껐어요.")

    return (
        <div className="flex flex-col gap-6">
            {lost && (
                <LostCreateNotice
                    lost={lost}
                    covered={open !== null}
                    busy={busy !== null}
                    onCheck={async () => {
                        if ((await equipment.checkLost()).kind !== "done") return
                        showGymOf(lost.write)
                        toast.success("장비가 등록돼 있어요.")
                    }}
                    onSendAgain={async () => {
                        const result = await equipment.resendLost()
                        if (result.kind === "failed") toast.error(result.message)
                        if (result.kind !== "done") return
                        showGymOf(lost.write)
                        toast.success("장비를 등록했어요.")
                    }}
                    onDrop={equipment.dropLost}
                />
            )}

            {list.error && (
                <Notice tone="danger" title="최신 목록을 불러오지 못했어요">
                    <p>아래 내용이 지금 저장된 것과 다를 수 있어요.</p>
                    <Button variant="secondary" className="mt-2" onClick={list.reload}>
                        다시 불러오기
                    </Button>
                </Notice>
            )}

            {exercises.error && items.length > 0 && (
                <Notice title="운동 이름을 불러오지 못했어요">
                    <p>장비는 그대로 볼 수 있어요.</p>
                    <Button variant="secondary" className="mt-2" onClick={exercises.reload}>
                        운동 이름 다시 불러오기
                    </Button>
                </Notice>
            )}

            {items.length === 0 ? (
                !lost && (
                    <EmptyState
                        icon={<Dumbbell aria-hidden />}
                        title="등록한 장비가 없어요"
                        body="자주 쓰는 머신부터 이름과 실제로 있는 중량을 등록해 보세요."
                        action={
                            <Button variant="primary" onClick={() => show({ sheet: "new" })}>
                                첫 장비 등록하기
                            </Button>
                        }
                    />
                )
            ) : (
                <>
                    <div className="flex flex-col gap-3">
                        <div role="group" aria-label="헬스장별로 보기" className="flex flex-wrap gap-2">
                            <ToggleChip pressed={gym === null} onClick={() => setGymFilter(null)}>
                                전체 {items.length}
                            </ToggleChip>
                            {gymNames.map((name) => (
                                <ToggleChip key={name} pressed={gym === name} onClick={() => setGymFilter(name)} className="max-w-full">
                                    <span className="truncate">{name}</span>
                                    <span className="tabular-nums">{items.filter((item) => item.gymName === name).length}</span>
                                </ToggleChip>
                            ))}
                        </div>
                        <div className="flex flex-wrap gap-2">
                            <Button
                                variant="primary"
                                icon={<Plus className="size-4" aria-hidden />}
                                disabled={lost !== null}
                                onClick={() => show({ sheet: "new", initial: gym === null ? undefined : startIn(gym) })}
                            >
                                장비 등록
                            </Button>
                            {gym !== null && (
                                <Button variant="secondary" icon={<Pencil className="size-4" aria-hidden />} onClick={() => show({ sheet: "rename", gym })}>
                                    헬스장 이름 바꾸기
                                </Button>
                            )}
                        </div>
                    </div>

                    {groups.map((group) => (
                        <Section key={group.exerciseId} title={exerciseName(group.exerciseId)}>
                            <ul className="flex flex-col gap-3">
                                {group.items.map((item) => (
                                    <li key={item.id}>
                                        <EquipmentCard
                                            item={item}
                                            unit={weightUnit}
                                            disabled={busy !== null}
                                            selecting={isBusy("select", item.id)}
                                            onSelect={() => void select(item)}
                                            onEdit={() => show({ sheet: "edit", item })}
                                            onMore={() => show({ sheet: "more", item })}
                                        />
                                    </li>
                                ))}
                            </ul>
                        </Section>
                    ))}
                </>
            )}

            {isTrainerEnabled() && <ImportEntry accountId={accountId} disabled={busy !== null || lost !== null} onOpen={() => show({ sheet: "import" })} />}

            {open?.sheet === "import" && (
                <ImportSheet
                    accountId={accountId}
                    unit={weightUnit}
                    exerciseName={exerciseName}
                    onClose={() => show(null)}
                    onCopy={(item) => show({ sheet: "new", initial: copyOf(item), fromMember: true })}
                />
            )}

            {open?.sheet === "new" && (
                <EquipmentForm
                    title="장비 등록"
                    description={
                        open.fromMember ? "회원의 장비를 복사했어요. 내용을 확인하고 등록하면 내 장비가 돼요." : "장비에 적힌 중량을 그대로 넣어 주세요."
                    }
                    initial={open.initial}
                    isNew
                    exercises={exercises}
                    exerciseName={exerciseName}
                    gymNames={gymNames}
                    hasSelected={(exerciseId) => items.some((item) => item.exerciseId === exerciseId && item.selected)}
                    saving={busy !== null}
                    error={error}
                    onClose={() => show(null)}
                    onSave={async (fields, selected) => {
                        setError(null)
                        // Sharing always starts off. It has its own question.
                        const result = await equipment.create({ ...fields, selected, sharedWithTrainer: false })
                        if (result.kind === "lost") return show(null)
                        if (result.kind === "done") showGymOf(fields)
                        finish(result, "장비를 등록했어요.")
                    }}
                />
            )}

            {open?.sheet === "edit" && (
                <EquipmentForm
                    title="장비 수정"
                    description={target?.sharedWithTrainer ? "트레이너와 공유 중인 장비예요. 바꾼 내용도 트레이너에게 보여요." : undefined}
                    initial={open.item}
                    isNew={false}
                    exercises={exercises}
                    exerciseName={exerciseName}
                    gymNames={gymNames}
                    hasSelected={() => false}
                    saving={busy !== null}
                    error={error}
                    onClose={() => show(null)}
                    onSave={async (fields) => {
                        setError(null)
                        const result = await equipment.update(open.item.id, fields)
                        if (result.kind === "done") showGymOf(fields)
                        finish(result, "장비를 수정했어요.")
                    }}
                />
            )}

            {open?.sheet === "more" && target && (
                <Sheet open onClose={() => busy === null && show(null)} title={nameOf(target)} description={gymOf(target)}>
                    <div className="flex flex-col gap-5">
                        {error && <Notice tone="danger">{error}</Notice>}
                        <SharingRow
                            item={target}
                            stopping={isBusy("share", target.id)}
                            onStart={() => show({ sheet: "share", item: target })}
                            onStop={() => {
                                setError(null)
                                void stopSharing(target)
                            }}
                        />
                        <div className="flex flex-col gap-2">
                            <Button
                                variant="secondary"
                                size="lg"
                                block
                                icon={<Copy className="size-4" aria-hidden />}
                                disabled={busy !== null || lost !== null}
                                onClick={() => show({ sheet: "new", initial: copyOf(target) })}
                            >
                                복사해서 새로 등록
                            </Button>
                            <p className="text-caption text-ink-2">다른 헬스장에 같은 장비가 있을 때 중량 목록을 다시 적지 않아도 돼요. 공유 설정은 복사하지 않아요.</p>
                        </div>
                        <Button
                            variant="danger-ghost"
                            size="lg"
                            block
                            icon={<Trash2 className="size-4" aria-hidden />}
                            disabled={busy !== null}
                            onClick={() => show({ sheet: "delete", item: target })}
                        >
                            장비 삭제
                        </Button>
                    </div>
                </Sheet>
            )}

            <ConfirmSheet
                open={open?.sheet === "share"}
                title="이 장비를 트레이너에게 공유할까요?"
                description="연결된 트레이너가 볼 수 있어요. 처음에는 꺼져 있고, 직접 켠 장비만 공유해요."
                confirmLabel="공유하기"
                busy={busy?.action === "share"}
                error={error}
                onClose={() => show(null)}
                onConfirm={async () => {
                    if (open?.sheet !== "share") return
                    setError(null)
                    finish(await equipment.setShared(open.item.id, true), "이 장비를 공유해요.")
                }}
            >
                {open?.sheet === "share" && target && (
                    <div className="mb-3 flex flex-col gap-4 text-body-sm text-ink">
                        <dl className="flex flex-col gap-2">
                            <SharedFact label="헬스장">{gymOf(target)}</SharedFact>
                            <SharedFact label="장비">{nameOf(target)}</SharedFact>
                            <SharedFact label="운동">{exerciseName(target.exerciseId)}</SharedFact>
                            <SharedFact label="중량 기준">{loadUnitOf(target)}</SharedFact>
                            <SharedFact label="중량">{weightsSummary(target, weightUnit)}</SharedFact>
                        </dl>
                        <ul className="list-disc space-y-1 pl-5 text-ink-2">
                            <li>헬스장 이름으로 내가 다니는 곳을 알 수 있어요.</li>
                            <li>나와 연결돼 있고 내 운동 기록을 공유받는 트레이너만 볼 수 있어요. 나중에 새로 연결한 트레이너도 운동 기록을 공유하면 볼 수 있어요.</li>
                            <li>트레이너가 장비 별명, 운동, 중량을 자기 장비 목록에 복사할 수 있어요.</li>
                            <li>언제든 끌 수 있어요. 끄면 그때부터 볼 수 없지만, 이미 보거나 복사한 내용은 되돌릴 수 없어요.</li>
                        </ul>
                    </div>
                )}
            </ConfirmSheet>

            <ConfirmSheet
                open={open?.sheet === "delete"}
                title="이 장비를 삭제할까요?"
                description={target ? `${gymOf(target)} · ${nameOf(target)}` : ""}
                confirmLabel="삭제하기"
                danger
                busy={busy?.action === "delete"}
                error={error}
                onClose={() => show(null)}
                onConfirm={async () => {
                    if (open?.sheet !== "delete") return
                    setError(null)
                    finish(await equipment.remove(open.item.id), "장비를 삭제했어요.")
                }}
            >
                <div className="mb-3 flex flex-col gap-2 text-body-sm text-ink-2">
                    <p>중량 목록도 함께 지워지고 되돌릴 수 없어요. 운동 기록은 그대로 남아요.</p>
                    {target?.selected && <p className="text-ink">지금 사용 중인 장비예요. 지우면 이 운동에 쓸 장비를 다시 골라야 해요.</p>}
                </div>
            </ConfirmSheet>

            {open?.sheet === "rename" && (
                <RenameGymSheet
                    gym={open.gym}
                    gymNames={gymNames}
                    count={items.filter((item) => item.gymName === open.gym).length}
                    sharedCount={items.filter((item) => item.gymName === open.gym && item.sharedWithTrainer).length}
                    busy={busy?.action === "rename"}
                    error={error}
                    onClose={() => show(null)}
                    onRename={async (name) => {
                        setError(null)
                        const result = await equipment.renameGym(open.gym, name)
                        if (result.kind === "done") setGymFilter(name)
                        finish(result, "헬스장 이름을 바꿨어요.")
                    }}
                />
            )}
        </div>
    )
}

const nameOf = (item: Equipment) => item.alias || "별명 없는 장비"
const gymOf = (item: Equipment) => item.gymName || "헬스장 이름 없음"
const loadUnitOf = (item: Equipment) => LOAD_UNIT_LABEL[item.unit ?? "KG"]
/** Registering while one gym is shown is about that gym. Everything else is still empty. */
const startIn = (gymName: string): EquipmentFields => ({ gymName, alias: "", exerciseId: "", unitKg: null, weightsKg: [] })
/** A copy is for another gym. Where a member trains is also nothing for a trainer's own list to take over unasked. */
const copyOf = (item: Equipment): EquipmentFields => ({ ...toOwnCopy(item), gymName: "" })

function EquipmentCard({
    item,
    unit,
    disabled,
    selecting,
    onSelect,
    onEdit,
    onMore,
}: {
    item: Equipment
    unit: WeightUnit
    disabled: boolean
    selecting: boolean
    onSelect: () => void
    onEdit: () => void
    onMore: () => void
}) {
    const name = nameOf(item)
    return (
        <Surface className="flex flex-col gap-3">
            <div className="flex min-w-0 flex-col gap-1">
                <h3 className="text-body font-bold text-ink [overflow-wrap:anywhere]">{name}</h3>
                <p className="text-body-sm text-ink-2 [overflow-wrap:anywhere]">{gymOf(item)}</p>
                <p className="text-body-sm text-ink">중량 기준: {loadUnitOf(item)}</p>
                <p className="text-body-sm tabular-nums text-ink">{weightsSummary(item, unit)}</p>
                {item.sharedWithTrainer && (
                    <Tag className="mt-1 self-start">
                        <Share2 className="size-3.5" aria-hidden />
                        트레이너와 공유 중
                    </Tag>
                )}
            </div>
            <div className="flex flex-wrap items-center gap-2">
                {item.selected ? (
                    <span className="inline-flex min-h-11 items-center gap-1.5 rounded-control bg-tint px-3 text-body-sm font-bold text-brand">
                        <Check className="size-4" aria-hidden />
                        사용 중
                    </span>
                ) : (
                    <Button variant="secondary" loading={selecting} disabled={disabled} onClick={onSelect} aria-label={`${name} 사용하기`}>
                        사용하기
                    </Button>
                )}
                <Button variant="ghost" className="ml-auto" disabled={disabled} onClick={onEdit} aria-label={`${name} 수정`}>
                    수정
                </Button>
                <Button variant="ghost" className="-mr-2" disabled={disabled} onClick={onMore} aria-label={`${name} 더보기`}>
                    더보기
                </Button>
            </div>
        </Surface>
    )
}

/** Sharing can always be turned off, also where the trainer screens are not available. */
function SharingRow({ item, stopping, onStart, onStop }: { item: Equipment; stopping: boolean; onStart: () => void; onStop: () => void }) {
    if (item.sharedWithTrainer) {
        return (
            <Surface tone="sunken" className="flex flex-col gap-3">
                <p className="text-body-sm text-ink">내 운동 기록을 공유받는 트레이너가 이 장비의 헬스장 이름, 별명, 운동, 중량을 볼 수 있어요.</p>
                <Button variant="secondary" block loading={stopping} onClick={onStop}>
                    공유 끄기
                </Button>
            </Surface>
        )
    }
    if (!isTrainerEnabled()) return null
    return (
        <Surface tone="sunken" className="flex flex-col gap-3">
            <p className="text-body-sm text-ink">지금은 나만 볼 수 있어요. 연결된 트레이너에게 이 장비를 보여 줄 수 있어요.</p>
            <Button variant="secondary" block icon={<Share2 className="size-4" aria-hidden />} onClick={onStart}>
                트레이너에게 공유
            </Button>
        </Surface>
    )
}

function SharedFact({ label, children }: { label: string; children: string }) {
    return (
        <div className="grid grid-cols-[4rem_minmax(0,1fr)] gap-2">
            <dt className="text-ink-2">{label}</dt>
            <dd className="font-medium tabular-nums [overflow-wrap:anywhere]">{children}</dd>
        </div>
    )
}

function RenameGymSheet({
    gym,
    gymNames,
    count,
    sharedCount,
    busy,
    error,
    onRename,
    onClose,
}: {
    gym: string
    gymNames: string[]
    count: number
    sharedCount: number
    busy: boolean
    error: string | null
    onRename: (name: string) => void
    onClose: () => void
}) {
    const [name, setName] = useState(gym)
    const next = name.trim()
    return (
        <Sheet
            open
            onClose={() => !busy && onClose()}
            title="헬스장 이름 바꾸기"
            description={`${gym}에 등록한 장비 ${count}개에 새 이름을 써요.`}
            footer={
                <div className="grid grid-cols-2 gap-2">
                    <Button variant="secondary" size="lg" disabled={busy} onClick={onClose}>
                        취소
                    </Button>
                    <Button variant="primary" size="lg" loading={busy} disabled={next === "" || next === gym} onClick={() => onRename(next)}>
                        이름 바꾸기
                    </Button>
                </div>
            }
        >
            <div className="flex flex-col gap-4">
                {error && <Notice tone="danger">{error}</Notice>}
                <TextField label="새 헬스장 이름" value={name} onChange={(event) => setName(event.target.value)} maxLength={NAME_MAX_LENGTH} autoComplete="off" />
                {next !== gym && gymNames.includes(next) && <Notice>이미 등록한 헬스장이에요. 바꾸면 두 헬스장의 장비가 합쳐져요.</Notice>}
                {sharedCount > 0 && <p className="text-body-sm text-ink-2">이 중 {sharedCount}개는 공유 중이라 트레이너에게도 새 이름이 보여요.</p>}
            </div>
        </Sheet>
    )
}

/** Shown on the page, not in the sheet, so that closing the sheet cannot hide an open question. */
function LostCreateNotice({
    lost,
    covered,
    busy,
    onCheck,
    onSendAgain,
    onDrop,
}: {
    lost: LostCreate
    /** A sheet is open above it. */
    covered: boolean
    busy: boolean
    onCheck: () => void
    onSendAgain: () => void
    onDrop: () => void
}) {
    const box = useRef<HTMLDivElement>(null)
    const announced = useRef(false)
    // It appears while the form is still open, and nothing behind an open dialog can take the focus.
    useEffect(() => {
        if (covered || announced.current) return
        announced.current = true
        box.current?.focus()
    }, [covered])

    const name = `${lost.write.gymName} · ${lost.write.alias}`
    return (
        <div ref={box} tabIndex={-1} role="group" aria-label="장비 등록 확인">
            {lost.check === "missing" ? (
                <Notice title="아직 목록에 없어요">
                    <p>
                        {name} 등록 요청의 답을 받지 못했고, 지금 목록에는 없어요. 다시 등록할 수 있어요. 앞선 요청이 늦게 처리되면 같은 장비가 두 번 생길 수 있으니 등록한 뒤 목록을 확인해
                        주세요.
                    </p>
                    <div className="mt-3 flex flex-wrap gap-2">
                        <Button variant="primary" loading={busy} onClick={onSendAgain}>
                            다시 등록
                        </Button>
                        <Button variant="secondary" disabled={busy} onClick={onCheck}>
                            목록 다시 확인
                        </Button>
                        <Button variant="ghost" disabled={busy} onClick={onDrop}>
                            등록하지 않기
                        </Button>
                    </div>
                </Notice>
            ) : (
                <Notice tone="danger" title="등록됐는지 확인이 필요해요">
                    <p>{name} 등록 요청의 답을 받지 못했어요. 이미 등록됐을 수 있어서 목록을 확인하기 전에는 다시 보내지 않아요.</p>
                    {lost.check === "failed" && <p className="mt-2 font-bold">목록을 불러오지 못했어요. 인터넷 연결을 확인하고 다시 눌러 주세요.</p>}
                    <Button variant="secondary" className="mt-3" loading={busy} onClick={onCheck}>
                        목록 확인하기
                    </Button>
                </Notice>
            )}
        </div>
    )
}
