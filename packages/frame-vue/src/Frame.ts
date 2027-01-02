// Vue component wrapper for the <z-frame> custom element.
//
// Every attribute or property the parent gives that is not a declared
// prop, an HTML attribute or a listener is assigned to the element as a
// JavaScript property, so strings, numbers, booleans, objects and
// functions reach the page with their type. `api-url` and `apiUrl` are
// the same property: kebab-case keys are converted to camelCase.
// `pathname` and `allow` are given to <z-frame> as attributes when they
// are strings, so the element reads them when it connects; other values
// go through the property path. Listeners (`on*`) are given to
// <z-frame> as they came, and Vue wires them to the element.
import "@zomme/frame";
import { defineComponent, h, onMounted, onUnmounted, onUpdated, ref } from "vue";

const camelCase = (key: string): string =>
  key.replace(/-([a-z])/g, (_match, letter: string) => letter.toUpperCase());

// Kept on the element by Vue, never assigned as properties.
const isHtmlAttr = (key: string): boolean =>
  key === "class" ||
  key === "style" ||
  key === "id" ||
  key.startsWith("data-") ||
  key.startsWith("aria-");

// Given to <z-frame> as attributes when strings.
const isAttributeProp = (key: string): boolean => key === "pathname" || key === "allow";

const Frame = defineComponent({
  name: "Frame",
  inheritAttrs: false,
  props: {
    src: { type: String, required: true },
    sandbox: { type: String, default: "allow-scripts allow-same-origin" },
    onError: { type: Function, default: undefined },
    onNavigate: { type: Function, default: undefined },
    onReady: { type: Function, default: undefined },
  },
  emits: ["error", "navigate", "ready"],
  setup(props, { attrs, emit, expose }) {
    const elementRef = ref<HTMLElement>();
    const applied = new Set<string>();
    const listeners: [string, EventListener][] = [];

    const syncPropsToElement = () => {
      const element = elementRef.value;
      if (!element) return;
      const current = new Set<string>();
      for (const [key, value] of Object.entries(attrs)) {
        if (key.startsWith("on") || isHtmlAttr(key)) continue;
        if (isAttributeProp(key) && typeof value === "string") continue;
        const name = camelCase(key);
        current.add(name);
        (element as unknown as Record<string, unknown>)[name] = value;
      }
      // A property taken out reaches the page as undefined.
      for (const name of applied) {
        if (!current.has(name)) {
          (element as unknown as Record<string, unknown>)[name] = undefined;
        }
      }
      applied.clear();
      for (const name of current) applied.add(name);
    };

    onMounted(() => {
      syncPropsToElement();
      const element = elementRef.value;
      if (!element) return;
      for (const name of ["ready", "navigate", "error"] as const) {
        // emit() invokes the parent's onReady/onNavigate/onError props.
        const handler = ((event: Event) => {
          emit(name, event as CustomEvent);
        }) as EventListener;
        element.addEventListener(name, handler);
        listeners.push([name, handler]);
      }
    });

    onUnmounted(() => {
      const element = elementRef.value;
      if (!element) return;
      for (const [event, handler] of listeners) {
        element.removeEventListener(event, handler);
      }
      listeners.length = 0;
    });

    // Every update, as the React component's dependency-less effect:
    // attrs is not reactive, so a deep watch on it would not see the
    // changes that matter. Nested changes that re-render the parent
    // land here too.
    onUpdated(() => {
      syncPropsToElement();
    });

    expose({ elementRef });

    return () => {
      // Only what Vue must put on the element itself: listeners, HTML
      // attributes and string pathname/allow. Everything else is a
      // property, set by syncPropsToElement, so `api-url` and `apiUrl`
      // stay one property and no kebab attribute lands on the element.
      const renderProps: Record<string, unknown> = {
        ref: elementRef,
        src: props.src,
        sandbox: props.sandbox,
      };
      for (const [key, value] of Object.entries(attrs)) {
        if (key.startsWith("on") || isHtmlAttr(key)) {
          renderProps[key] = value;
        } else if (isAttributeProp(key) && typeof value === "string") {
          renderProps[key] = value;
        }
      }
      return h("z-frame", renderProps);
    };
  },
});

export default Frame;
