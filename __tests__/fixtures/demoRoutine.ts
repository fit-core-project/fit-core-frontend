/** Test-only saved routine. Never import this from app, lib, services or utils. */
import type { RoutineFinalResponse } from "@/types/routine"

export const demoRoutineFinals: RoutineFinalResponse[] = [
    {
        routineFinalId: "final-2026-11-17",
        routineDraftId: "draft-2026-11-17",
        userId: "member-001",
        targetWorkoutDate: "2026-11-17",
        targetSplitLabel: "push",
        finalRoutinePayload: {
            fallback: false,
            generationStatus: "success",
            statusReasonCode: "none",
            rationaleSummary: ["최근 벤치프레스 기록을 반영해 작업 중량을 정했습니다."],
            routineBlocks: [
                {
                    order: 1,
                    exerciseId: "ex_1",
                    exerciseName: "벤치프레스",
                    primaryMuscles: ["chest"],
                    equipmentType: "BARBELL",
                    defaultRestSec: 180,
                    exerciseRationale: "기준 중량 확인을 위한 메인 리프트입니다.",
                    prescription: [
                        { setIndex: 1, setType: "warmup", targetReps: 10, targetWeightKg: 40, targetRir: 4, targetRestSec: 90 },
                        { setIndex: 2, setType: "working", targetReps: 8, targetWeightKg: 87.5, targetRir: 2, targetRestSec: 180 },
                    ],
                },
                {
                    order: 2,
                    exerciseId: "ex_10",
                    exerciseName: "트라이셉스 푸시다운",
                    primaryMuscles: ["triceps"],
                    equipmentType: "CABLE",
                    defaultRestSec: 60,
                    exerciseRationale: "삼두 볼륨을 채웁니다.",
                    prescription: [{ setIndex: 1, setType: "working", targetReps: 12, targetWeightKg: 22.5, targetRir: 2, targetRestSec: 60 }],
                },
            ],
            summaryTitle: "상부 가슴 볼륨업 루틴",
            totalEstimatedTime: 75,
            warnings: [],
        },
        acceptedWithoutEdits: true,
        userEditSummary: [],
        savedAt: "2026-11-16T22:00:00",
    },
]
