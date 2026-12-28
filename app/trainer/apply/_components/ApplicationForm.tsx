"use client"

import { useState, type FormEvent } from "react"
import { CheckboxField, type Outcome } from "@/app/admin/accounts/_components/parts"
import { useAccess } from "@/app/admin/accounts/_lib/accessSession"
import { isAccessFailure, isOutcomeUnknown, toTrainerAdminError, type TrainerAdminError } from "@/app/admin/accounts/_lib/trainerAdminApi"
import trainerAdminApi from "@/app/admin/accounts/_lib/trainerAdminClient"
import {
    APPLICATION_NOTICE_VERSION,
    DISPLAY_NAME_MAX,
    EMPTY_APPLICATION,
    INTRODUCTION_MAX,
    cleanText,
    validateApplication,
    writeFailureMessage,
    type ApplicationDraft,
} from "@/app/admin/accounts/_lib/trainerAdminModel"
import { Button, Notice, Surface, TextAreaField, TextField } from "@/components/ui"

/** Changing this text requires a new APPLICATION_NOTICE_VERSION agreed with the backend. */
const NOTICE = [
    "신청만으로는 트레이너 기능이 열리지 않아요. 운영자가 승인해야 해요.",
    "승인은 자격을 확인했다는 표시가 아니에요.",
    "활동명과 소개는 운영자가 심사할 때 확인하고, 연결되는 회원에게도 보일 수 있어요.",
    "승인되면 회원으로 맺은 기존 연결과 공유는 끝나요.",
    "심사 중에는 언제든 신청을 취소할 수 있어요.",
]

export default function ApplicationForm({ onSettled }: { onSettled: (outcome: Outcome) => void }) {
    const { lock, recheck } = useAccess()
    const [draft, setDraft] = useState<ApplicationDraft>(EMPTY_APPLICATION)
    const [showErrors, setShowErrors] = useState(false)
    const [pending, setPending] = useState(false)
    const [failure, setFailure] = useState<TrainerAdminError | null>(null)
    const errors = showErrors ? validateApplication(draft) : {}
    const failureText = failure && writeFailureMessage(failure)

    const edit = (patch: Partial<ApplicationDraft>) => setDraft((previous) => ({ ...previous, ...patch }))

    const submit = async (event: FormEvent) => {
        event.preventDefault()
        if (pending) return
        setShowErrors(true)
        if (Object.keys(validateApplication(draft)).length > 0) return
        setPending(true)
        setFailure(null)
        const displayName = cleanText(draft.displayName)
        try {
            const application = await trainerAdminApi.submitApplication({
                displayName,
                introduction: cleanText(draft.introduction) || null,
                noticeVersion: APPLICATION_NOTICE_VERSION,
            })
            // A second tab may have applied first: the server then returns that application, not this one.
            onSettled(
                application.displayName === displayName
                    ? { tone: "info", title: "신청을 접수했어요" }
                    : { tone: "info", title: "이미 접수된 신청이 있어요", body: "방금 쓴 내용 대신 먼저 접수된 내용으로 심사해요." },
            )
        } catch (cause) {
            const error = toTrainerAdminError(cause)
            if (isAccessFailure(error)) {
                lock(error)
                return
            }
            // Stay on the form so nothing typed is lost.
            setFailure(error)
            setPending(false)
        }
    }

    return (
        <form onSubmit={submit} noValidate className="flex flex-col gap-6">
            <TextField
                label="활동명"
                hint="회원에게 보이는 이름이에요. 2~30자로 입력하세요."
                value={draft.displayName}
                error={errors.displayName}
                maxLength={DISPLAY_NAME_MAX}
                required
                disabled={pending}
                autoComplete="off"
                onChange={(event) => edit({ displayName: event.target.value })}
            />
            <TextAreaField
                label="소개"
                optional
                hint={`연락처나 건강 정보는 쓰지 마세요. ${draft.introduction.length}/${INTRODUCTION_MAX}자`}
                value={draft.introduction}
                error={errors.introduction}
                maxLength={INTRODUCTION_MAX}
                rows={5}
                disabled={pending}
                autoComplete="off"
                onChange={(event) => edit({ introduction: event.target.value })}
            />
            <Surface tone="sunken" className="flex flex-col gap-3">
                <h2 className="text-body font-bold text-ink">신청 전에 확인하세요</h2>
                <ul className="list-disc space-y-1 pl-5 text-body-sm text-ink">
                    {NOTICE.map((line) => (
                        <li key={line}>{line}</li>
                    ))}
                </ul>
                <CheckboxField
                    label="안내를 읽고 확인했어요"
                    error={errors.confirmed}
                    checked={draft.confirmed}
                    disabled={pending}
                    onChange={(confirmed) => edit({ confirmed })}
                />
            </Surface>
            {failure && failureText && (
                <Notice tone="danger" title={failureText.title}>
                    <p>{failureText.body}</p>
                    {(isOutcomeUnknown(failure) || failure.kind === "conflict") && (
                        <Button className="mt-2" onClick={recheck}>
                            신청 상태 확인
                        </Button>
                    )}
                </Notice>
            )}
            <Button type="submit" variant="primary" size="lg" block loading={pending}>
                {pending ? "신청하는 중" : "신청하기"}
            </Button>
        </form>
    )
}
