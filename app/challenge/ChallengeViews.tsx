import { Bike, Dumbbell, EyeOff, Flag, Leaf, Mountain, Star, Waves, type LucideIcon } from "lucide-react"
import { Button, Notice, Section, Surface, Tag, cx } from "@/components/ui"
import {
    formatDay,
    formatDelta,
    type ChallengeAvatar,
    type ChallengeBoard,
    type ChallengeColor,
    type ChallengeDelta,
    type ChallengeEntry,
    type ChallengeMe,
} from "./challengeModel"

const AVATAR_ICON: Record<ChallengeAvatar, LucideIcon> = {
    DUMBBELL: Dumbbell,
    MOUNTAIN: Mountain,
    LEAF: Leaf,
    STAR: Star,
    BIKE: Bike,
    WAVES: Waves,
}

export const AVATAR_LABEL: Record<ChallengeAvatar, string> = {
    DUMBBELL: "덤벨",
    MOUNTAIN: "산",
    LEAF: "잎",
    STAR: "별",
    BIKE: "자전거",
    WAVES: "물결",
}

const COLOR_VAR: Record<ChallengeColor, string> = {
    BLUE: "var(--color-line-push)",
    GREEN: "var(--color-line-pull)",
    ORANGE: "var(--color-line-legs)",
    PURPLE: "var(--color-line-core)",
}

export const COLOR_LABEL: Record<ChallengeColor, string> = {
    BLUE: "파랑",
    GREEN: "초록",
    ORANGE: "주황",
    PURPLE: "보라",
}

export function AvatarMark({ avatar, color }: { avatar: ChallengeAvatar; color: ChallengeColor }) {
    const Icon = AVATAR_ICON[avatar]
    return (
        <span
            aria-hidden
            className="inline-flex size-9 shrink-0 items-center justify-center rounded-control text-white"
            style={{ background: COLOR_VAR[color] }}
        >
            <Icon className="size-5" />
        </span>
    )
}

function RateBar({ percent, label }: { percent: number; label: string }) {
    return (
        <div
            role="meter"
            aria-label={label}
            aria-valuemin={0}
            aria-valuemax={100}
            aria-valuenow={percent}
            className="h-2 overflow-hidden rounded-full bg-hairline"
        >
            <div className="h-full rounded-full bg-brand" style={{ width: `${percent}%` }} />
        </div>
    )
}

export function MyProgress({ me, board, onEdit }: { me: ChallengeMe; board: ChallengeBoard; onEdit: () => void }) {
    const goalChanges = me.weeklyGoal !== null && me.nextWeeklyGoal !== me.weeklyGoal
    return (
        <Section
            title="내 이번 주"
            action={
                <Button variant="ghost" onClick={onEdit}>
                    참가 정보 바꾸기
                </Button>
            }
        >
            <Surface className="flex flex-col gap-4">
                <div className="flex min-w-0 items-center gap-3">
                    <AvatarMark avatar={me.avatar} color={me.color} />
                    <p className="min-w-0 flex-1 truncate text-body font-bold text-ink">{me.alias}</p>
                    <Tag>
                        {me.visibility === "PRIVATE" && <EyeOff className="size-3.5" aria-hidden />}
                        {me.visibility === "PRIVATE" ? "나만 보기" : "그룹에 공개"}
                    </Tag>
                </div>

                {me.weeklyGoal === null ? (
                    <p className="text-body-sm text-ink-2">
                        이번 주에 운동한 날은 {me.completedDays}일이에요. 주 {me.nextWeeklyGoal}일 목표는 다음 주 월요일부터 적용돼요.
                    </p>
                ) : (
                    <div className="flex flex-col gap-2">
                        <div className="flex items-baseline justify-between gap-3 tabular-nums">
                            <p className="text-body text-ink">
                                {me.weeklyGoal}일 목표 중 {Math.min(me.completedDays, me.weeklyGoal)}일
                            </p>
                            <p className="text-title font-bold text-ink">{me.achievementPercent ?? 0}%</p>
                        </div>
                        <RateBar percent={me.achievementPercent ?? 0} label="내 이번 주 달성률" />
                        {me.achievementPercent === 100 && (
                            <p className="text-body-sm text-ink-2">이번 주 목표를 채웠어요. 남은 날은 쉬어도 순위가 내려가지 않아요.</p>
                        )}
                        {goalChanges && (
                            <p className="text-body-sm text-ink-2">다음 주부터 목표가 주 {me.nextWeeklyGoal}일로 바뀌어요.</p>
                        )}
                    </div>
                )}

                {me.profileHidden && (
                    <Notice tone="danger" title="별칭과 소개가 가려졌어요">
                        <p>여러 참가자가 신고했어요. 별칭이나 소개를 바꾸면 다시 보여요.</p>
                    </Notice>
                )}
                <p className="text-caption text-ink-2">
                    {formatDay(board.weekStart)}부터 {formatDay(board.countedThrough)}까지 저장한 운동 기록을 하루 한 번만 세요. 체육관 방문
                    증명은 아니에요.
                </p>
            </Surface>
        </Section>
    )
}

export function RankingSection({ board, onReport }: { board: ChallengeBoard; onReport: (entry: ChallengeEntry) => void }) {
    return (
        <Section title="그룹 순위">
            {board.status === "PRIVATE" && (
                <Notice>
                    <p>나만 보기로 참가하고 있어요. 순위를 보려면 참가 정보에서 그룹에 공개로 바꾸세요.</p>
                </Notice>
            )}
            {board.status === "SUPPRESSED" && (
                <Notice>
                    <p>이번 주에 공개한 참가자가 {board.minimumMembers}명이 되면 순위가 보여요. 적은 인원에서는 누구인지 알기 쉬워 숨겨요.</p>
                </Notice>
            )}
            {board.status === "OPEN" && (
                <ol className="flex flex-col divide-y divide-hairline rounded-panel border border-hairline">
                    {board.entries.map((entry) => (
                        <RankingRow key={entry.entryId} entry={entry} onReport={onReport} />
                    ))}
                </ol>
            )}
        </Section>
    )
}

function RankingRow({ entry, onReport }: { entry: ChallengeEntry; onReport: (entry: ChallengeEntry) => void }) {
    return (
        <li className={cx("flex items-center gap-3 px-4 py-3 first:rounded-t-panel last:rounded-b-panel", entry.mine && "bg-tint")}>
            <span className="w-8 shrink-0 text-center text-body font-bold tabular-nums text-ink">
                {entry.rank === null ? (
                    <>
                        <span aria-hidden>–</span>
                        <span className="sr-only">순위 없음</span>
                    </>
                ) : (
                    `${entry.rank}위`
                )}
            </span>
            <AvatarMark avatar={entry.avatar} color={entry.color} />
            <div className="flex min-w-0 flex-1 flex-col gap-1.5">
                <div className="flex min-w-0 items-center justify-between gap-2">
                    <span className="flex min-w-0 items-center gap-2">
                        <span className={cx("truncate text-body font-bold", entry.hidden ? "text-ink-2" : "text-ink")}>{entry.alias}</span>
                        {entry.mine && <Tag className="shrink-0 bg-ground!">나</Tag>}
                    </span>
                    <span className="shrink-0 text-body font-bold tabular-nums text-ink">{entry.achievementPercent}%</span>
                </div>
                <RateBar percent={entry.achievementPercent} label={`${entry.alias} 달성률`} />
                {entry.intro && <p className="text-body-sm text-ink-2 [overflow-wrap:anywhere]">{entry.intro}</p>}
            </div>
            {!entry.mine && !entry.hidden ? (
                <button
                    type="button"
                    onClick={() => onReport(entry)}
                    aria-label={`${entry.alias} 신고`}
                    className="-mr-2 inline-flex size-11 shrink-0 items-center justify-center rounded-control text-ink-2 hover:bg-surface"
                >
                    <Flag className="size-4" aria-hidden />
                </button>
            ) : (
                <span className="-mr-2 size-11 shrink-0" aria-hidden />
            )}
        </li>
    )
}

type DeltaSectionProps = {
    delta: ChallengeDelta
    isPublic: boolean
    onShare: () => void
    onStop: () => void
}

/** Never ranked or sorted by size: a score change is not a contest. */
export function DeltaSection({ delta, isPublic, onShare, onStop }: DeltaSectionProps) {
    if (delta.status === "OFF") return null
    const shared = delta.status === "OPEN" || delta.status === "SUPPRESSED"
    return (
        <Section
            title="인바디 점수 4주 변화"
            action={
                shared ? (
                    <Button variant="ghost" onClick={onStop}>
                        공유 중지
                    </Button>
                ) : undefined
            }
        >
            <Surface className="flex flex-col gap-4">
                {delta.myDelta === null || delta.myFrom === null || delta.myTo === null ? (
                    <p className="text-body-sm text-ink-2">같은 기기로 4주쯤 간격을 두고 잰 점수가 두 번 있으면 변화량이 보여요.</p>
                ) : (
                    <div className="flex items-baseline justify-between gap-3">
                        <p className="text-body-sm text-ink-2">
                            {formatDay(delta.myFrom)} → {formatDay(delta.myTo)}, {shared ? "공유 중" : "나만 보여요"}
                        </p>
                        <p className="text-title-sm font-bold tabular-nums text-ink">{formatDelta(delta.myDelta)}</p>
                    </div>
                )}

                {delta.status === "NOT_SHARED" && isPublic && (
                    <Button variant="secondary" onClick={onShare}>
                        공유 내용 확인하기
                    </Button>
                )}
                {delta.status === "SUPPRESSED" && (
                    <p className="text-body-sm text-ink-2">변화량을 공유한 참가자가 {delta.minimumMembers}명이 되면 서로 볼 수 있어요.</p>
                )}
                {delta.status === "OPEN" && (
                    <ul className="flex flex-col divide-y divide-hairline border-t border-hairline">
                        {delta.entries.map((entry, index) => (
                            <li key={index} className="flex items-center gap-3 py-3">
                                <AvatarMark avatar={entry.avatar} color={entry.color} />
                                <span className="min-w-0 flex-1 truncate text-body text-ink">
                                    {entry.alias}
                                    {entry.mine && " (나)"}
                                </span>
                                <span className="shrink-0 text-body tabular-nums text-ink">{formatDelta(entry.delta)}</span>
                            </li>
                        ))}
                    </ul>
                )}
            </Surface>
        </Section>
    )
}

type DeltaNoticeProps = { groupName: string; me: ChallengeMe; delta: ChallengeDelta }

/** Text and live example behind DELTA_NOTICE_VERSION. Shows exactly the row other members would see. */
export function DeltaNotice({ groupName, me, delta }: DeltaNoticeProps) {
    if (delta.myDelta === null || delta.myFrom === null || delta.myTo === null) return null
    return (
        <div className="flex flex-col gap-4 text-body-sm text-ink">
            <div>
                <p className="mb-2 font-bold">다른 참가자에게 이렇게 보여요</p>
                <div className="flex items-center gap-3 rounded-panel border border-hairline p-3">
                    <AvatarMark avatar={me.avatar} color={me.color} />
                    <span className="min-w-0 flex-1 truncate text-body">{me.alias}</span>
                    <span className="text-body tabular-nums">{formatDelta(delta.myDelta)}</span>
                </div>
            </div>
            <dl className="flex flex-col gap-3 [&_dt]:font-bold [&_dd]:text-ink-2">
                <div>
                    <dt>목적</dt>
                    <dd>챌린지 참가자끼리 4주 변화를 서로 보기 위해서예요.</dd>
                </div>
                <div>
                    <dt>받는 사람</dt>
                    <dd>{groupName} 트레이너의 챌린지에서 변화량 공유에 똑같이 동의한 회원이에요. 앞으로 동의하는 회원도 볼 수 있어요.</dd>
                </div>
                <div>
                    <dt>공유 항목</dt>
                    <dd>
                        {formatDay(delta.myFrom)}과 {formatDay(delta.myTo)}에 잰 점수의 차이만 별칭 옆에 보여요. 새로 측정하면 새 변화량으로
                        바뀌어요. 점수, 체중, 측정일, 사진은 보이지 않아요.
                    </dd>
                </div>
                <div>
                    <dt>알아 둘 점</dt>
                    <dd>
                        건강에 관한 민감정보예요. {delta.minimumMembers}명이 모여야 보이지만, 별칭이 나라는 걸 아는 사람은 내 변화량도 알게
                        돼요.
                    </dd>
                </div>
                <div>
                    <dt>기간과 철회</dt>
                    <dd>공유를 중지하거나 나만 보기로 바꾸거나 참가를 취소하면 바로 끝나요.</dd>
                </div>
                <div>
                    <dt>동의하지 않으면</dt>
                    <dd>순위와 다른 기능은 그대로 쓸 수 있어요.</dd>
                </div>
            </dl>
        </div>
    )
}
