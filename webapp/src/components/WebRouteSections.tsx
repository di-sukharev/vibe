import { Alert02Icon, FileNotFoundIcon, ShieldUserIcon } from '@hugeicons/core-free-icons'
import { HugeiconsIcon, type IconSvgElement } from '@hugeicons/react'
import { Link } from 'react-router'
import type { ReactNode } from 'react'
import { useState } from 'react'

import { PageContainer, PageHeader } from '@/components/PageLayout'
import { Button } from '@/components/ui/button'
import { Card, CardContent } from '@/components/ui/card'
import { Empty, EmptyContent, EmptyHeader, EmptyMedia } from '@/components/ui/empty'
import { Spinner } from '@/components/ui/spinner'
import { Typography } from '@/components/typography'

type HomeDestination = '/login' | '/app' | '/admin'

export function SessionLoadingSection() {
  return (
    <RouteStateCard
      description="Checking session..."
      icon={ShieldUserIcon}
      title="Loading workspace"
    >
      <Spinner />
    </RouteStateCard>
  )
}

export function SessionErrorSection({ retry }: { retry: () => Promise<void> }) {
  const [retryPending, setRetryPending] = useState(false)

  async function retrySession() {
    setRetryPending(true)
    try {
      await retry()
    } catch {
      // The existing session error remains visible and retryable.
    } finally {
      setRetryPending(false)
    }
  }

  return (
    <RouteStateCard
      alert
      description="Your session was not cleared. Check the connection and try again."
      icon={Alert02Icon}
      title="Session check is temporarily unavailable"
    >
      <Button disabled={retryPending} onClick={() => void retrySession()} type="button">
        {retryPending ? 'Trying again…' : 'Try again'}
      </Button>
    </RouteStateCard>
  )
}

export function NotFoundSection({ destination }: { destination: HomeDestination }) {
  const authenticated = destination !== '/login'

  return (
    <RouteStateCard
      description="The page you requested does not exist or may have moved."
      icon={FileNotFoundIcon}
      title="Page not found"
    >
      <Button
        nativeButton={false}
        render={
          authenticated ? (
            <Link to={destination} />
          ) : (
            <Link to="/login" />
          )
        }
      >
        {authenticated ? 'Return to workspace' : 'Return to sign in'}
      </Button>
    </RouteStateCard>
  )
}

export function RouteErrorSection() {
  return (
    <RouteStateCard
      alert
      description="Reload the page or go to the home page."
      icon={Alert02Icon}
      title="Something went wrong"
    >
      <div className="flex flex-wrap justify-center gap-2">
        <Button onClick={() => window.location.reload()} type="button">
          Reload page
        </Button>
        <Button nativeButton={false} render={<Link to="/" />} variant="outline">
          Go to home page
        </Button>
      </div>
    </RouteStateCard>
  )
}

export function WorkspacePageErrorSection() {
  return (
    <PageContainer>
      <PageHeader
        actions={
          <Button onClick={() => window.location.reload()} type="button">
            Reload page
          </Button>
        }
        description="Reload the page or choose another section in the menu."
        title="This page could not be shown"
      />
    </PageContainer>
  )
}

function RouteStateCard({
  alert = false,
  children,
  description,
  icon,
  title,
}: {
  alert?: boolean
  children: ReactNode
  description: string
  icon: IconSvgElement
  title: string
}) {
  return (
    <main className="flex min-h-svh items-center justify-center bg-muted/30 p-5">
      <Card className="w-full max-w-lg shadow-sm">
        <CardContent>
          <Empty
            className="p-4 sm:p-8"
            aria-live={alert ? 'assertive' : undefined}
            role={alert ? 'alert' : undefined}
          >
            <EmptyHeader>
              <EmptyMedia variant="icon">
                <HugeiconsIcon aria-hidden icon={icon} strokeWidth={2} />
              </EmptyMedia>
              <Typography as="h1" variant="h4" balance>
                {title}
              </Typography>
              <Typography variant="bodySm" tone="muted" align="center" pretty>
                {description}
              </Typography>
            </EmptyHeader>
            <EmptyContent>{children}</EmptyContent>
          </Empty>
        </CardContent>
      </Card>
    </main>
  )
}
