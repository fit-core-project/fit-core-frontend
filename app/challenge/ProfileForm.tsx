"use client"

import { useState, type FormEvent } from "react"
import { Button, Notice, TextField, ToggleChip } from "@/components/ui"
import { AVATAR_LABEL, AvatarMark, COLOR_LABEL } from "./ChallengeViews"
import {
    CHALLENGE_AVATARS,
    CHALLENGE_COLORS,
    validateProfile,
    type ChallengeProfile,
    type ProfileErrors,
} from "./challengeModel"

const GOALS = [1, 2, 3, 4, 5, 6, 7]

type ProfileFormProps = {
    mode: "join" | "edit"
    groupName: string
    initial: ChallengeProfile
    busy: boolean
    serverError: string | null
    onSubmit: (profile: ChallengeProfile) => void
}

/** Used for joining and for later edits. Only joining shows the notice and the consent checkbox. */
export default function ProfileForm({ mode, groupName, initial, busy, serverError, onSubmit }: ProfileFormProps) {
    const [profile, setProfile] = useState(initial)
    const [confirmed, setConfirmed] = useState(false)
    const [errors, setErrors] = useState<ProfileErrors>({})
    const joining = mode === "join"

    const patch = (next: Partial<ChallengeProfile>) => setProfile((current) => ({ ...current, ...next }))

    const submit = (event: FormEvent) => {
        event.preventDefault()
        const found = validateProfile(profile, !joining || confirmed)
        setErrors(found)
        if (Object.keys(found).length > 0) return
        onSubmit({ ...profile, alias: profile.alias.trim(), intro: profile.intro?.trim() || null })
    }

    return (
        <form onSubmit={submit} noValidate className="flex flex-col gap-6">
            <TextField
                label="그룹 별칭"
                value={profile.alias}
                onChange={(event) => patch({ alias: event.target.value })}
                hint="이 그룹에서만 쓰는 이름이에요. 본명이나 다른 곳에서 쓰는 닉네임은 피하세요."
                error={errors.alias}
                maxLength={24}
                autoComplete="off"
            />

            <fieldset className="flex flex-col gap-2">
                <legend className="mb-2 text-body-sm font-bold text-ink">아이콘과 색</legend>
                <div className="flex flex-wrap gap-2">
                    {CHALLENGE_AVATARS.map((avatar) => (
                        <button
                            key={avatar}
                            type="button"
                            aria-label={AVATAR_LABEL[avatar]}
                            aria-pressed={profile.avatar === avatar}
                            onClick={() => patch({ avatar })}
                            className="inline-flex size-12 items-center justify-center rounded-control border-2 border-transparent aria-pressed:border-ink"
                        >
                            <AvatarMark avatar={avatar} color={profile.color} />
                        </button>
                    ))}
                </div>
                <div className="flex flex-wrap gap-2">
                    {CHALLENGE_COLORS.map((color) => (
                        <ToggleChip key={color} pressed={profile.color === color} onClick={() => patch({ color })}>
                            {COLOR_LABEL[color]}
                        </ToggleChip>
                    ))}
                </div>
            </fieldset>

            <TextField
                label="한 줄 소개"
                optional
                value={profile.intro ?? ""}
                onChange={(event) => patch({ intro: event.target.value })}
                hint="40자까지 쓸 수 있어요."
                error={errors.intro}
                maxLength={80}
                autoComplete="off"
            />

            <fieldset className="flex flex-col gap-2">
                <legend className="mb-2 text-body-sm font-bold text-ink">주간 목표</legend>
                <div className="grid grid-cols-7 gap-1.5">
                    {GOALS.map((goal) => (
                        <ToggleChip
                            key={goal}
                            className="px-0!"
                            aria-label={`주 ${goal}일`}
                            pressed={profile.weeklyGoal === goal}
                            onClick={() => patch({ weeklyGoal: goal })}
                        >
                            {goal}일
                        </ToggleChip>
                    ))}
                </div>
                <p className="text-caption text-ink-2">
                    다음 주 월요일부터 적용돼요. 목표를 넘겨 운동해도 달성률은 100%까지예요.
                </p>
            </fieldset>

            <fieldset className="flex flex-col gap-2">
                <legend className="mb-2 text-body-sm font-bold text-ink">공개 범위</legend>
                <div className="grid grid-cols-2 gap-2">
                    <ToggleChip pressed={profile.visibility === "PRIVATE"} onClick={() => patch({ visibility: "PRIVATE" })}>
                        나만 보기
                    </ToggleChip>
                    <ToggleChip pressed={profile.visibility === "GROUP"} onClick={() => patch({ visibility: "GROUP" })}>
                        그룹에 공개
                    </ToggleChip>
                </div>
                <p className="text-caption text-ink-2">
                    {profile.visibility === "PRIVATE"
                        ? "내 달성률은 나만 봐요. 다른 참가자의 순위도 보이지 않아요."
                        : "그룹에 공개한 참가자끼리 서로의 별칭과 달성률을 봐요."}
                </p>
            </fieldset>

            {joining && (
                <>
                    <JoinNotice groupName={groupName} />
                    <div className="flex flex-col gap-1">
                        <label className="flex min-h-11 items-start gap-3 py-2 text-body-sm text-ink">
                            <input
                                type="checkbox"
                                className="mt-0.5 size-5 shrink-0 accent-brand"
                                checked={confirmed}
                                onChange={(event) => setConfirmed(event.target.checked)}
                                aria-invalid={Boolean(errors.confirmed) || undefined}
                                aria-describedby={errors.confirmed ? "challenge-confirm-error" : undefined}
                            />
                            위 내용을 확인했고 챌린지 참가에 동의해요. (선택)
                        </label>
                        {errors.confirmed && (
                            <p id="challenge-confirm-error" role="alert" className="text-caption text-danger-ink">
                                {errors.confirmed}
                            </p>
                        )}
                    </div>
                </>
            )}

            {serverError && <Notice tone="danger">{serverError}</Notice>}

            <Button type="submit" variant="primary" size="lg" block loading={busy}>
                {joining ? "챌린지 참가하기" : "저장하기"}
            </Button>
        </form>
    )
}

/** Text behind JOIN_NOTICE_VERSION. Changing the meaning requires bumping that version on both sides. */
export function JoinNotice({ groupName }: { groupName: string }) {
    return (
        <section className="rounded-panel bg-surface p-4 text-body-sm text-ink">
            <h3 className="font-bold">참가하면 이렇게 쓰여요</h3>
            <dl className="mt-3 flex flex-col gap-3 [&_dt]:font-bold [&_dd]:text-ink-2">
                <div>
                    <dt>목적</dt>
                    <dd>주간 운동 목표 달성률을 계산하고 순위를 보여 줘요.</dd>
                </div>
                <div>
                    <dt>보는 사람</dt>
                    <dd>
                        {groupName} 트레이너와 연결된 회원 중 그룹에 공개로 참가한 사람만 봐요. 트레이너 계정에는 보이지 않아요.
                        나만 보기를 고르면 아무에게도 보이지 않아요.
                    </dd>
                </div>
                <div>
                    <dt>보이는 항목</dt>
                    <dd>
                        별칭, 아이콘, 색, 한 줄 소개, 이번 주 달성률, 순위예요. 달성률로 내 목표와 운동한 날 수를 짐작할 수 있어요.
                    </dd>
                </div>
                <div>
                    <dt>보이지 않는 항목</dt>
                    <dd>이름, 연락처, 운동한 날짜와 내용, 식단, 체성분은 보이지 않아요.</dd>
                </div>
                <div>
                    <dt>기간과 철회</dt>
                    <dd>
                        참가를 취소하면 바로 지워요. 트레이너와 연결이 끊기면 바로 숨기고 하루 안에 지워요. 동의하고 철회한 시각은
                        탈퇴한 계정을 정리할 때까지 남겨요.
                    </dd>
                </div>
                <div>
                    <dt>동의하지 않으면</dt>
                    <dd>챌린지만 쓸 수 없고 다른 기능은 그대로예요.</dd>
                </div>
            </dl>
        </section>
    )
}
