import { frameSDK } from "@zomme/frame/sdk";
import type { Router } from "vue-router";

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
 * Whether a navigation came from the parent is decided by the path, as in
 * `useRouteSync` of `@zomme/frame-react`: the path the parent last sent is
 * remembered, and the navigation that completes it is not emitted back.
 * A navigation of the person is always told, even right after one of the
 * host.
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
  let isInitialNavigation = true;
  // Parent navigations still to complete. While this is positive, the
  // next completed navigation is the parent's own.
  let parentNavigations = 0;
  let lastEmittedPath = router.currentRoute.value.path;

  const normalize = (pathname: string): string =>
    pathname.startsWith("/") ? pathname : `/${pathname}`;

  const followParentPath = (pathname: unknown) => {
    if (typeof pathname !== "string" || !pathname) return;
    const path = normalize(pathname);
    // Already on this path: nothing to do, and nothing to emit.
    if (router.currentRoute.value.path === path) return;
    parentNavigations += 1;
    void router.replace(path).then(
      () => {
        // afterEach consumes the count first; this only clears a stale one.
        if (parentNavigations > 0) parentNavigations -= 1;
      },
      () => {
        // Refused by a guard: the navigation never happened.
        if (parentNavigations > 0) parentNavigations -= 1;
      },
    );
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

  const unregisterRouterHook = router.afterEach((to) => {
    if (isInitialNavigation) {
      isInitialNavigation = false;
      lastEmittedPath = to.path;
      return;
    }
    // The navigation the parent asked for, including a redirect it led to.
    if (parentNavigations > 0) {
      parentNavigations -= 1;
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
