import {
  NavigationCancel,
  NavigationCancellationCode,
  NavigationEnd,
  NavigationStart,
  type Router,
} from "@angular/router";
import { frameSDK } from "@zomme/frame/sdk";

/**
 * Setup automatic router synchronization between Angular Router and parent shell
 *
 * This function handles bidirectional routing:
 * - Follows `pathname` changes from the parent shell and navigates the
 *   Angular router, including a `pathname` that arrives before or while the
 *   SDK is initializing. `route-change` events are followed the same way.
 * - Emits 'navigate' events to parent when the Angular router navigates.
 *
 * Whether a navigation came from the parent is decided by the path: a
 * navigation that ended came from the host when its path, or the path it
 * was redirected from, is the last one the host sent and is still waited
 * for. Every other navigation that ended is told to the host, with the
 * `urlAfterRedirects` (query included). A navigation that failed tells
 * nothing and changes nothing. No count, no timer.
 *
 * A host that sends only the path says nothing about the query or the
 * hash of the page: when it sends back the path the page already has,
 * the query and the hash stay. A host that sends a query or a hash is
 * followed there.
 *
 * @param router - Angular Router instance
 * @returns Cleanup function that unsubscribes from the SDK and the router
 */
export function setupRouterSync(router: Router): () => void {
  // The last path the host sent, until the router ends that navigation.
  // An object, because the host can send the same path again meanwhile.
  // `chain` holds the paths the host's navigation passes through when a
  // guard redirects it; `redirecting` marks the cancel that starts one.
  let awaited: { path: string; chain: string[]; redirecting: boolean } | undefined;
  // The navigation that the page opens with. A guard that sends it elsewhere
  // makes another one, with its own id, and that one opens the page.
  let openingId = 1;
  let isOpeningRedirected = false;
  // What the host knows: urlAfterRedirects, with the query.
  let lastEmittedPath = router.navigated ? router.url : "";

  const pathOf = (url: string) => url.split(/[?#]/)[0];

  const follow = (rawPath: unknown, replace = false) => {
    if (typeof rawPath !== "string" || !rawPath) return;
    const target = rawPath.startsWith("/") ? rawPath : `/${rawPath}`;
    const hasQueryOrHash = /[?#]/.test(target);
    const url = target;
    const isThere = hasQueryOrHash ? router.url === url : pathOf(router.url) === pathOf(url);
    // While another path of the host is on its way, this one takes its place.
    if (isThere && !awaited) return;
    const mine = { path: pathOf(url), chain: [pathOf(url)], redirecting: false };
    awaited = mine;
    const settle = () => {
      if (awaited === mine) awaited = undefined;
    };
    router.navigateByUrl(url, { replaceUrl: replace }).then(settle, settle);
  };

  const routeChangeHandler = (data: unknown) => {
    if (!data || typeof data !== "object") return;
    const payload = data as { path?: unknown; replace?: boolean };
    if (typeof payload.path !== "string" || !payload.path) return;
    follow(payload.path, payload.replace === true);
  };

  frameSDK.on("route-change", routeChangeHandler);

  // Subscribing stores the handler before initialize() resolves, so a
  // pathname that arrives early is still followed. The initial read covers
  // a pathname already set when setupRouterSync runs.
  const stopWatch = frameSDK.watch((changes) => {
    if ("pathname" in changes) {
      follow(changes.pathname?.[0]);
    }
  });
  follow(frameSDK.props?.pathname);

  const subscription = router.events.subscribe((event) => {
    if (event instanceof NavigationCancel) {
      if (event.id === openingId && event.code === NavigationCancellationCode.Redirect) {
        isOpeningRedirected = true;
      }
      // A guard redirect cancels the host's navigation and starts
      // another one: remember that the next start belongs to the host.
      if (
        event.code === NavigationCancellationCode.Redirect &&
        awaited &&
        pathOf(event.url) === awaited.path
      ) {
        awaited.redirecting = true;
      }
      return;
    }
    if (event instanceof NavigationStart) {
      if (isOpeningRedirected) openingId = event.id;
      isOpeningRedirected = false;
      if (awaited?.redirecting && pathOf(event.url) !== awaited.path) {
        awaited.chain.push(pathOf(event.url));
      }
      if (awaited) awaited.redirecting = false;
      return;
    }
    if (!(event instanceof NavigationEnd)) return;
    if (event.id === openingId) {
      lastEmittedPath = event.urlAfterRedirects;
      return;
    }
    // The navigation the host asked for, including a redirect it led to.
    if (
      awaited &&
      (awaited.chain.includes(pathOf(event.url)) ||
        awaited.chain.includes(pathOf(event.urlAfterRedirects)))
    ) {
      lastEmittedPath = event.urlAfterRedirects;
      awaited = undefined;
      return;
    }
    if (event.urlAfterRedirects === lastEmittedPath) return;
    lastEmittedPath = event.urlAfterRedirects;
    frameSDK.emit("navigate", { path: event.urlAfterRedirects, replace: false, state: {} });
  });

  // Return cleanup function
  return () => {
    frameSDK.off("route-change", routeChangeHandler);
    stopWatch();
    subscription.unsubscribe();
  };
}
