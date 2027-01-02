// React routes host: the <Frame> wrapper from @zomme/frame-react, with the
// pathname under the host's control and every navigate event shown in order.
import { Frame } from "@zomme/frame-react";
import { createElement as h, useRef, useState } from "react";
import { createRoot } from "react-dom/client";

function App() {
  const [pathname, setPathname] = useState("/react-routes-guest.html");
  const [status, setStatus] = useState("loading");
  const [mounted, setMounted] = useState(true);
  const [navigations, setNavigations] = useState<unknown[]>([]);
  const frameRef = useRef<HTMLElement | null>(null);

  (window as unknown as Record<string, unknown>).__reactRoutesHost = {
    setPathname: (path: string) => {
      const el = frameRef.current;
      if (el) el.setAttribute("pathname", path);
    },
    get pathname() {
      return frameRef.current?.getAttribute("pathname");
    },
    get navigations() {
      return document.querySelector('[data-testid="react-routes-navigations"]')?.textContent;
    },
  };

  return h(
    "div",
    null,
    h("h1", null, "Frame React routes e2e host"),
    h("p", null, `Status: `, h("span", { "data-testid": "react-routes-status" }, status)),
    h("p", null, `Pathname: `, h("span", { "data-testid": "react-routes-pathname" }, pathname)),
    h("button", { type: "button", onClick: () => setPathname("/about") }, "Go to /about"),
    h("button", { type: "button", onClick: () => setPathname("/settings") }, "Go to /settings"),
    h("button", { type: "button", onClick: () => setPathname("/blocked") }, "Go to /blocked"),
    h("button", { type: "button", onClick: () => setPathname("/refused") }, "Go to /refused"),
    h("button", { type: "button", onClick: () => setMounted(false) }, "Unmount the frame"),
    h("button", { type: "button", onClick: () => setMounted(true) }, "Mount the frame again"),
    mounted &&
      h(Frame, {
        ref: frameRef,
        src: "http://127.0.0.1:4322",
        pathname,
        onReady: () => setStatus("ready"),
        onError: () => setStatus("error"),
        onNavigate: (event: CustomEvent) => {
          const detail = event.detail as { path?: string };
          setNavigations((previous) => [...previous, detail]);
          // The host sends the path back, as a real shell would.
          if (detail.path) setPathname(detail.path);
        },
      }),
    h("h2", null, "Navigate events from the guest"),
    h("pre", { "data-testid": "react-routes-navigations" }, JSON.stringify(navigations, null, 2)),
  );
}

createRoot(document.getElementById("root") as HTMLElement).render(h(App));
