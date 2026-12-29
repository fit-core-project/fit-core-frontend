import AxiosController from "@/lib/axios/AxiosController"
import type { NutritionTarget } from "@/types/project"

const nutritionTargetApiClient = {
    getTarget: async (): Promise<NutritionTarget | null> => {
        // 204 → response.data === "" via interceptor → treat as null (미설정)
        const data = await AxiosController.get<NutritionTarget | null>("/api/nutrition-targets/me")
        return data || null
    },

    saveTarget: async (req: NutritionTarget): Promise<NutritionTarget> =>
        AxiosController.put<NutritionTarget>("/api/nutrition-targets/me", req),
}

export default nutritionTargetApiClient
