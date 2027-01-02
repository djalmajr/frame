import { MessageEvent } from "./constants";
import { FunctionManager } from "./helpers/function-manager";
import { createLogger } from "./helpers/logger";
import { validateMessage } from "./helpers/message-validators";
import { assertTestEnv } from "./helpers/test-guards";
import { uuid } from "./helpers/uuid";
import type {
  EventMessage,
  FrameProps,
  FunctionCallMessage,
  FunctionReleaseMessage,
  FunctionResponseMessage,
  InitMessage,
  PropChanges,
  PropsUpdateMessage,
  WatchHandler,
} from "./types";

const logger = createLogger("frameSDK");

/**
 * Event handler callback for SDK events
 * @param data - Event data from parent or attribute changes
 * @returns void or Promise<void> for async handlers
 */
type EventHandler = (data: unknown) => void | Promise<void>;

const PAGE_KEY = Symbol.for("@zomme/frame/page");
const pageIds = () => window as unknown as Record<symbol, string | undefined>;

/**
 * The id of this page, so that the host tells a page that reloaded from one
 * more hello of the page it has. Two copies of the SDK in a page share it.
 */
function pageId(): string {
  const ids = pageIds();
  ids[PAGE_KEY] ??= uuid();
  return ids[PAGE_KEY];
}

/**
 * SDK for frame applications to communicate with the parent
 *
 * Provides APIs for events, function registration, and configuration access.
 * Must be initialized before use.
 *
 * @example
 * ```typescript
 * import { frameSDK } from '@zomme/frame/sdk';
 *
 * // Initialize SDK
 * await frameSDK.initialize();
 *
 * // Access props directly (functions are async via RPC)
 * console.log(frameSDK.props.theme);
 * await frameSDK.props.onSuccess({ status: 'ok' });
 *
 * // Emit events to parent
 * frameSDK.emit('navigate', { path: '/settings' });
 * frameSDK.emit('task-created', { id: 123 });
 *
 * // Listen to events from parent
 * frameSDK.on('route-change', ({ path }) => {
 *   router.navigate(path);
 * });
 *
 * // Register functions that parent can call
 * frameSDK.register('refreshData', async () => {
 *   await loadData();
 * });
 * ```
 */
export class FrameSDK {
  // Static counter for instance tracking
  private static _instanceCounter = 0;

  /**
   * Configuration and properties from parent frame
   *
   * Automatically synchronized when parent changes attributes/properties.
   * May contain functions passed from parent.
   *
   * @example
   * ```typescript
   * console.log(frameSDK.props.apiUrl);    // 'https://api.example.com'
   * frameSDK.props.onSuccess({ ok: true }); // Call function from parent
   * ```
   */
  public props!: FrameProps;
  private _eventListeners = new Map<string, Set<EventHandler>>();
  #port!: MessagePort;
  #parentOrigin?: string;

  // Function call support
  #functionManager!: FunctionManager;

  // Handler references for cleanup
  #portMessageHandler?: (event: MessageEvent) => void;
  #pagehideHandler?: (event: PageTransitionEvent) => void;
  // What was emitted or registered before initialize() completes, in order:
  // sent once the host has the port (right after READY).
  #waiting: Array<() => void> = [];

  // Flag to prevent processing multiple INIT messages
  #initialized = false;

  // Memoized in-flight initialize() promise. Concurrent callers (e.g. an early
  // top-level initialize() in the guest's entrypoint + the framework hook's own
  // initialize()) must share ONE message listener + timeout. Otherwise a second
  // initialize() would attach a second listener, and when the single INIT
  // arrives the duplicate-INIT guard (#initialized) makes the second handler
  // bail WITHOUT resolving — leaving that caller's promise forever pending.
  #initPromise?: Promise<void>;
  /** Ends an initialize() that waits for INIT. */
  #cancelInit?: (error: Error) => void;

  /**
   * Check if the SDK has been initialized
   */
  get isInitialized(): boolean {
    return this.#initialized;
  }

  /**
   * Get parent origin
   * @internal - For testing purposes only
   */
  get __parentOrigin(): string | undefined {
    assertTestEnv();
    return this.#parentOrigin;
  }

  /**
   * Get function manager
   * @internal - For testing purposes only
   */
  get __functionManager(): FunctionManager {
    assertTestEnv();
    return this.#functionManager;
  }

  // Instance ID for debugging
  #instanceId: number;

  // Buffer for events received before handlers are registered
  private _eventBuffer = new Map<string, Array<unknown>>();

  // Watch API support
  private _watchHandlers = new Map<
    symbol,
    { props?: string[]; handler: WatchHandler<FrameProps> }
  >();
  private _propOldValues = new Map<string, unknown>();

  constructor() {
    this.#instanceId = ++FrameSDK._instanceCounter;
  }

  /**
   * Initialize the SDK and wait for configuration from parent
   *
   * Must be called before using any other SDK methods.
   * Waits for __INIT__ message from parent containing configuration.
   * Rejects if INIT message is not received within timeout period.
   *
   * @param expectedOrigin - Optional expected parent origin for security validation
   * @param timeout - Optional timeout in milliseconds (default: 10000ms)
   * @returns Promise that resolves when SDK is ready
   *
   * @example
   * ```typescript
   * // Without origin validation (less secure, use only in trusted environments)
   * await frameSDK.initialize();
   *
   * // With origin validation (recommended for production)
   * await frameSDK.initialize('https://app.example.com');
   *
   * // With custom timeout
   * await frameSDK.initialize('https://app.example.com', 5000);
   * ```
   */
  initialize(expectedOrigin?: string, timeout = 10000): Promise<void> {
    // Prevent reinitialization
    if (this.#initialized) {
      return Promise.resolve();
    }

    // Share one in-flight initialization across concurrent callers so they
    // reuse a single message listener + timeout (see #initPromise).
    if (this.#initPromise) {
      return this.#initPromise;
    }

    this.#initPromise = new Promise((resolve, reject) => {
      let timeoutId: ReturnType<typeof setTimeout> | undefined;
      let messageHandler: ((event: MessageEvent) => void) | undefined;
      let helloTimer: ReturnType<typeof setInterval> | undefined;
      const page = pageId();

      const stopHello = () => {
        if (helloTimer !== undefined) {
          clearInterval(helloTimer);
          helloTimer = undefined;
        }
      };

      const fail = (error: Error) => {
        stopHello();
        if (timeoutId !== undefined) {
          clearTimeout(timeoutId);
          timeoutId = undefined;
        }
        if (messageHandler) {
          window.removeEventListener("message", messageHandler);
        }
        // A refused attempt leaves no state behind: a later initialize()
        // starts from a fresh listener.
        this.#initialized = false;
        this.#cancelInit = undefined;
        reject(error);
      };
      this.#cancelInit = fail;

      // Setup timeout to prevent indefinite wait
      timeoutId = setTimeout(() => {
        fail(
          new Error(
            `[frameSDK] Initialization timeout: INIT message not received within ${timeout}ms`,
          ),
        );
      }, timeout);

      messageHandler = (event) => {
        if (!event.data || typeof event.data !== "object") return;
        if ((event.data as { type?: string }).type !== MessageEvent.INIT) return;
        stopHello();
        // Clear timeout on successful INIT
        if (timeoutId !== undefined) {
          clearTimeout(timeoutId);
          timeoutId = undefined;
        }

        // Prevent race condition: only process first INIT message
        if (this.#initialized) {
          logger.warn("Ignoring duplicate INIT message");
          return;
        }

        // Validate origin and port before marking initialized, so a
        // refused INIT can be retried with a fresh attempt.
        if (expectedOrigin && event.origin !== expectedOrigin) {
          console.error(
            `[frameSDK] Origin validation failed. Expected: ${expectedOrigin}, Got: ${event.origin}`,
          );
          fail(new Error(`Origin mismatch: expected ${expectedOrigin}, got ${event.origin}`));
          return;
        }
        if (!event.ports || event.ports.length === 0) {
          logger.error("No MessagePort received in INIT message");
          fail(new Error("No MessagePort received in INIT message"));
          return;
        }

        // Mark as initialized immediately to prevent race condition
        this.#initialized = true;
        this.#cancelInit = undefined;

        // INIT accepted: this listener's job is done. Removal happens here,
        // not via { once: true } — `once` would drop the listener on the
        // FIRST message of any kind (devtools, extensions, app traffic),
        // killing the handshake before INIT ever arrives.
        if (messageHandler) {
          window.removeEventListener("message", messageHandler);
        }

        const message = event.data as InitMessage;
        this.#parentOrigin = event.origin;

        this.#port = event.ports[0];

        // Initialize function manager
        this.#functionManager = new FunctionManager((msg, transferables = []) =>
          this._sendToParent(msg, transferables),
        );

        // Deserialize props (may contain functions from parent)
        this.props = this.#functionManager.deserialize(message.payload) as FrameProps;

        // Setup message handler on the port (store reference for cleanup)
        this.#portMessageHandler = this._handleMessage.bind(this);
        this.#port.onmessage = this.#portMessageHandler;

        // Clean up only when the page really goes away. beforeunload
        // also fires for navigations that do not happen (mailto:),
        // which would end a conversation that should continue.
        // A page kept to be shown again (`persisted`) goes on as it was.
        this.#pagehideHandler = (event) => {
          if (!event.persisted) this.cleanup();
        };
        window.addEventListener("pagehide", this.#pagehideHandler);

        // The host sees the load event of each page that comes: it needs to
        // know whether the one of this page is still to come.
        const loaded = document.readyState === "complete";
        this._sendToParent({ loaded, page, type: MessageEvent.READY });

        // What was asked before initialize() now has a port.
        for (const send of this.#waiting.splice(0)) send();

        resolve();
      };

      window.addEventListener("message", messageHandler);

      // Anuncia prontidão ao host: ele (re)envia INIT em resposta. Torna o
      // handshake robusto a children que registram este listener tarde
      // (SSR/code-split) e perderiam o INIT disparado no 'load' do iframe.
      // O anúncio se repete até o INIT chegar: um hello isolado se perde se
      // o host ainda não montou o próprio listener — o ping periódico fecha
      // a corrida nos dois sentidos, seja qual lado subir por último.
      if (window.parent && window.parent !== window) {
        const sayHello = () => {
          window.parent.postMessage({ page, type: MessageEvent.CHILD_HELLO }, "*");
        };
        sayHello();
        helloTimer = setInterval(sayHello, 700);
      }
    });

    // A failed attempt must not poison future ones: drop the memo on
    // rejection so a caller can retry with a fresh listener + CHILD_HELLO
    // (every failure path above already removed the old listener).
    const attempt: Promise<void> = this.#initPromise.catch((error) => {
      // A cleanup() may have been followed by another attempt already.
      if (this.#initPromise === attempt) this.#initPromise = undefined;
      throw error;
    });
    this.#initPromise = attempt;

    return attempt;
  }

  /**
   * Handle incoming messages from parent via MessagePort
   *
   * Validates message structure and type, then routes to appropriate handler.
   * Implements security checks to prevent malicious messages.
   *
   * @param event - MessageEvent from parent
   */
  private _handleMessage(event: MessageEvent) {
    // Use shared validation utility to reduce code duplication
    const message = validateMessage(event.data, "[frameSDK]");
    if (!message) {
      return; // Validation failed, error already logged
    }

    const { type } = message;

    switch (type) {
      case MessageEvent.PROPS_UPDATE: {
        const updateMsg = message as PropsUpdateMessage;
        if (!updateMsg.payload || typeof updateMsg.payload !== "object") {
          logger.warn("Invalid PROPS_UPDATE message:", message);
          return;
        }

        // Deserialize updates (may contain functions)
        const updates = this.#functionManager.deserialize(updateMsg.payload);

        // Ensure updates is an object
        if (typeof updates !== "object" || updates === null) {
          logger.warn("PROPS_UPDATE payload is not an object:", updates);
          return;
        }

        // Track changes for watch handlers
        const changes: PropChanges<FrameProps> = {};

        // Update each property and track old/new values
        for (const [key, newValue] of Object.entries(updates as Record<string, unknown>)) {
          // Validate property name to prevent prototype pollution
          if (key === "__proto__" || key === "constructor" || key === "prototype") {
            logger.warn(`Forbidden property name: ${key}`);
            continue;
          }

          // Get old value
          const oldValue = this._propOldValues.get(key) ?? Reflect.get(this.props, key);

          // Update prop safely using Reflect
          Reflect.set(this.props, key, newValue);

          // Store new value as old value for next change
          this._propOldValues.set(key, newValue);

          // Track change for watch handlers
          changes[key] = [newValue, oldValue];
        }

        // Trigger watch handlers if there are changes
        if (Object.keys(changes).length > 0 && this._watchHandlers.size > 0) {
          this._watchHandlers.forEach(({ props, handler }) => {
            // If watching all props, or if any changed prop is in the watch list
            const changedKeys = Object.keys(changes);
            if (!props || changedKeys.some((key) => props.includes(key))) {
              try {
                handler(changes as any);
              } catch (error) {
                logger.error(`Error in watch handler:`, error);
              }
            }
          });
        }

        break;
      }

      case MessageEvent.EVENT: {
        const eventMsg = message as EventMessage;
        if (!eventMsg.name || typeof eventMsg.name !== "string") {
          logger.warn("Invalid EVENT message:", message);
          return;
        }
        this._emitLocalEvent(eventMsg.name, this.#functionManager.deserialize(eventMsg.data));
        break;
      }

      case MessageEvent.FUNCTION_CALL: {
        const callMsg = message as FunctionCallMessage;
        if (!callMsg.callId || !callMsg.fnId) {
          logger.warn("Invalid FUNCTION_CALL message:", message);
          return;
        }
        this.#functionManager.handleFunctionCall(callMsg.callId, callMsg.fnId, callMsg.params);
        break;
      }

      case MessageEvent.FUNCTION_RESPONSE: {
        const respMsg = message as FunctionResponseMessage;
        const { callId, success, result, error } = respMsg;
        if (!callId || typeof success !== "boolean") {
          logger.warn("Invalid FUNCTION_RESPONSE message:", message);
          return;
        }
        this.#functionManager.handleFunctionResponse(callId, success, result, error);
        break;
      }

      case MessageEvent.FUNCTION_RELEASE: {
        const releaseMsg = message as FunctionReleaseMessage;
        if (!releaseMsg.fnId) {
          logger.warn("Invalid FUNCTION_RELEASE message:", message);
          return;
        }
        this.#functionManager.releaseFunction(releaseMsg.fnId);
        break;
      }

      case MessageEvent.FUNCTION_RELEASE_BATCH: {
        const batchMsg = message as { fnIds: string[] };
        if (!Array.isArray(batchMsg.fnIds)) {
          logger.warn("Invalid FUNCTION_RELEASE_BATCH message:", message);
          return;
        }
        // Release all functions in the batch
        for (const fnId of batchMsg.fnIds) {
          this.#functionManager.releaseFunction(fnId);
        }
        break;
      }

      default:
        logger.warn("Unknown message type:", type);
    }
  }

  /**
   * Emit custom event to parent
   *
   * Parent can listen to events on the <z-frame> element.
   *
   * @param eventName - Event name
   * @param data - Optional event data
   *
   * @example
   * ```typescript
   * frameSDK.emit('state-change', { theme: 'dark' });
   * frameSDK.emit('user-action', { type: 'click', id: 123 });
   * ```
   */
  emit(eventName: string, data?: unknown) {
    if (!eventName || !/^[a-zA-Z0-9_:.-]+$/.test(eventName)) {
      logger.error("Invalid event name:", eventName);
      return;
    }

    // Before initialize() there is no port yet: it goes after READY.
    if (!this.#initialized) {
      this.#waiting.push(() => this.emit(eventName, data));
      return;
    }

    const { serialized, transferables } = this.#functionManager.serialize(data);

    this._sendToParent(
      {
        payload: { data: serialized, name: eventName },
        type: MessageEvent.CUSTOM_EVENT,
      },
      transferables,
    );
  }

  /**
   * Register a single function that can be called by parent
   *
   * @param name - Function name for identification
   * @param fn - Function to expose to parent
   * @returns Cleanup function to unregister
   *
   * @example
   * ```typescript
   * const unregister = frameSDK.register('refresh', () => loadData());
   *
   * // Later, cleanup
   * unregister();
   * ```
   */
  register(name: string, fn: CallableFunction): () => void;

  /**
   * Register multiple functions that can be called by parent
   *
   * @param functions - Object with functions to expose to parent
   * @returns Cleanup function to unregister
   *
   * @example
   * ```typescript
   * const unregister = frameSDK.register({
   *   refresh: () => loadData(),
   *   export: async (format) => generateExport(format)
   * });
   *
   * // Later, cleanup
   * unregister();
   * ```
   */
  register(functions: Record<string, CallableFunction>): () => void;

  // Implementation
  register(
    nameOrFunctions: string | Record<string, CallableFunction>,
    fn?: CallableFunction,
  ): () => void {
    let functionsToRegister: Record<string, CallableFunction>;

    // Handle overload: single function with name
    if (typeof nameOrFunctions === "string") {
      if (!fn || typeof fn !== "function") {
        throw new TypeError("Second parameter must be a function when first parameter is a string");
      }
      functionsToRegister = { [nameOrFunctions]: fn };
    }
    // Handle overload: multiple functions as object
    else if (typeof nameOrFunctions === "object" && nameOrFunctions !== null) {
      functionsToRegister = nameOrFunctions;

      // Validate that all values are functions
      for (const [key, value] of Object.entries(functionsToRegister)) {
        if (typeof value !== "function") {
          logger.error(`frameSDK.register(): "${key}" is not a function`);
          throw new TypeError(`All values must be functions, but "${key}" is ${typeof value}`);
        }
      }
    } else {
      throw new TypeError("First parameter must be a string (name) or object (functions)");
    }

    // Before initialize() there is no port yet: it goes after READY, unless
    // it is taken back before.
    if (!this.#initialized) {
      let unregister: (() => void) | undefined;
      const send = () => {
        unregister = this.register(functionsToRegister);
      };
      this.#waiting.push(send);
      return () => {
        this.#waiting = this.#waiting.filter((item) => item !== send);
        unregister?.();
      };
    }

    // Emit 'register' event with functions
    this.emit("register", functionsToRegister);

    // Return cleanup function
    return () => {
      // Emit 'unregister' event with function names for cleanup
      const functionNames = Object.keys(functionsToRegister);
      this.emit("unregister", { functions: functionNames });
    };
  }

  /**
   * Listen to events from parent
   *
   * Returns a dispose function to remove the listener.
   *
   * @param eventName - Event name
   * @param handler - Event handler function
   * @returns Function to remove the listener
   *
   * @example
   * ```typescript
   * // Listen to 'route-change' event
   * const dispose = frameSDK.on('route-change', ({ path }) => {
   *   router.navigate(path);
   * });
   *
   * // Listen to 'data-refresh' event
   * frameSDK.on('data-refresh', () => loadData());
   *
   * // Later: remove listener
   * dispose();
   * ```
   */
  on(eventName: string, handler: EventHandler): () => void {
    if (!this._eventListeners.has(eventName)) {
      this._eventListeners.set(eventName, new Set());
    }
    this._eventListeners.get(eventName)?.add(handler);

    // Replay buffered events for this event name
    const bufferedEvents = this._eventBuffer.get(eventName);
    if (bufferedEvents && bufferedEvents.length > 0) {
      bufferedEvents.forEach((data) => {
        try {
          handler(data);
        } catch (error) {
          logger.error(`Error replaying buffered event for '${eventName}':`, error);
        }
      });
      // Clear the buffer after replay
      this._eventBuffer.delete(eventName);
    }

    // Return dispose function
    return () => {
      this.off(eventName, handler);
    };
  }

  /**
   * Remove event listener
   *
   * @param eventName - Event name
   * @param handler - Handler to remove
   *
   * @example
   * ```typescript
   * const handler = (data) => console.log(data);
   * frameSDK.on('user-updated', handler);
   * frameSDK.off('user-updated', handler);
   * ```
   */
  off(eventName: string, handler: EventHandler) {
    this._eventListeners.get(eventName)?.delete(handler);
  }

  /**
   * Watch for property changes with modern API
   *
   * Modern, type-safe API for watching property changes.
   * Returns an unwatch function to stop receiving updates.
   *
   * @param handler - Callback receiving all property changes
   * @returns Function to unwatch
   *
   * @example
   * ```typescript
   * // Watch all properties
   * const unwatch = frameSDK.watch((changes) => {
   *   Object.entries(changes).forEach(([prop, [newVal, oldVal]]) => {
   *     console.log(`${prop} changed from ${oldVal} to ${newVal}`);
   *   });
   * });
   *
   * // Later: stop watching
   * unwatch();
   * ```
   */
  watch(handler: WatchHandler<FrameProps>): () => void;

  /**
   * Watch for specific property changes with modern API
   *
   * Modern, type-safe API for watching property changes.
   * Returns an unwatch function to stop receiving updates.
   *
   * @param props - Array of property names to watch
   * @param handler - Callback receiving specified property changes
   * @returns Function to unwatch
   *
   * @example
   * ```typescript
   * // Watch specific properties
   * const unwatch = frameSDK.watch(['theme', 'apiUrl'], (changes) => {
   *   if ('theme' in changes) {
   *     const [newTheme, oldTheme] = changes.theme;
   *     applyTheme(newTheme);
   *   }
   *   if ('apiUrl' in changes) {
   *     const [newUrl, oldUrl] = changes.apiUrl;
   *     updateClient(newUrl);
   *   }
   * });
   *
   * // Later: stop watching
   * unwatch();
   * ```
   */
  watch<K extends keyof FrameProps>(props: K[], handler: WatchHandler<FrameProps, K>): () => void;

  // Implementation
  watch<K extends keyof FrameProps>(
    propsOrHandler: K[] | WatchHandler<FrameProps>,
    handler?: WatchHandler<FrameProps, K>,
  ): () => void {
    // Determine if watching all props or specific props
    const isWatchingAll = typeof propsOrHandler === "function";
    const watchProps = isWatchingAll ? undefined : (propsOrHandler as string[]);
    const watchHandler = isWatchingAll ? (propsOrHandler as WatchHandler<FrameProps>) : handler!;

    // Create unique symbol for this watcher
    const watchId = Symbol("watch");

    // Store watcher
    this._watchHandlers.set(watchId, {
      handler: watchHandler,
      props: watchProps,
    });

    // Return unwatch function
    return () => {
      this._watchHandlers.delete(watchId);
    };
  }

  /**
   * Clean up all resources
   *
   * Call this when unmounting/destroying the frame to prevent memory leaks.
   * Clears all event listeners, closes MessagePort, and cleans up function manager.
   * Ensures cleanup continues even if individual steps fail (fail-safe pattern).
   *
   * @example
   * ```typescript
   * // In framework cleanup (useEffect, onUnmounted, ngOnDestroy, etc.)
   * frameSDK.cleanup();
   * ```
   */
  cleanup(): void {
    this._eventListeners.clear();
    this._watchHandlers.clear();
    this._propOldValues.clear();
    this.#waiting = [];
    this.#cancelInit?.(new Error("[frameSDK] cleanup() came before the INIT message"));

    // Remove pagehide handler
    if (this.#pagehideHandler) {
      window.removeEventListener("pagehide", this.#pagehideHandler);
      this.#pagehideHandler = undefined;
    }

    // Release tracked functions
    const functionIds = Array.from(this.#functionManager?.getTrackedFunctions() || []);
    if (functionIds.length > 0) {
      this._sendToParent({
        fnIds: functionIds,
        type: MessageEvent.FUNCTION_RELEASE_BATCH,
      });
    }

    // Clean up port and handlers
    if (this.#port) {
      this.#port.onmessage = null;
      this.#port.close();
      // This conversation ended: an initialize() after it is a new page for the host.
      pageIds()[PAGE_KEY] = undefined;
    }
    this.#port = undefined as never;
    this.#portMessageHandler = undefined;

    // Clean up function manager
    this.#functionManager?.cleanup();
    this.#functionManager = undefined as never;

    // Allow initialize() to run again from a fresh handshake.
    this.#initialized = false;
    this.#initPromise = undefined;
    this.#parentOrigin = undefined;
  }

  /**
   * Emit event to local event listeners
   *
   * Calls all registered handlers for the event. Protects against handler
   * errors by wrapping each call in try-catch to ensure all handlers run.
   *
   * @param eventName - Event name
   * @param data - Event data to pass to handlers
   */
  private _emitLocalEvent(eventName: string, data: unknown) {
    const handlers = this._eventListeners.get(eventName);

    if (handlers && handlers.size > 0) {
      // Handlers exist - deliver event immediately
      handlers.forEach((handler) => {
        try {
          handler(data);
        } catch (error) {
          logger.error(`Error in event handler for '${eventName}':`, error);
          // Continue executing other handlers even if one throws
        }
      });
    } else {
      // No handlers yet - buffer the event for later delivery
      if (!this._eventBuffer.has(eventName)) {
        this._eventBuffer.set(eventName, []);
      }
      this._eventBuffer.get(eventName)?.push(data);
    }
  }

  /**
   * Send message to parent via MessagePort with optional transferables
   *
   * Handles errors gracefully (e.g., DataCloneError, port closed, transferable already transferred)
   */
  private _sendToParent(message: unknown, transferables: Transferable[] = []): boolean {
    if (!this.#port) {
      logger.error("MessagePort not ready");
      return false;
    }

    try {
      this.#port.postMessage(message, transferables);
      return true;
    } catch (error) {
      logger.error("Failed to send message:", error);

      this._emitLocalEvent("message-send-failed", {
        error: error instanceof Error ? error.message : String(error),
        message,
        transferablesCount: transferables.length,
      });

      return false;
    }
  }
}

/**
 * Singleton SDK instance for frame applications
 *
 * Import and use directly without creating new instances.
 *
 * @example
 * ```typescript
 * import { frameSDK } from '@zomme/frame/sdk';
 *
 * await frameSDK.initialize();
 * ```
 */
export const frameSDK = new FrameSDK();
