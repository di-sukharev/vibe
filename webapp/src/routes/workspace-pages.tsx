import { Outlet } from 'react-router'

import { WorkspacePageErrorSection } from '@/components/WebRouteSections'

// Sits below the workspace layout, so a page that fails to render is replaced inside the shell
// and the navigation stays usable.
export default function WorkspacePages() {
  return <Outlet />
}

export function ErrorBoundary() {
  return <WorkspacePageErrorSection />
}
