"use client"
import React, { useState } from "react"
import Image from "next/image"
import { UserResponse } from "@/types/project"
import { Edit3, User } from "lucide-react"
import AnalysisConsentLink from "./AnalysisConsentLink"
import StaffLinks from "./StaffLinks"
import RoleMenu from "@/app/components/RoleMenu"
import SocialButton from "@/app/components/SocialButton"
import { isTrainerEnabled } from "@/app/trainer/flag"
import { isPersonaPage } from "@/lib/persona/page"
import { usePersonaPage } from "@/components/persona/usePersonaPage"
import { INVITE_PATH } from "@/lib/axios/authRedirect"
import EmailLink from "./emailLink/EmailLink"
import OwnerLinkBoundary from "./ownerLink/OwnerLinkBoundary"
import { PROVIDER_NAME, STATE_TEXT } from "./ownerLink/ownerLinkCopy"
import { toast } from "sonner"
import { Button, ButtonLink, Section, Sheet, Skeleton } from "@/components/ui"

interface ProfileProps {
    profile: UserResponse | null
    logout: () => void
    onEdit: () => void
}

export default function Profile({ profile, logout, onEdit }: ProfileProps) {
    const [isImageModalOpen, setIsImageModalOpen] = useState(false)
    const [isNickName, setIsNickname] = useState(false)
    // How many logins there are decides which of them may be unlinked, so the social ones are asked for again.
    const [linkRevision, setLinkRevision] = useState(0)
    // An invitation is for the real account. The page of a test role does not open it.
    const takesInvites = usePersonaPage().mode === "owner" && !isPersonaPage() && isTrainerEnabled()

    const toggleImageModal = () => {
        setIsImageModalOpen(!isImageModalOpen)
    }

    if (!profile) {
        return (
            <div className="flex flex-col items-center gap-3 py-6" aria-busy="true">
                <Skeleton className="size-24 rounded-full" />
                <Skeleton className="h-7 w-32" />
                <Skeleton className="h-5 w-48" />
                <Skeleton className="mt-6 h-11 w-full" />
            </div>
        )
    }

    const hasImage = Boolean(profile.profileImageUrl)

    return (
        <div className="grid min-w-0 grid-cols-[minmax(0,1fr)] items-start gap-6 min-[1080px]:grid-cols-2">
            <div className="flex min-w-0 flex-col gap-5 rounded-panel bg-surface p-5 sm:p-7">
                <div className="flex flex-col items-center text-center">
                    {hasImage ? (
                        <button
                            type="button"
                            onClick={toggleImageModal}
                            aria-label="프로필 사진 크게 보기"
                            className="flex size-24 items-center justify-center overflow-hidden rounded-full bg-ground"
                        >
                            {/* eslint-disable-next-line @next/next/no-img-element */}
                            <img src={profile.profileImageUrl ?? undefined} alt="" className="size-full object-cover" />
                        </button>
                    ) : (
                        <div className="flex size-24 items-center justify-center rounded-full bg-ground">
                            <User className="size-12 text-brand" aria-hidden />
                        </div>
                    )}
                    <button
                        type="button"
                        className="mt-4 min-h-11 max-w-full rounded-control px-2 text-title font-bold text-ink hover:bg-surface"
                        aria-label={
                            isNickName ? `${profile.name}, 눌러서 닉네임 보기` : `${profile.nickname ?? "닉네임 없음"}, 눌러서 이름 보기`
                        }
                        onClick={() => {
                            if (!profile.nickname) {
                                toast.error("프로필 수정에서 닉네임을 먼저 정해 주세요.")
                                return
                            }

                            setIsNickname(!isNickName)
                        }}
                    >
                        {isNickName ? profile?.name : profile.nickname}
                    </button>
                    <p className="max-w-full [overflow-wrap:anywhere] text-body-sm text-ink-2">{profile?.email}</p>
                </div>

                <Button variant="secondary" block icon={<Edit3 className="size-4" aria-hidden />} onClick={onEdit}>
                    프로필 수정하기
                </Button>
            </div>
            <div className="flex min-w-0 flex-col gap-6">
                <RoleMenu />
                <StaffLinks />
                <AnalysisConsentLink />
                {takesInvites && (
                    <ButtonLink href={INVITE_PATH} prefetch={false} variant="secondary" block>
                        받은 초대 확인
                    </ButtonLink>
                )}
                <Section title="소셜 계정 연동">
                    <OwnerLinkBoundary key={linkRevision}>
                        {({ links, busy, startOwnerLink, askUnlink }) => (
                            <ul className="flex flex-col gap-4" aria-busy={busy}>
                                {links.map(({ provider, state }) => {
                                    // The server's status decides, not the profile, which may be older.
                                    const linked = state !== "available" && state !== "unknown"
                                    return (
                                        <li key={provider} className="flex min-w-0 flex-col gap-1">
                                            <SocialButton
                                                provider={provider}
                                                imageSrc={`/images/${provider}.png`}
                                                disabled={busy || state !== "available"}
                                                isLinked={linked}
                                                isConnect={!linked}
                                                onClick={() => {
                                                    if (!busy && state === "available") startOwnerLink(provider)
                                                }}
                                            />
                                            <div className="flex min-w-0 flex-wrap items-center justify-between gap-x-3">
                                                <p className="min-w-0 flex-1 basis-48 text-body-sm text-ink-2">{STATE_TEXT[state]}</p>
                                                {linked && (
                                                    <Button variant="danger-ghost" disabled={busy || state !== "linked"} onClick={() => askUnlink(provider)}>
                                                        {PROVIDER_NAME[provider]} 연결 해제
                                                    </Button>
                                                )}
                                            </div>
                                        </li>
                                    )
                                })}
                            </ul>
                        )}
                    </OwnerLinkBoundary>
                </Section>
                <EmailLink onChanged={() => setLinkRevision((n) => n + 1)} />

                <div className="flex flex-col gap-2 border-t border-hairline pt-6">
                    <button
                        type="button"
                        onClick={logout}
                        className="inline-flex min-h-11 w-full items-center justify-center rounded-control text-body-sm font-bold text-danger-ink transition-colors hover:bg-danger-bg"
                    >
                        로그아웃
                    </button>
                </div>
            </div>
            {hasImage && (
                <Sheet open={isImageModalOpen} onClose={toggleImageModal} title="프로필 사진">
                    <Image
                        src={profile.profileImageUrl as string}
                        alt="프로필 사진"
                        width={1200}
                        height={1200}
                        unoptimized
                        className="mx-auto max-h-[70dvh] w-full rounded-control object-contain"
                    />
                </Sheet>
            )}
        </div>
    )
}
