# AGENTS.md

## Working agreement

The user is not a programmer. The user owns the product. You own all the engineering decisions.

Use the user's language for conversation, product documents, and tasks. Write technical documents and agent instructions in English. Follow ASD-STE100: short sentences, active voice, and consistent terms. Use complete sentences and enough words to make each instruction clear.

Before you add complexity for an unlikely race condition or security case, explain the failure, its probability, and its cost to the user in plain words. Wait for approval.

## Project

| Path                     | Purpose                                                                 |
| ------------------------ | ----------------------------------------------------------------------- |
| `packages/contracts`     | Shared Zod schemas for API requests, responses, and errors              |
| `packages/eslint-config` | Shared ESLint rules for the code style of all applications              |
| `backend`                | Bun/Hono API and background processes; Prisma and PostgreSQL            |
| `webapp`                 | React Router app for signed-in users; pages render in the browser (CSR) |
| `website`                | Public React Router pages rendered at build time (SSG)                  |
| `mobile`                 | Expo application for iOS, Android, and web                              |
| `tasks`                  | Product tasks; read its README before you create or complete a task     |

Read each application's README for local setup instructions and rules for running it.

## Architecture

Define API changes in `packages/contracts`. The backend validates shared schemas. Clients import shared types and validation rules. Never duplicate API types in applications.

Keep backend features in `backend/src/modules/<feature>`. HTTP handlers call application services. Add a domain layer only for business rules. Other modules import a feature only through its `index.ts`.

Keep webapp features in `webapp/src/features/<feature>`. Features own API calls, queries, forms, and components. Routes build pages using the public exports of features. Shared platform code and UI primitives must not import features. Mobile follows the same feature boundaries; `src/composition` connects providers to their APIs.

Put public pages in `website`. Use `webapp` for pages that require sign-in and for order and payment pages.

React Router renders the SPA root during the build, even with `ssr: false`. Keep its imports safe without browser APIs or a live backend. Check their Node startup cost.

Record significant architecture and infrastructure decisions in `backend/adr/` as numbered Markdown files. Examples include changing application boundaries, choosing a database or external service, or changing how background work or deployment runs. Explain the problem, chosen approach, reasons, and tradeoffs. Read relevant records before making these changes. [Current architecture](backend/adr/0001-application-architecture.md) records the starting decisions.

## Code style

- Validate unknown input once, at the boundary that receives it. Pass typed values inward. Do not check again what a schema or type already guarantees.
- Keep related logic together. Extract a helper when code is reused, when a helper names a clear concept, or to keep validation and supporting details below the main success path.
- Inline trivial one-use values. Keep a named variable when it makes a complex expression clearer.
- Use `const`. Use a ternary or an early return instead of reassignment or `else`.
- Use `map`, `filter`, and `flatMap` for transformations. Use `for…of` for sequential `await` or an early exit.
- Rely on type inference. Add explicit types to exports or where inference is unclear. Never use `any`.
- Do not rename imports. Do not use `import * as` for project modules.
- Load heavy modules with dynamic `import()` only in the code paths that need them.
- Catch an error only where the code handles it: retry, clean up, return an API error, or contain an optional renderer. Let other errors propagate.
- Prefer Bun APIs in new `backend` and `scripts` code. Browser code and frontend builds do not run on Bun.
- Write comments only for constraints and behavior that the code does not make clear.

## Database

Use PostgreSQL and the existing backend before adding another service. Add a queue, cache, broker, or other services only if load (RPS) grows and the existing system becomes insufficient.

Generate migrations with Prisma: edit `backend/prisma/schema/`, then run `bun run --cwd backend prisma:migrate`. Use custom migration SQL only on request or for database features Prisma cannot represent. Keep `prisma`, `@prisma/client`, and `@prisma/adapter-pg` on the same exact 7.x version. Always install them with an explicit version, because the npm `latest` tag can point to Prisma 8. Prisma 8 has a different API. Upgrade to it only after a separate decision.

Use PostgreSQL `uuidv7()` defaults for generated primary IDs. Use `@db.Uuid` for those IDs and their foreign keys.

Deployment applies migrations before switching application code. Keep migrations compatible with the running version. For changes to existing data, explain what will be changed or deleted.

## Background work

Use the PostgreSQL outbox to store tasks that must survive restarts. When a database change needs a background task, save both in one transaction.

Declare recurring jobs in `backend/src/jobs.ts` and schedules in `backend/src/job-schedules.json`. Use the existing scheduler and workers. See [Background jobs](docs/BACKGROUND_JOBS.md) for handlers and operations.

## Tests and checks

Use TDD for behavior changes and bug fixes. Confirm the expected failure, implement, then refactor. Copy and styling changes need no TDD.

**Write only tests that catch real user or business bugs:**
- **Yes:** HTTP API and background-job integration tests with a real PostgreSQL test database (e.g. sign-in issues a session, a user cannot access admin routes, outbox jobs run once).
- **Yes:** Critical Playwright E2E journeys against the real backend only when API tests cannot prove the flow (e.g. login, role redirects, avatar upload).
- **No:** Unit tests, React component/jsdom tests, CSS/markup/wording assertions, or snapshots (e.g. rendering a form or checking `className` or button text). Add a pure unit test only as a last resort for complex standalone domain logic (such as pricing, tax, or parser rules) that cannot be verified practically through HTTP or database integration tests.
- **No:** Tests for shell, build, theme, or docs scripts (e.g. testing `theme.mjs`, `precompress-static.mjs`, or Markdown links).

**Never invent custom checker scripts or gates:**
- **Use standard tools only:** `tsc` (`typecheck`), `eslint` (`lint`), real tests, and real builds.
- **Never create:** custom AST/regex style, typography, or architecture linters (`architecture:check`, custom ESLint typography/import plugins), Markdown/doc link checkers (`template:check`, `docs:check`), Docker/browser fake smoke scripts (`docker-smoke`, `browser-smoke`), screenshot generators (`screens:*`), Storybook catalogs, or coverage gates.

See [Testing](docs/TESTING.md).

## UI

Use the existing design system and generated shadcn primitives. Keep styles inside product components, such as login forms and user cards. Use theme tokens. Arrange product components in the parent with layout wrappers such as `Stack` (`row`/`column`), `PageContainer`, or a plain `div`. Do not pass `className` or `style` to product components. This restriction does not apply to generated shadcn primitives.

Use the application's icon library. Keep one icon style per application. Never recreate standard UI icons with custom SVG, CSS, or emoji.

Contain failures in optional renderers. Keep page content and navigation usable when initialization or rendering fails.

Show real data. Follow [UI](docs/UI.md) for UI states, accessibility, component generation, and theme changes. The user performs the final visual check. Interactive browser use requires an explicit request.

## Verification and documentation

At the end of a task, before a commit, run relevant type checks, lint, tests, and builds locally through package scripts. Do not run them after each edit. During TDD, run only the current test. Run `bun run check` before releases or when changes affect more than one application. Never add cloud CI. Report changes, checks, failures, and required user actions. Never claim checks you did not run.

Document only decisions, constraints, and procedures that are not clear from code or configuration. For other documentation, update an existing document if it covers the topic. Add a new document only for a new topic. Never repeat instructions or add code inventories, such as lists of files or functions.

## Git and safety

Before changing Git state, inspect status and remotes. Create, delete, rename, or switch branches only on explicit request. Create, move, or remove worktrees only on explicit request. Commit, push, rebase, or reset only on explicit request. Never stash or discard another person's work. Never add AI attribution to commits.

Ask before destructive actions, spending, or changing who can read or modify existing data. Do not ask again for an action the user has already explicitly authorized. Never print or commit secrets or personal data. Never weaken authentication, permissions, validation, encryption, rate limits, or auditing.

Keep temporary files in the system temp/ directory. Delete them after use. Start your processes on unused ports. Stop only processes you started.

## Deployment

Deploy only on request. Follow [Deployment](docs/DEPLOYMENT.md) and the chosen host's procedures. Stop if there are uncommitted changes or the selected commit has not been fully pushed. Stop if the commit to deploy is unclear. Build from that immutable revision.

Publish the website and webapp independently as static files. Run the backend image as separate API and background processes. Apply database migrations before replacing those processes. Production infrastructure and deployment tooling belong to the derived project.

## Maintenance

Add required npm packages without asking when no existing dependency covers the need. Choose the most popular, actively maintained open-source solution. Before installing, check its repository for recent commits or releases and avoid abandoned packages.

Clean declarative code. Remove code your changes make unused.

No slop and make no mistakes 🤙🗿
