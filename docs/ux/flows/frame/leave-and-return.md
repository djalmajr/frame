---
id: leave-and-return
name: A frame that leaves, moves, reloads and comes back
goal: the conversation goes on after the page or the frame is replaced
start: the frame is ready
result: the status is `ready` again, and events and calls work
entry: "http://127.0.0.1:4321/host.html"
files: [packages/frame/src/frame.ts, packages/frame/src/sdk.ts]
---

## User goal

The conversation goes on after the page or the frame is replaced.

## Steps

1. Press **Remove the frame from the page**, then **Put the frame back** → `ready` again, and an event arrives.
2. Press **Move the frame to the second container** → the page opens there, and is `ready`.
3. In the page, reload it → `ready` again, with the data of now.
4. Press **Mount a second frame with the same page**, and send an event → only the frame that was asked receives it.

## Expected result

The status is `ready` again, and events and calls work.

## Criteria

- **C1** The page reloads and answers again.
- **C2** The frame leaves the page and comes back.
- **C3** The frame moves to another place.
- **C4** A page to sign in comes first, and the real one after it.
- **C5** Two frames with the same page do not hear each other.
- **C6** The page goes away in the middle of a call: the call ends.
