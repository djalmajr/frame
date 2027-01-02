// React routes guest: a small store of the path, synced with useRouteSync
// from @zomme/frame-react (its dist). The store refuses /refused and
// redirects /blocked to /about, as a router guard would.
import { useFrameSDK, useRouteSync } from "@zomme/frame-react";
import { createElement as h, useEffect, useState } from "react";
import { createRoot } from "react-dom/client";

function Guest() {
  const { isReady, sdkAvailable } = useFrameSDK<Record<string, unknown>>();
  const [path, setPath] = useState(() => window.location.pathname);

  const navigate = (next: string) => {
    if (next === "/refused") return;
    const target = next === "/blocked" ? "/about" : next;
    window.history.pushState(null, "", target);
    setPath(target);
  };

  useEffect(() => {
    const onPopState = () => setPath(window.location.pathname);
    window.addEventListener("popstate", onPopState);
    return () => window.removeEventListener("popstate", onPopState);
  }, []);

  useRouteSync(() => path, navigate);

  return h(
    "div",
    null,
    h("h1", null, "Frame React routes e2e guest"),
    h(
      "p",
      null,
      `Status: `,
      h(
        "span",
        { "data-testid": "guest-status" },
        isReady && sdkAvailable ? "ready" : "initializing",
      ),
    ),
    h("p", null, `Path: `, h("span", { "data-testid": "guest-path" }, path)),
    h("button", { type: "button", onClick: () => navigate("/about") }, "Navigate to /about"),
    h("button", { type: "button", onClick: () => navigate("/settings") }, "Navigate to /settings"),
    h("button", { type: "button", onClick: () => window.history.back() }, "Go back"),
    h("button", { type: "button", onClick: () => window.history.forward() }, "Go forward"),
  );
}

createRoot(document.getElementById("root") as HTMLElement).render(h(Guest));
