/** Navigation hint only. The server checks current permissions on every privileged request. */
export function hasAdminRole(authorities: string | null | undefined): boolean {
    return typeof authorities === "string" && authorities.split(",").some((role) => role.trim() === "ROLE_ADMIN")
}
