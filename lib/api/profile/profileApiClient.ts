import AxiosController from "@/lib/axios/AxiosController"
import { UserResponse, UserUpdateRequest } from "@/types/project"
import { editableProfileFields } from "@/utils/profileUpdate"
import { guardProfileResponse } from "@/utils/responseGuard"

const profileApiClient = {
    getMe: async (): Promise<UserResponse> => {
        const data = await AxiosController.get<unknown>("/api/profile/me")
        guardProfileResponse(data)
        return data
    },

    updateMe: async (request: UserUpdateRequest): Promise<UserResponse> => {
        const data = await AxiosController.put<unknown>("/api/profile/me", editableProfileFields(request))
        guardProfileResponse(data)
        return data
    },

    /** 회원 탈퇴 (DELETE /api/profile/me, 204). The caller logs out afterwards. */
    withdraw: async (): Promise<void> => {
        await AxiosController.delete("/api/profile/me")
    },

    /** true when another account already uses the nickname (BE `/check-nickname` returns isDuplicate). */
    isNicknameTaken: (nickname: string): Promise<boolean> =>
        AxiosController.get<boolean>(`/api/profile/check-nickname/${encodeURIComponent(nickname)}`),

    setLinkMode: (): Promise<void> =>
        AxiosController.post("/api/v1/auth/set-link-mode"),
}

export default profileApiClient
