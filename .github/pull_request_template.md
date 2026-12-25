<!-- What changes for the person using Loam, in a sentence or two. Link the issue: "Closes #123". -->

## What changes

## How it was checked

- [ ] `npm run lint` and `npm run typecheck`
- [ ] `npm run test:unit`
- [ ] `npm run test:api` (and `npm run test:lifecycle` for a change to the launcher, the proxy or how an engine is started and stopped)
- [ ] `npm run test:ui` for a change to the interface, with a test for a new flow
- [ ] New behaviour has a test; a fixed bug has a test that failed before the fix

## Ground rules

- [ ] No new outbound connection, no remote asset, no telemetry
- [ ] No real chats in tests, screenshots or this description
- [ ] A change to the database is a new migration at the end of `lib/migrations.ts`, with its test
- [ ] `CHANGELOG.md` has a line under "Unreleased" if the change is one a user would notice
- [ ] README, CONTRIBUTING or `docs/` updated where they describe what changed
