---
id: follow-the-route
name: The address of the page and the one of the application
goal: both are always in the same place
start: the frame is ready, and the page has a router
result: the application knows each navigation of the person, once, and the page follows the application
entry: "http://127.0.0.1:4321/vue-routes-host.html"
files: [packages/frame-react/src/useRouteSync.ts, packages/frame-vue/src/setupRouterSync.ts, packages/frame-angular/src/setup-router-sync.ts]
---

## User goal

Both are always in the same place.

## Steps

1. In the page, press **Navigate to /about** → the host lists one navigation, to `/about`.
2. In the page, press **Go back**, then **Go forward** → the host lists one navigation for each.
3. In the host, change the path to `/settings` → the page goes there, and the host lists nothing new.

## Expected result

The application knows each navigation of the person, once, and the page follows the application.

## Criteria

- **C1** A navigation of the person is told once.
- **C2** The page follows the host, and tells nothing back.
- **C3** Back and forward of the browser are navigations of the person.
- **C4** Of several paths of the host in a row, the last one counts.
- **C5** A path that the page refuses does not stop the next navigation.
