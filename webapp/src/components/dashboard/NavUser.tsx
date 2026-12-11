import {
  Logout01Icon,
  MoreVerticalCircle01Icon,
  Settings01Icon,
  UserCircle02Icon,
} from '@hugeicons/core-free-icons'
import { HugeiconsIcon } from '@hugeicons/react'
import type { UserDto } from '@web-app-demo/contracts'
import { useState } from 'react'

import { Avatar, AvatarFallback, AvatarImage } from '@/components/ui/avatar'
import { Badge } from '@/components/ui/badge'
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuGroup,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu'
import {
  SidebarMenu,
  SidebarMenuButton,
  SidebarMenuItem,
  useSidebar,
} from '@/components/ui/sidebar'
import { Typography } from '@/components/typography'
import { useAvatarImage, userInitials } from '@/features/avatar'
import type { WorkspaceRoutePath } from '@/features/navigation'
import { DashboardLink } from './DashboardLink'

export function NavUser({
  accountPath,
  onLogout,
  settingsPath,
  user,
}: {
  accountPath?: WorkspaceRoutePath
  onLogout: () => Promise<void>
  settingsPath: WorkspaceRoutePath
  user: UserDto
}) {
  const { isMobile } = useSidebar()
  const { logout, status } = useAccountLogout(onLogout)
  const avatarUrl = useAvatarImage()

  return (
    <>
      {status === 'error' && (
        <Typography data-testid="logout-error" role="alert" variant="caption" tone="destructive">
          Logout failed. Please try again.
        </Typography>
      )}
      <SidebarMenu>
        <SidebarMenuItem>
          <DropdownMenu>
            <DropdownMenuTrigger
              render={
                <SidebarMenuButton
                  aria-label="Open account menu"
                  data-testid="account-menu"
                  size="lg"
                  tooltip={user.displayName ?? user.email}
                  className="data-open:bg-sidebar-accent data-open:text-sidebar-accent-foreground"
                />
              }
            >
              <AccountAvatar imageUrl={avatarUrl} user={user} />
              <div className="grid min-w-0 flex-1 gap-0.5 text-left">
                <Typography variant="control" truncate>
                  {user.displayName ?? user.email}
                </Typography>
                <div className="flex min-w-0 items-center gap-1.5">
                  <Typography
                    data-testid="current-user-email"
                    variant="caption"
                    tone="muted"
                    truncate
                  >
                    {user.email}
                  </Typography>
                  <Badge variant="outline" className="shrink-0 capitalize">
                    {user.role}
                  </Badge>
                </div>
              </div>
              <HugeiconsIcon
                className="ml-auto size-4 group-data-[collapsible=icon]:hidden"
                icon={MoreVerticalCircle01Icon}
                strokeWidth={2}
              />
            </DropdownMenuTrigger>
            <DropdownMenuContent
              align="end"
              className="min-w-56 rounded-lg"
              side={isMobile ? 'bottom' : 'right'}
              sideOffset={4}
            >
              <DropdownMenuGroup>
                <DropdownMenuLabel className="p-0">
                  <div className="flex items-center gap-2 px-1 py-1.5">
                    <AccountAvatar imageUrl={avatarUrl} user={user} />
                    <div className="grid min-w-0 flex-1 gap-0.5">
                      <Typography variant="bodySmMedium" truncate>
                        {user.displayName ?? user.email}
                      </Typography>
                      <Typography variant="caption" tone="muted" truncate>
                        {user.email}
                      </Typography>
                    </div>
                  </div>
                </DropdownMenuLabel>
              </DropdownMenuGroup>
              <DropdownMenuSeparator />
              <DropdownMenuGroup>
                {accountPath && (
                  <DropdownMenuItem render={<DashboardLink to={accountPath} />}>
                    <HugeiconsIcon icon={UserCircle02Icon} strokeWidth={2} />
                    Profile
                  </DropdownMenuItem>
                )}
                <DropdownMenuItem render={<DashboardLink to={settingsPath} />}>
                  <HugeiconsIcon icon={Settings01Icon} strokeWidth={2} />
                  Settings
                </DropdownMenuItem>
              </DropdownMenuGroup>
              <DropdownMenuSeparator />
              <DropdownMenuItem
                data-testid="account-menu-logout"
                disabled={status === 'pending'}
                onClick={() => void logout()}
                variant="destructive"
              >
                <HugeiconsIcon icon={Logout01Icon} strokeWidth={2} />
                {status === 'pending' ? 'Logging out…' : 'Log out'}
              </DropdownMenuItem>
            </DropdownMenuContent>
          </DropdownMenu>
        </SidebarMenuItem>
      </SidebarMenu>
    </>
  )
}

function useAccountLogout(onLogout: () => Promise<void>) {
  const { setOpen } = useSidebar()
  const [status, setStatus] = useState<'idle' | 'pending' | 'error'>('idle')

  const logout = async () => {
    setStatus('pending')
    try {
      await onLogout()
      setStatus('idle')
    } catch {
      setStatus('error')
      setOpen(true)
    }
  }

  return { logout, status }
}

function AccountAvatar({ imageUrl, user }: { imageUrl: string | null; user: UserDto }) {
  return (
    <Avatar className="size-8 rounded-lg after:rounded-lg">
      {imageUrl && <AvatarImage alt="" className="rounded-lg" src={imageUrl} />}
      <AvatarFallback className="rounded-lg">{userInitials(user)}</AvatarFallback>
    </Avatar>
  )
}
