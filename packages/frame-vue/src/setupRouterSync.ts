import { frameSDK } from "@zomme/frame/sdk";
import { type Router, START_LOCATION } from "vue-router";

/**
 * Options for router synchronization
 */
export interface RouterSyncOptions {
  /**
   * Accepted for compatibility. Unused: whether a navigation came from
   * the parent is decided by the path, not by a time window.
   */
  timeout?: number;
}

/**
 * Setup automatic router synchronization between Vue Router and parent shell
 *
 * This function handles bidirectional routing:
 * - Follows `pathname` changes from the parent shell and navigates the
 *   Vue router, including a `pathname` that arrives before or while the
 *   SDK is initializing.
 * - Emits 'navigate' events to parent when Vue router navigates.
 *
 * Whether a navigation came from the parent is decided by the path: a
 * navigation that ended came from the host when its path, or the path it
 * was redirected from, is the last one the host sent and is still waited
 * for. Every other navigation that ended is told to the host. A
 * navigation that failed tells nothing and changes nothing. No count, no
 * timer.
 *
 * What is told is the path, without the query and the hash, so a change of
 * only those is not told. A host that sends the path back keeps the query of
 * the page; a host that sends a query or a hash is followed there.
 *
 * @param router - Vue Router instance
 * @returns Cleanup function that unsubscribes from the SDK and the router
 *
 * @example
 * ```typescript
 * import { createRouter } from 'vue-router';
 * import { setupRouterSync } from '@zomme/frame-vue';
 *
 * const router = createRouter({
 *   history: createWebHistory(),
 *   routes: [...]
 * });
 *
 * const cleanup = setupRouterSync(router);
 *
 * const app = createApp(App);
 * app.use(router);
 * app.mount('#app');
 * ```
 */
export function setupRouterSync(router: Router, _options: RouterSyncOptions = {}): () => void {
  // The last path the host sent, until the router ends that navigation. An
  // object, because the host can send the same path again meanwhile.
  let awaited: { path: string } | undefined;
  let lastEmittedPath = router.currentRoute.value.path;

  const followParentPath = (pathname: unknown) => {
    if (typeof pathname !== "string" || !pathname) return;
    // The router keeps the query and the hash apart from the path.
    const target = router.resolve(pathname.startsWith("/") ? pathname : `/${pathname}`);
    const current = router.currentRoute.value;
    // A host that sends only the path says nothing about the query of the
    // page: it stays.
    const isThere =
      target.fullPath === target.path
        ? current.path === target.path
        : current.fullPath === target.fullPath;
    // While another path of the host is on its way, this one takes its place.
    if (isThere && !awaited) return;
    const mine = { path: target.path };
    awaited = mine;
    const settle = () => {
      if (awaited === mine) awaited = undefined;
    };
    // Ended, refused, cancelled or failed: it is not waited for any more.
    router.replace(target.fullPath).then(settle, settle);
  };

  // Subscribing stores the handler before initialize() resolves, so a
  // pathname that arrives early is still followed. The initial read covers
  // a pathname already set when setupRouterSync runs.
  const stopWatch = frameSDK.watch((changes) => {
    if ("pathname" in changes) {
      followParentPath(changes.pathname?.[0]);
    }
  });
  followParentPath(frameSDK.props?.pathname);

  const unregisterRouterHook = router.afterEach((to, from, failure) => {
    // A failed navigation tells nothing: the page did not move.
    if (failure) return;
    // The first navigation: the one that starts from START_LOCATION.
    if (from === START_LOCATION) {
      lastEmittedPath = to.path;
      return;
    }
    // The navigation the host asked for, including a redirect it led to.
    if (awaited && (to.path === awaited.path || to.redirectedFrom?.path === awaited.path)) {
      lastEmittedPath = to.path;
      return;
    }
    if (to.path === lastEmittedPath) return;
    lastEmittedPath = to.path;
    frameSDK.emit("navigate", { path: to.path, replace: false, state: to.meta });
  });

  return () => {
    stopWatch();
    unregisterRouterHook();
  };
}
