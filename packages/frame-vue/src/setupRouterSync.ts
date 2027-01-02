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
  // The last path the host sent and the router has not settled on yet.
  let awaitedPath: string | undefined;
  let lastEmittedPath = router.currentRoute.value.path;

  const normalize = (pathname: string): string =>
    pathname.startsWith("/") ? pathname : `/${pathname}`;

  const followParentPath = (pathname: unknown) => {
    if (typeof pathname !== "string" || !pathname) return;
    const path = normalize(pathname);
    // Already on this path: nothing to do, and nothing to emit.
    if (router.currentRoute.value.path === path) return;
    awaitedPath = path;
    void router.replace(path);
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
    // A failed navigation tells nothing and changes nothing: the page did
    // not move. Only a failure of the awaited host navigation settles it.
    if (failure) {
      if (to.path === awaitedPath) awaitedPath = undefined;
      return;
    }
    // The first navigation: the one that starts from START_LOCATION.
    if (from === START_LOCATION) {
      lastEmittedPath = to.path;
      return;
    }
    // The navigation the host asked for, including a redirect it led to.
    if (
      awaitedPath !== undefined &&
      (to.path === awaitedPath || to.redirectedFrom?.path === awaitedPath)
    ) {
      awaitedPath = undefined;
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
