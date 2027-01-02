// React host page: the <Frame> wrapper from @zomme/frame-react, a guest on
// another port, and the visible lists of what it received.
import { Frame } from "@zomme/frame-react";
import { createElement as h, useRef, useState } from "react";
import { createRoot } from "react-dom/client";

// Measurement fixture: lets the e2e read how many functions the host
// registry holds after a call arrives.
(window as unknown as Record<string, unknown>).__TEST_ENV__ = true;
(window as unknown as Record<string, unknown>).__reactHost = { frame: null as unknown };

function App() {
  const [theme, setTheme] = useState("light");
  const [status, setStatus] = useState("loading");
  const [mounted, setMounted] = useState(true);
  const [events, setEvents] = useState<unknown[]>([]);
  const [calls, setCalls] = useState<unknown[]>([]);
  const frameRef = useRef<HTMLElement | null>(null);

  const save = async (payload: unknown) => {
    setCalls((previous) => [...previous, { kind: "save", payload }]);
    return { ok: true, from: "host" };
  };

  const callGuest = async () => {
    try {
      const value = await (
        frameRef.current as unknown as Record<string, () => Promise<unknown>>
      ).echo("hello");
      setCalls((previous) => [...previous, { kind: "echo", result: value }]);
    } catch (error) {
      setCalls((previous) => [...previous, { kind: "echo", error: (error as Error).message }]);
    }
  };

  return h(
    "div",
    null,
    h("h1", null, "Frame React e2e host"),
    h("p", null, `Status: `, h("span", { "data-testid": "react-status" }, status)),
    h(
      "button",
      { type: "button", "data-testid": "change-theme", onClick: () => setTheme("dark") },
      "Change the theme to dark",
    ),
    h(
      "button",
      { type: "button", "data-testid": "call-guest", onClick: () => void callGuest() },
      "Call the guest echo function",
    ),
    h(
      "button",
      { type: "button", "data-testid": "unmount", onClick: () => setMounted(false) },
      "Unmount the frame",
    ),
    h(
      "button",
      { type: "button", "data-testid": "remount", onClick: () => setMounted(true) },
      "Mount the frame again",
    ),
    mounted &&
      h(Frame, {
        ref: frameRef,
        src: "http://127.0.0.1:4322",
        pathname: "/react-guest.html",
        theme,
        count: 2,
        save,
        onReady: () => {
          setStatus("ready");
          (window as unknown as Record<string, unknown>).__reactHost = {
            frame: frameRef.current,
          };
        },
        onError: () => setStatus("error"),
        onHello: (event: CustomEvent) =>
          setEvents((previous) => [...previous, (event as CustomEvent).detail]),
      }),
    h("h2", null, "Events from the guest"),
    h("pre", { "data-testid": "react-events" }, JSON.stringify(events, null, 2)),
    h("h2", "Calls this page answered or made"),
    h("pre", { "data-testid": "react-calls" }, JSON.stringify(calls, null, 2)),
  );
}

createRoot(document.getElementById("root") as HTMLElement).render(h(App));
