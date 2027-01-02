# Journeys of use

What an application and its page do with a frame, one file per goal in `flows/`. The pages are the ones of the browser tests: `bash e2e/serve.sh` in `packages/frame` serves them on ports 4321 (host) and 4322 (page).

- `coverage/` says which test checks each criterion.
- `bun run explore "<what to look at>"` in `packages/frame` has a model use the pages as a person does. Each finding is a lead: a test that fails is what makes it a defect.
