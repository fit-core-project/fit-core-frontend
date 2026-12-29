import AxiosController from "@/lib/axios/AxiosController"
import type {
    ProgramCreateRequest,
    ProgramDetailResponse,
    ProgramSummaryResponse,
    ProgramUpdateRequest,
} from "@/types/program"

const programApiClient = {
    createProgram: async (request: ProgramCreateRequest): Promise<ProgramDetailResponse> =>
        AxiosController.post<ProgramDetailResponse>("/api/programs", request),

    updateProgram: async (programId: string, request: ProgramUpdateRequest): Promise<ProgramDetailResponse> =>
        AxiosController.patch<ProgramDetailResponse>(`/api/programs/${programId}`, request),

    getActiveProgram: async (): Promise<ProgramSummaryResponse | null> => {
        const data = await AxiosController.get<ProgramSummaryResponse | "" | null>("/api/programs/active")
        return data || null
    },

    getProgram: async (programId: string): Promise<ProgramDetailResponse> =>
        AxiosController.get<ProgramDetailResponse>(`/api/programs/${programId}`),

    getPrograms: async (): Promise<ProgramSummaryResponse[]> =>
        AxiosController.get<ProgramSummaryResponse[]>("/api/programs"),

    archiveProgram: async (programId: string): Promise<ProgramDetailResponse> =>
        AxiosController.delete<ProgramDetailResponse>(`/api/programs/${programId}`),

    activateProgram: async (programId: string): Promise<ProgramDetailResponse> =>
        AxiosController.patch<ProgramDetailResponse>(`/api/programs/${programId}/activate`),

    deleteProgramPermanently: async (programId: string): Promise<void> =>
        AxiosController.delete<void>(`/api/programs/${programId}/permanent`),
}

export default programApiClient
