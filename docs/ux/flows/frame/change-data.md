---
id: change-data
name: Change what the page shows
goal: what the application changes shows in the page
start: the frame is ready
result: the page shows the last value of each
entry: "http://127.0.0.1:4321/host.html"
files: [packages/frame/src/frame.ts, packages/frame/src/sdk.ts, packages/frame/src/helpers/serialization.ts]
---

## User goal

What the application changes shows in the page.

## Steps

1. Change **Theme** and press **Set the theme attribute** → the page shows the new theme, and the old one beside it in the list of changes.
2. Change **Count** and press **Set the count property** → the page shows the new number.
3. Do both several times, quickly → the page ends with the last value of each.

## Expected result

The page shows the last value of each.

## Criteria

- **C1** An attribute, a value and a function arrive after the page is ready.
- **C2** What changes before the page is ready arrives too.
- **C3** A buffer in a property is copied: the host can send it again.
