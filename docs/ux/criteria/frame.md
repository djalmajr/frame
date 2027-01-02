# The criteria of the journeys and their tests

Each criterion of `docs/ux/flows`, with the test that checks it. `gap` says what has no test.
The tests of `packages/frame` run in Chromium, WebKit and Firefox.

## open-page

| Criterion | State | Layer | File | Test | Note |
| --- | --- | --- | --- | --- | --- |
| C1 | test | browser | `packages/frame/tests/e2e/opening.e2e.ts` | `ready, and the guest receives the attributes, the properties, and the pathname` |  |
| C2 | test | browser | `packages/frame/tests/e2e/opening.e2e.ts` | `one test uses the same origin` |  |
| C3 | test | browser | `packages/frame/tests/e2e/errors.e2e.ts` | `an address that does not exist raises the error event, and the host goes on` |  |
| C4 | test | browser | `packages/frame/tests/e2e/errors.e2e.ts` | `a page without the SDK raises the error event, and the host goes on` |  |
| C5 | test | browser | `packages/frame/tests/e2e/lifecycle.e2e.ts` | `a page that answers after 12 seconds still becomes ready` |  |
| C6 | test | browser | `packages/frame/tests/e2e/errors.e2e.ts` | `expectedOrigin wrong, and the host goes on` |  |
| C7 | test | unit | `packages/frame/tests/frame.test.ts` | `says error when src changes to what is not an address, and opens the next one` |  |

## change-data

| Criterion | State | Layer | File | Test | Note |
| --- | --- | --- | --- | --- | --- |
| C1 | test | browser | `packages/frame/tests/e2e/changes.e2e.ts` | `an attribute, a value, and a function after ready; watch sees the new and the old value` |  |
| C2 | test | browser | `packages/frame/tests/e2e/changes.e2e.ts` | `changes made after the guest loads but before ready arrive` |  |
| C3 | test | browser | `packages/frame/tests/e2e/binary.e2e.ts` | `a property buffer is copied, so the host can send it again` |  |

## talk-both-ways

| Criterion | State | Layer | File | Test | Note |
| --- | --- | --- | --- | --- | --- |
| C1 | test | browser | `packages/frame/tests/e2e/events.e2e.ts` | `host to guest with data` |  |
| C2 | test | browser | `packages/frame/tests/e2e/events.e2e.ts` | `guest to host with data` |  |
| C3 | test | browser | `packages/frame/tests/e2e/events.e2e.ts` | `host to guest with Date, Map, Set, RegExp and typed arrays` |  |
| C4 | test | browser | `packages/frame/tests/e2e/functions.e2e.ts` | `the host calls a function of the guest` |  |
| C5 | test | browser | `packages/frame/tests/e2e/functions.e2e.ts` | `the guest calls a function of the host` |  |
| C6 | test | browser | `packages/frame/tests/e2e/functions.e2e.ts` | `an error on each side` |  |
| C7 | test | browser | `packages/frame/tests/e2e/functions.e2e.ts` | `one that never answers times out after five seconds` |  |

## leave-and-return

| Criterion | State | Layer | File | Test | Note |
| --- | --- | --- | --- | --- | --- |
| C1 | test | browser | `packages/frame/tests/e2e/lifecycle.e2e.ts` | `the page reloads itself and answers again` |  |
| C2 | test | browser | `packages/frame/tests/e2e/lifecycle.e2e.ts` | `the element leaves the document and comes back` |  |
| C3 | test | browser | `packages/frame/tests/e2e/lifecycle.e2e.ts` | `the element moves to another parent` |  |
| C4 | test | browser | `packages/frame/tests/e2e/lifecycle.e2e.ts` | `a page to sign in, without the SDK, and the real one after it` |  |
| C5 | test | browser | `packages/frame/tests/e2e/lifecycle.e2e.ts` | `two frames with the same page do not hear each other` |  |
| C6 | test | browser | `packages/frame/tests/e2e/lifecycle.e2e.ts` | `the page goes away with a call on its way` |  |

## follow-the-route

| Criterion | State | Layer | File | Test | Note |
| --- | --- | --- | --- | --- | --- |
| C1 | test | browser | `packages/frame/tests/e2e/routes.e2e.ts` | `the person navigates in the guest: one navigate, and the host sends the path back` |  |
| C2 | test | browser | `packages/frame/tests/e2e/routes.e2e.ts` | `the host changes pathname: the guest goes there and tells nothing back` |  |
| C3 | test | browser | `packages/frame/tests/e2e/routes.e2e.ts` | `back and forward of the browser in the guest` |  |
| C4 | test | browser | `packages/frame/tests/e2e/routes.e2e.ts` | `three changes of the host in a row: the guest ends in the last one` |  |
| C5 | test | browser | `packages/frame/tests/e2e/routes.e2e.ts` | `the host sends a path the guest refuses, then the person navigates: it is told` |  |
