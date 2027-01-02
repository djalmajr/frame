#!/usr/bin/env bash
# Build the packages as published (their dist), bundle the e2e pages against
# those dist entry points, then serve the pages on ports 4321 and 4322.
set -eu
cd "$(dirname "$0")/.."
mkdir -p .e2e/logs
bun run build
bun --cwd ../frame-angular run build
bun --cwd ../frame-react run build
bun --cwd ../frame-solid run build
bun --cwd ../frame-vue run build
# Build from inside e2e/ so the outputs land flat in .e2e/dist, where the
# html files and the server expect them (entrypoint paths are preserved
# otherwise, and .e2e/dist/e2e/*.js is never served).
(cd e2e && bun build --target browser --format esm --outdir ../.e2e/dist \
  --entrypoints host.ts guest.ts react-host.tsx react-guest.tsx \
  react-routes-host.tsx react-routes-guest.tsx \
  vue-host.ts vue-guest.ts vue-routes-host.ts vue-routes-guest.ts \
  angular-host.ts angular-guest.ts angular-routes-host.ts angular-routes-guest.ts \
  solid-host.ts solid-guest.ts)
cp e2e/host.html e2e/guest.html e2e/plain.html e2e/react-host.html \
  e2e/react-guest.html e2e/react-routes-host.html e2e/react-routes-guest.html \
  e2e/vue-host.html e2e/vue-guest.html e2e/vue-routes-host.html e2e/vue-routes-guest.html \
  e2e/angular-host.html e2e/angular-guest.html e2e/angular-routes-host.html \
  e2e/angular-routes-guest.html \
  e2e/solid-host.html e2e/solid-guest.html .e2e/dist/
exec bun run e2e/server.ts
