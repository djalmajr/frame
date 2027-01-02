#!/usr/bin/env bash
# Build the packages as published (their dist), bundle the e2e pages against
# those dist entry points, then serve the pages on ports 4321 and 4322.
set -eu
cd "$(dirname "$0")/.."
mkdir -p .e2e/logs
bun run build
bun --cwd ../frame-react run build
bun --cwd ../frame-solid run build
bun build --target browser --format esm --outdir .e2e/dist \
  --entrypoints e2e/host.ts e2e/guest.ts e2e/react-host.tsx e2e/react-guest.tsx \
  e2e/solid-host.ts e2e/solid-guest.ts
cp e2e/host.html e2e/guest.html e2e/plain.html e2e/react-host.html \
  e2e/react-guest.html e2e/solid-host.html e2e/solid-guest.html .e2e/dist/
exec bun run e2e/server.ts
