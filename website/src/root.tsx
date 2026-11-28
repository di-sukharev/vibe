import type { ReactNode } from 'react'
import {
  isRouteErrorResponse,
  Links,
  Meta,
  Outlet,
  Scripts,
  ScrollRestoration,
  useRouteError,
} from 'react-router'

import { buttonVariants } from '@/components/ui/button'
import '@/styles/production.css'

export function Layout({ children }: { children: ReactNode }) {
  return (
    <html lang="ru" className="dark">
      <head>
        <meta charSet="utf-8" />
        <meta name="viewport" content="width=device-width" />
        <meta name="color-scheme" content="dark" />
        <meta name="theme-color" content="#0f0f0f" />
        <link rel="icon" type="image/svg+xml" href="/favicon.svg" />
        <link rel="icon" href="/favicon.ico" />
        <Meta />
        <Links />
      </head>
      <body>
        <a
          className="sr-only z-50 rounded-md bg-primary px-4 py-2 text-primary-foreground focus:not-sr-only focus:fixed focus:left-4 focus:top-4"
          href="#main-content"
        >
          Перейти к содержанию
        </a>
        {children}
        <ScrollRestoration />
        <Scripts />
      </body>
    </html>
  )
}

export default function Root() {
  return <Outlet />
}

export function ErrorBoundary() {
  const error = useRouteError()
  const notFound = isRouteErrorResponse(error) && error.status === 404
  const title = notFound ? 'Страница не найдена' : 'Не удалось открыть страницу'

  return (
    <main
      className="site-container flex min-h-svh flex-col items-start justify-center gap-6 py-20"
      id="main-content"
    >
      <title>{title}</title>
      <h1 className="font-heading text-3xl font-bold tracking-tight text-balance sm:text-4xl">
        {title}
      </h1>
      <p className="max-w-xl text-base leading-7 text-muted-foreground text-pretty sm:text-lg">
        {notFound
          ? 'Такой страницы нет. Возможно, её адрес изменился.'
          : 'Произошла ошибка. Вернитесь на главную страницу.'}
      </p>
      <a className={buttonVariants({ size: 'lg' })} href="/">
        На главную
      </a>
    </main>
  )
}
