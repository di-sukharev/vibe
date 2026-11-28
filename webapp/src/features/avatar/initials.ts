import type { UserDto } from '@web-app-demo/contracts'

export function userInitials(user: UserDto) {
  return (user.displayName?.trim() || user.email)
    .split(/[\s@._-]+/)
    .filter(Boolean)
    .slice(0, 2)
    .map((part) => part[0]?.toUpperCase() ?? '')
    .join('')
}
