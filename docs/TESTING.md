# Testing

[AGENTS.md](../AGENTS.md#tests-and-tdd) defines the test policy. Package scripts define commands.

## Focused runs

From the repository root:

```bash
bun run test:backend:integration -- src/modules/users/users.integration.test.ts -t 'name'
bun run test:backend:local -- src/storage/filesystem-storage.test.ts -t 'name'
bun run test:webapp
bun run e2e:webapp -- auth.spec.ts -g 'name'
bun run --cwd webapp e2e:preview
bun run test:website
```

Backend runners accept paths relative to `backend/`. Name database tests `*.integration.test.ts` and provider tests `*.live.test.ts`. Run them through their package scripts. Plain `bun test` does not prepare their environment. `test:backend:local` runs filesystem and loopback HTTP integrations without Docker or a database. `test:backend:integration` runs integrations with a real PostgreSQL test database.

## Integration database

The integration runner starts PostgreSQL in a separate Compose project, applies migrations, and removes its resources afterward. It does not remove development or local storage data.

Database names must end in `_test`. Do not override this protection for normal development. Ports derive from the checkout. Parallel integration runs from the same checkout need distinct ports.

For a TDD loop, keep the database after the first run:

```bash
TEST_KEEP_DOCKER=1 bun run test:backend:integration -- src/modules/users/users.integration.test.ts
TEST_SKIP_DOCKER=1 TEST_DATABASE_URL='<kept test database URL>' \
  bun run test:backend:integration -- src/modules/users/users.integration.test.ts -t 'name'
```

Find its project and port with `docker compose ls` and `docker ps`. After the last iteration, remove that run's `postgres_test`, named test volume, and network. Never use `docker compose down -v`: it can also delete storage data.

## Client tests

Test client behavior through the browser journeys in `webapp/e2e/specs`. `bun run test:webapp` runs these journeys against the test backend and database. Test shared request schemas through backend HTTP integration tests.

## What to check

Write integration tests that exercise real components together. Examples include an HTTP request that changes database records, a job that uses its repository, or a command that operates on temporary files. Replace external providers when needed. Do not replace internal components or test helper functions in isolation.

Check API responses and resulting database changes. For external providers, check requests sent to their test implementations. Include successful cases, denied access, and relevant failures, such as invalid input or provider errors.

An API test and a browser test can cover the same user journey. The API test checks server behavior. The browser test checks the interaction that needs a browser.

Do not add unit tests, component tests, or tests of UI wording, CSS, markup, visual appearance, or snapshots. Screenshots support the user's visual review. Do not compare them against saved images as an automated test.

## Session and query changes

When changing session or query code, check these cases:

- After successful sign-out, the previous user's data is removed from the UI and query cache.
- After an account change, the previous user's data cannot appear in the new account, including in other tabs.
- A delayed response from before sign-out or an account change cannot restore the previous session or its data.
- A response for old query parameters cannot replace the results for the current parameters.

For example, start a request as user A, switch to user B, then let A's response arrive. B's session and data must remain unchanged.

## Frontend rendering and routing

Check a fresh development server and production preview. A warm cache can hide dependency discovery and startup costs.

When routing changes, verify direct links, reloads, search and hash values, and replacement history. Exercise optional enhancements when imports or browser capabilities fail.

Inspect browser requests before diagnosing a stuck loading fallback as an authentication failure. Preserve the trace for environment failures, then rerun unchanged code.

## Browser tests and screenshots

Install Google Chrome once with `bun run e2e:install`. Webapp E2E needs Docker. Webapp specs are in `webapp/e2e/specs` and use stable `data-testid` selectors.

The runner starts a test database, backend, and the React Router development server. `e2e:preview` builds the webapp with the test backend origin and runs the same journeys through Vite production preview. Both modes use the real backend and an isolated test database. It seeds test accounts and removes its database afterward. Reports and failure artifacts are in `webapp/e2e/.artifacts`.

`test:website` builds the public website and checks its browser behavior through production preview. Its specs are in `website/e2e/specs`. It needs no backend or database. The root `test` command includes this check.

Webapp E2E and webapp screenshots share a Compose project. Run them separately or set different `COMPOSE_PROJECT_NAME` values. `E2E_KEEP_DOCKER=1` keeps the database; `E2E_SKIP_DOCKER=1` uses an existing test database.

`bun run e2e:webapp:s3` runs the avatar journey against local S3. [UI](UI.md#visual-check) explains screenshots. See [Mobile E2E](#mobile-e2e) for Maestro.

## Other checks

`bun run test:scripts` tests retained repository scripts without contacting production services.

`bun run smoke:backend:docker` checks the backend image against an isolated test database. `bun run --cwd backend test:live` runs configured provider suites and can send real email. See [Storage](STORAGE.md) and [Email](EMAIL.md).

## Dependency audit

`bun run audit` runs `bun audit` and fails on advisories. Run it after dependency updates and before release. Fix advisories with compatible updates. Skip an advisory only with the user's approval. Apply the approved exception for that run unless a persistent exception was requested.

The `audit` script has these approved temporary exceptions:

- `GHSA-g3hv-75wg-m249` for `minimatch`. ESLint, `typescript-eslint`, Storybook, and Expo use it.
- `GHSA-3g3m-2fjr-6pw4` for `glob`. Storybook and Expo use it.

The fixed versions are new major versions that these tools do not support yet. The packages run only in development tools and do not go into built applications. Remove each `--ignore` flag when the tools release compatible versions.

The root `overrides` pins `effect` to a patched 3.x version for `GHSA-7589-6fvf-x4pw`. Prisma 7 pins a vulnerable version through `@prisma/config`. Remove the override when a Prisma 7 release depends on a fixed version.

Keep transitive overrides only while needed. Upgrade the three Prisma packages together and verify backend types, tests, and affected client behavior.

## Mobile tests

Test mobile client behavior with the Maestro journey below. Billing and push tests use the real backend and PostgreSQL. Billing tests cover both configuration modes. Add social sign-in integration tests when that feature is enabled.

### Mobile E2E

Maestro requires Java 17+, its CLI, and an installed Expo development build. Expo Go cannot run the flow. Use the pinned installer through `bun run --cwd mobile e2e:maestro:setup`.

Prepare a test database, apply migrations, and run the backend against it. Start Metro with `EXPO_PUBLIC_E2E=1` and a reachable API address. Then run:

```bash
EXPO_PUBLIC_E2E=1 MAESTRO_DEV_SERVER_URL=http://<LAN_IP>:8081 \
  E2E_API_HEALTH_URL=http://<LAN_IP>:3000/health bun run e2e:mobile
```

The runner does not install the application or start its services. Its options are in `mobile/.maestro/.env.example`. Never point it at the development database. For a renamed app, set `MAESTRO_APP_ID`.

The auth flow verifies registration, session restoration after restart, and sign-out. Run it after changes to flows or launch behavior. `bun run mobile:template:check --published` checks branch publication, runs the repository checks, and exports iOS, Android, and web bundles. It does not run a device journey.

Use stable `testID` selectors. Reveal secure password input before typing. Dismiss the keyboard through scrolling or static content, rather than `hideKeyboard`. Keep important controls fully visible before tapping.
