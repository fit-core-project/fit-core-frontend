"use client"

import { useState, type FormEvent } from "react"
import { type Outcome } from "@/app/admin/accounts/_components/parts"
import type { TrainerAdminError } from "@/app/admin/accounts/_lib/trainerAdminApi"
import { formatDateTime } from "@/app/admin/accounts/_lib/trainerAdminModel"
import { OneTimeSecret } from "@/components/mfa/OneTimeSecret"
import { Button, Section, Surface, Tag, TextField } from "@/components/ui"
import { useStaffWrite } from "@/hooks/useStaffWrite"
import { GRANT_LABEL, GRANT_TYPES, type GrantType } from "@/lib/api/staff/delegationAccessApi"
import { readEmail, type Invite, type IssuedInvite } from "../_lib/delegationApi"
import delegationApi from "../_lib/delegationClient"
import { GRANT_SCOPE, inviteLabel, inviteLink } from "../_lib/delegationModel"
import { RadioChoices } from "./choices"

type InviteSectionProps = {
    /** Something changed on the server: load the lists again and say what happened, unless null. */
    onDone: (outcome: Outcome | null) => void
    onFailed: (error: TrainerAdminError) => void
}

export function NewInvite({ onDone, onFailed }: InviteSectionProps) {
    /** Holds the raw token. Component state only. */
    const [issued, setIssued] = useState<IssuedInvite | null>(null)

    return (
        <Section title="새로 초대하기">
            {issued ? (
                <OneTimeSecret
                    label={`${GRANT_LABEL[issued.grantType]} 초대 링크`}
                    value={inviteLink(window.location.origin, issued.inviteToken)}
                    copyLabel="링크 복사"
                    closeLabel="링크 닫기"
                    onClose={() => setIssued(null)}
                >
                    <p>
                        메일은 보내지 않아요. 링크를 {issued.maskedEmail ?? "초대한 사람"}에게 직접 전해 주세요.
                        {issued.expiresAt && ` ${formatDateTime(issued.expiresAt)}까지 한 번만 쓸 수 있어요.`}
                    </p>
                    <p className="mt-1 font-bold">닫으면 다시 볼 수 없어요.</p>
                </OneTimeSecret>
            ) : (
                <InviteForm
                    onIssued={(invite) => {
                        setIssued(invite)
                        onDone(null)
                    }}
                    onFailed={onFailed}
                />
            )}
        </Section>
    )
}

type InviteFormProps = Pick<InviteSectionProps, "onFailed"> & { onIssued: (invite: IssuedInvite) => void }

function InviteForm({ onIssued, onFailed }: InviteFormProps) {
    const { busy, send } = useStaffWrite()
    const [email, setEmail] = useState("")
    const [grantType, setGrantType] = useState<GrantType | null>(null)
    const [errors, setErrors] = useState<{ email?: string; grantType?: string }>({})

    const submit = async (event: FormEvent) => {
        event.preventDefault()
        const address = readEmail(email)
        if (!address || !grantType) {
            setErrors({
                email: address ? undefined : "이메일 주소 전체를 입력하세요.",
                grantType: grantType ? undefined : "맡길 역할을 고르세요.",
            })
            return
        }
        const sent = await send(() => delegationApi.invite(address, grantType))
        if (sent?.ok) onIssued(sent.value)
        else if (sent) onFailed(sent.error)
    }

    return (
        <Surface>
            <form onSubmit={submit} noValidate className="flex flex-col gap-5">
                <RadioChoices
                    legend="맡길 역할"
                    options={GRANT_TYPES.map((value) => ({ value, label: GRANT_LABEL[value], detail: GRANT_SCOPE[value] }))}
                    value={grantType}
                    disabled={busy}
                    error={errors.grantType}
                    onChange={(value) => {
                        setGrantType(value)
                        setErrors(({ email }) => ({ email }))
                    }}
                />
                <TextField
                    label="초대할 사람의 이메일"
                    hint="이 이메일로 로그인한 계정만 초대를 받을 수 있어요. 같은 초대를 다시 만들면 앞의 링크는 끝나요."
                    type="email"
                    inputMode="email"
                    autoComplete="off"
                    autoCapitalize="none"
                    spellCheck={false}
                    maxLength={254}
                    value={email}
                    error={errors.email}
                    disabled={busy}
                    onChange={(event) => {
                        setEmail(event.target.value)
                        setErrors(({ grantType }) => ({ grantType }))
                    }}
                />
                <Button type="submit" variant="primary" size="lg" block loading={busy}>
                    초대 링크 만들기
                </Button>
            </form>
        </Surface>
    )
}

export function InviteList({ invites, onDone, onFailed }: InviteSectionProps & { invites: Invite[] }) {
    const { busy, send } = useStaffWrite()
    const [asking, setAsking] = useState<string | null>(null)

    const cancel = async (invite: Invite) => {
        const sent = await send(() => delegationApi.cancelInvite(invite.inviteId))
        if (!sent) return
        setAsking(null)
        if (sent.ok) onDone({ tone: "info", title: "초대를 취소했어요", body: "보낸 링크는 더는 쓸 수 없어요." })
        else onFailed(sent.error)
    }

    return (
        <Section title="아직 받지 않은 초대">
            {invites.length === 0 ? (
                <p className="text-body-sm text-ink-2">기다리는 초대가 없어요.</p>
            ) : (
                <ul aria-label="아직 받지 않은 초대 목록" className="divide-y divide-hairline border-y border-hairline">
                    {invites.map((invite) => (
                        <li key={invite.inviteId} className="flex flex-col gap-2 py-4">
                            <p className="flex flex-wrap items-center gap-2">
                                <span className="text-body font-bold break-all text-ink">{invite.maskedEmail ?? "이메일 비공개"}</span>
                                <Tag>{GRANT_LABEL[invite.grantType]}</Tag>
                                {invite.expired && <Tag>만료</Tag>}
                            </p>
                            <p className="text-body-sm tabular-nums text-ink-2">
                                {invite.expired ? "링크를 쓸 수 있는 시간이 지났어요. 필요하면 새로 초대하세요." : `${formatDateTime(invite.expiresAt)}까지 쓸 수 있어요.`}
                            </p>
                            {asking === invite.inviteId ? (
                                <div role="group" aria-label={`${inviteLabel(invite)}, 취소 확인`} className="flex flex-wrap items-center gap-2">
                                    <p className="w-full text-body-sm text-ink">취소하면 보낸 링크로 들어올 수 없어요.</p>
                                    <Button variant="danger" loading={busy} onClick={() => void cancel(invite)}>
                                        초대 취소
                                    </Button>
                                    <Button variant="ghost" disabled={busy} onClick={() => setAsking(null)}>
                                        그대로 두기
                                    </Button>
                                </div>
                            ) : (
                                <Button
                                    variant="danger-ghost"
                                    className="-ml-3 self-start"
                                    disabled={busy}
                                    aria-label={`${inviteLabel(invite)}, 취소하기`}
                                    onClick={() => setAsking(invite.inviteId)}
                                >
                                    취소하기
                                </Button>
                            )}
                        </li>
                    ))}
                </ul>
            )}
        </Section>
    )
}
