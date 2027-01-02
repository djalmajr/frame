// Vue component wrapper for the <z-frame> custom element.
//
// Every attribute or property the parent gives that is not a declared
// prop, an HTML attribute or a listener is assigned to the element as a
// JavaScript property, so strings, numbers, booleans, objects and
// functions reach the page with their type. `api-url` and `apiUrl` are
// the same property: kebab-case keys are converted to camelCase.
import "@zomme/frame";
import { defineComponent, h, onMounted, onUnmounted, ref, watch } from "vue";

const camelCase = (key: string): string =>
  key.replace(/-([a-z])/g, (_match, letter: string) => letter.toUpperCase());

// Kept on the element by Vue, never sent to the page.
const isHtmlAttr = (key: string): boolean =>
  key === "class" ||
  key === "style" ||
  key === "id" ||
  key.startsWith("data-") ||
  key.startsWith("aria-");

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

    const refreshListeners = () => {
      const element = elementRef.value;
      if (!element) return;
      for (const [event, handler] of listeners) {
        element.removeEventListener(event, handler);
      }
      listeners.length = 0;
      for (const name of ["ready", "navigate", "error"] as const) {
        // emit() invokes the parent's onReady/onNavigate/onError props.
        const handler = ((event: Event) => {
          emit(name, event as CustomEvent);
        }) as EventListener;
        element.addEventListener(name, handler);
        listeners.push([name, handler]);
      }
      // Custom event handlers (on*) listen on the element itself.
      for (const [key, value] of Object.entries(attrs)) {
        if (
          key.startsWith("on") &&
          typeof value === "function" &&
          !["onReady", "onNavigate", "onError"].includes(key)
        ) {
          const eventName = key.slice(2).toLowerCase();
          element.addEventListener(eventName, value as EventListener);
          listeners.push([eventName, value as EventListener]);
        }
      }
    };

    onMounted(() => {
      syncPropsToElement();
      refreshListeners();
    });

    onUnmounted(() => {
      const element = elementRef.value;
      if (!element) return;
      for (const [event, handler] of listeners) {
        element.removeEventListener(event, handler);
      }
      listeners.length = 0;
    });

    watch(
      () => attrs,
      () => {
        syncPropsToElement();
        refreshListeners();
      },
      { deep: true },
    );

    expose({ elementRef });

    return () => {
      const htmlAttrs: Record<string, unknown> = {};
      for (const [key, value] of Object.entries(attrs)) {
        if (isHtmlAttr(key)) htmlAttrs[key] = value;
      }
      return h("z-frame", {
        ref: elementRef,
        src: props.src,
        sandbox: props.sandbox,
        ...htmlAttrs,
      });
    };
  },
});

export default Frame;
