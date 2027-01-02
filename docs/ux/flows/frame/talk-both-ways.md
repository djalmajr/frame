---
id: talk-both-ways
name: Events and calls in both directions
goal: the application and the page talk
start: the frame is ready
result: each event and each answer arrives once, on the right side
entry: "http://127.0.0.1:4321/host.html"
files: [packages/frame/src/helpers/function-manager.ts, packages/frame/src/helpers/serialization.ts, packages/frame/src/frame.ts, packages/frame/src/sdk.ts]
---

## User goal

The application and the page talk.

## Steps

1. Press **Send the event** → the page lists it with its data.
2. In the page, send an event to the host → the host lists it under **What this page received from the guest**.
3. Press **Call the guest function** → the answer is under **Calls this page answered or made**.
4. In the page, call the functions of the host → each answer, or its error, shows in the page.

## Expected result

Each event and each answer arrives once, on the right side.

## Criteria

- **C1** An event goes from the host to the page with its data.
- **C2** An event goes from the page to the host with its data.
- **C3** Dates, maps, sets and typed arrays arrive as what they are.
- **C4** The host calls a function of the page.
- **C5** The page calls a function of the host.
- **C6** An error of a function is an error for who called it.
- **C7** A function that never answers ends in an error, and not in silence.
