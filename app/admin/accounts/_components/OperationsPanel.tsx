"use client"

import Link from "next/link"
import { Button, ButtonLink, EmptyState, Notice, Section, Surface, Tag, cx } from "@/components/ui"
import { ADMIN_AI_BUDGET_PATH } from "@/app/ai-budget/budgetApi"
import { useAccess, useRemote } from "../_lib/accessSession"
import { operationsApi } from "../_lib/consoleClient"
import {
    LEVEL_LABEL,
    OPERATOR_PAGE,
    TRAINERS_PATH,
    auditActionLabel,
    formatCount,
    healthMetrics,
    todosOf,
    type Metric,
} from "../_lib/consoleModel"
import type { Level, Operations } from "../_lib/operationsApi"
import { formatDateTime } from "../_lib/trainerAdminModel"
import { Facts, RemoteSection } from "./parts"

export const loadOperations = (signal: AbortSignal) => operationsApi.getOperations(signal)

/** The word always comes with it. Colour alone never says how bad something is. */
export function LevelTag({ level }: { level: Level }) {
    return <Tag tone={level === "WARNING" || level === "CRITICAL" ? "danger" : "neutral"}>{LEVEL_LABEL[level]}</Tag>
}

/**
 * In the admin screens the metrics are the owner's. The server refuses them to an ordinary admin, so nothing is asked for one:
 * its 403 would close every admin screen for somebody who may use the others.
 */
export default function OperationsPanel() {
    const { access } = useAccess()
    if (access.owner) return <OwnerOperations />
    return (
        <EmptyState
            title="운영 지표는 소유자만 볼 수 있어요"
            body="소유자에게 위임 관리자로 초대받고 인증 앱을 등록했다면 전용 화면에서 볼 수 있어요."
            action={<ButtonLink href={OPERATOR_PAGE}>운영 지표 전용 화면</ButtonLink>}
        />
    )
}

/** Loaded on opening and on request. It is not polled: the server asks for at most one request a minute. */
function OwnerOperations() {
    const { remote, reload } = useRemote(loadOperations)
    return (
        <RemoteSection remote={remote} label="운영 지표" onRetry={reload}>
            {(operations) => <OperationsReport operations={operations} adminLinks onRefresh={reload} />}
        </RemoteSection>
    )
}

type OperationsReportProps = Omit<OperationsViewProps, "operations"> & {
    /** Null when this server does not have the metrics yet. */
    operations: Operations | null
}

export function OperationsReport({ operations, adminLinks, onRefresh }: OperationsReportProps) {
    if (operations) return <OperationsView operations={operations} adminLinks={adminLinks} onRefresh={onRefresh} />
    return (
        <EmptyState
            title="아직 운영 지표를 볼 수 없어요"
            body="서버에 이 기능이 열리면 여기에 나와요."
            action={<Button onClick={onRefresh}>다시 확인</Button>}
        />
    )
}

type OperationsViewProps = {
    operations: Operations
    /** The ways to the trainers and to the money. Only the owner's console has them: an operator may open neither. */
    adminLinks: boolean
    onRefresh: () => void
}

export function OperationsView({ operations, adminLinks, onRefresh }: OperationsViewProps) {
    const { membership, consentRevision, audit } = operations
    const problems = healthMetrics(operations).filter((metric) => metric.level !== "OK").length
    const counted = audit.data?.counts.filter((item) => item.count > 0) ?? []
    return (
        <div className="flex flex-col gap-8">
            <div className="flex flex-wrap items-start justify-between gap-3">
                <div className="min-w-0">
                    <h2 className="text-title-sm font-bold text-ink">
                        {problems > 0 ? `확인할 지표가 ${problems}개 있어요` : operations.level === "OK" ? "모든 지표가 정상이에요" : "일부 지표를 확인하지 못했어요"}
                    </h2>
                    <p className="text-body-sm text-ink-2">{formatDateTime(operations.generatedAt)} 기준이에요.</p>
                </div>
                <Button onClick={onRefresh}>새로고침</Button>
            </div>

            <Section title="서버와 AI">
                <ul aria-label="서버와 AI 지표" className="divide-y divide-hairline rounded-panel border border-hairline">
                    {healthMetrics(operations).map((metric) => (
                        <MetricRow key={metric.key} metric={metric} />
                    ))}
                </ul>
                {adminLinks && (
                    <p className="text-body-sm text-ink-2">
                        금액은 이 화면에 나오지 않아요. 소유자는{" "}
                        <Link href={ADMIN_AI_BUDGET_PATH} className="font-bold text-brand underline underline-offset-4">
                            AI 예산
                        </Link>
                        에서 볼 수 있어요.
                    </p>
                )}
            </Section>

            <Section title="회원 연결과 정원">
                {membership.data ? (
                    <Surface className="flex flex-col gap-4">
                        <Facts
                            items={[
                                ["이용 중인 연결", `${formatCount(membership.data.activeMemberships)}건`],
                                ["이용 중인 트레이너", `${formatCount(membership.data.activeTrainers)}명`],
                                ["정원이 찬 트레이너", `${formatCount(membership.data.trainersAtCapacity)}명`],
                                ["정원을 정하지 않은 트레이너", `${formatCount(membership.data.trainersWithoutCapacity)}명`],
                                ["트레이너가 둘 이상인 회원", `${formatCount(membership.data.membersWithMultipleLinks)}명`],
                            ]}
                        />
                        {membership.data.membersWithMultipleLinks > 0 && (
                            <p className="text-body-sm text-ink">
                                회원 한 명에게는 트레이너 한 명만 연결돼야 해요. 기존 연결은 자동으로 끊지 않고, 회원이 직접 정리해요.
                            </p>
                        )}
                        {adminLinks && (
                            <p>
                                <Link href={TRAINERS_PATH} className="inline-flex min-h-11 items-center text-body-sm font-bold text-brand underline underline-offset-4">
                                    트레이너별 정원 보기
                                </Link>
                            </p>
                        )}
                    </Surface>
                ) : (
                    <CannotCheck />
                )}
            </Section>

            <Section title="동의문을 개정하기 전에">
                {consentRevision.data ? (
                    <Surface className="flex flex-col gap-3">
                        <p className="text-body text-ink">
                            지금 유예 기간 없이 개정하면 연결{" "}
                            <strong className="tabular-nums">{formatCount(consentRevision.data.affectedMemberships)}건</strong>이 끝나요.
                        </p>
                        <p className="text-body-sm text-ink-2">
                            현재 안내 버전 {consentRevision.data.noticeVersion}. 이전 버전에 동의한 회원은{" "}
                            {formatCount(consentRevision.data.outdatedConsents)}명이에요.
                        </p>
                    </Surface>
                ) : (
                    <CannotCheck />
                )}
            </Section>

            <Section title={audit.data ? `최근 ${audit.data.windowDays}일 관리 작업` : "관리 작업"}>
                {!audit.data ? (
                    <CannotCheck />
                ) : counted.length === 0 ? (
                    <p className="text-body-sm text-ink">이 기간에는 관리 작업이 없었어요.</p>
                ) : (
                    <Surface>
                        <Facts items={counted.map((item) => [auditActionLabel(item.action), `${formatCount(item.count)}건`])} />
                    </Surface>
                )}
            </Section>
        </div>
    )
}

function CannotCheck() {
    return (
        <Notice title="지금은 확인할 수 없어요">
            <p>서버가 이 항목을 읽지 못했어요. 문제가 없다는 뜻은 아니에요.</p>
        </Notice>
    )
}

function MetricRow({ metric: { title, level, value, details } }: { metric: Metric }) {
    return (
        <li className="grid gap-x-6 gap-y-1 px-4 py-4 sm:px-5 lg:grid-cols-[13rem_minmax(0,1fr)]">
            <div className="flex items-center justify-between gap-3 lg:flex-col lg:items-start lg:justify-start lg:gap-1.5">
                <h3 className="text-body-sm font-bold text-ink">{title}</h3>
                <LevelTag level={level} />
            </div>
            <div className="min-w-0">
                <p className={cx("text-title-sm font-bold tabular-nums", level === "WARNING" || level === "CRITICAL" ? "text-danger-ink" : "text-ink")}>{value}</p>
                {details.map((detail) => (
                    <p key={detail} className="text-body-sm text-ink-2">
                        {detail}
                    </p>
                ))}
            </div>
        </li>
    )
}

/** What to look at now, for the owner's admin home. One request, and only counts. */
export function OperationsTodos() {
    const { remote, reload } = useRemote(loadOperations)
    return (
        <RemoteSection remote={remote} label="확인할 일" onRetry={reload}>
            {(operations) => <TodoList operations={operations} />}
        </RemoteSection>
    )
}

export function TodoList({ operations }: { operations: Operations | null }) {
    if (!operations) return <p className="text-body-sm text-ink-2">서버에 운영 지표가 열리면 확인할 일이 여기에 나와요.</p>
    const todos = todosOf(operations)
    return (
        <div className="flex flex-col gap-2">
            {todos.length === 0 ? (
                <p className="text-body text-ink">지금 확인할 일이 없어요.</p>
            ) : (
                <ul aria-label="확인할 일" className="divide-y divide-hairline rounded-panel border border-hairline">
                    {todos.map(({ key, level, text, href, action }) => (
                        <li key={key} className="flex flex-wrap items-center gap-x-3 gap-y-1 px-4 py-2 sm:px-5">
                            {level && <LevelTag level={level} />}
                            <p className="min-w-0 flex-1 basis-40 text-body-sm font-medium text-ink">{text}</p>
                            <Link
                                href={href}
                                className="-mr-2 inline-flex min-h-11 items-center rounded-control px-2 text-body-sm font-bold text-brand hover:bg-surface"
                            >
                                {action}
                            </Link>
                        </li>
                    ))}
                </ul>
            )}
            <p className="text-caption text-ink-2">{formatDateTime(operations.generatedAt)} 기준</p>
        </div>
    )
}
