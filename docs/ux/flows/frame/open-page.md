---
id: open-page
name: Open a page in a frame
goal: an application shows a page of another address, with its data
start: the host page is open and has no frame
result: the page shows the data, and the host knows that it is ready
entry: "http://127.0.0.1:4321/host.html"
files: [packages/frame/src/frame.ts, packages/frame/src/sdk.ts]
---

## User goal

An application shows a page of another address, with its data.

## Steps

1. Press **Mount the frame** → the status goes from `loading` to `ready`, and the page in the frame says `ready`.
2. Look at the page in the frame → it lists the attributes and the properties that the host gave.
3. Write an address that does not exist in **Pathname**, and mount again → the status is `error`, the list **Errors** says why, and the host goes on.

## Expected result

The page shows the data, and the host knows that it is ready.

## Criteria

- **C1** The page receives the attributes, the properties and the path.
- **C2** A page of the same address works as one of another.
- **C3** An address that does not exist raises `error`, and the host goes on.
- **C4** A page without the SDK raises `error`.
- **C5** A slow page still opens.
- **C6** Only the expected origin is heard.
- **C7** An address that changes to a wrong one raises `error`, and the next good one opens.
