import { FUNCTION_CALL_TIMEOUT, MessageEvent } from "../constants";
import type { PostMessageFn } from "../types";
import { deserializeValue, serializeValue } from "./serialization";
import { assertTestEnv } from "./test-guards";

interface PendingFunctionCall {
  reject: (reason?: unknown) => void;
  resolve: (value: unknown) => void;
  timeout: ReturnType<typeof setTimeout>;
}

/**
 * Manages function serialization, remote calls, and lifecycle
 *
 * Centralizes all function-related logic for bidirectional RPC between parent and child:
 * - Serializes functions to UUID tokens
 * - Maintains function registry and tracks lifecycle
 * - Handles async remote function calls with timeout
 * - Manages cleanup on disconnect
 *
 * Used by both Frame (parent) and FrameSDK (child).
 */
export class FunctionManager {
  #functionRegistry = new Map<string, Function>();
  #pendingFunctionCalls = new Map<string, PendingFunctionCall>();
  #trackedFunctions = new Set<string>();
  #postMessage: PostMessageFn;
  #finalizationRegistry?: FinalizationRegistry<string>;
  #registryLimitWarned = false;

  constructor(postMessage: PostMessageFn) {
    this.#postMessage = postMessage;
    if (typeof FinalizationRegistry !== "undefined") {
      this.#finalizationRegistry = new FinalizationRegistry<string>((fnId) => {
        // The receiving side drops its stand-in; tell the sender to drop
        // the function behind this one id. Each send has its own id, so a
        // stand-in somebody still holds keeps working. Cleanup does not
        // silence this: the host keeps one manager for its whole life,
        // and a release after a cleanup is as harmless as one before it.
        try {
          this.#send({ fnId, type: MessageEvent.FUNCTION_RELEASE });
        } catch {
          // A dead port cannot be told; the sender cleans up on disconnect.
        }
      });
    }
  }

  /** Send a message, reporting failure instead of swallowing it. */
  #send(message: unknown, transferables: Transferable[] = []): boolean {
    return (this.#postMessage(message, transferables) as unknown as boolean) !== false;
  }

  /**
   * Get function registry
   * @internal - For testing purposes only
   */
  get __functionRegistry(): Map<string, Function> {
    assertTestEnv();
    return this.#functionRegistry;
  }

  /**
   * Get pending function calls
   * @internal - For testing purposes only
   */
  get __pendingFunctionCalls(): Map<string, any> {
    assertTestEnv();
    return this.#pendingFunctionCalls;
  }

  /**
   * Get tracked functions
   * @internal - For testing purposes only
   */
  get __trackedFunctions(): Set<string> {
    assertTestEnv();
    return this.#trackedFunctions;
  }

  /**
   * Serialize a value (including functions and transferables)
   */
  serialize(
    value: unknown,
    options?: { transferBuffers?: boolean },
  ): {
    serialized: unknown;
    transferables: Transferable[];
  } {
    const { serialized, transferables } = this.#serializeWithIds(value, options);
    return { serialized, transferables };
  }

  /** As `serialize`, with the ids of the functions that this message registers. */
  #serializeWithIds(value: unknown, options?: { transferBuffers?: boolean }) {
    const ids = new Set<string>();
    try {
      const sent = serializeValue(value, this.#functionRegistry, ids, [], {
        ...options,
        limitWarn: !this.#registryLimitWarned,
        onRegistryLimit: () => {
          this.#registryLimitWarned = true;
        },
      });
      for (const id of ids) this.#trackedFunctions.add(id);
      return { ...sent, ids };
    } catch (error) {
      this.#releaseAll(ids);
      throw error;
    }
  }

  /** A message that did not go out: nobody on the other side can release these. */
  #releaseAll(ids: Iterable<string>): void {
    for (const id of ids) this.releaseFunction(id);
  }

  /**
   * Deserialize a value (creating proxy functions)
   */
  deserialize(value: unknown): unknown {
    return deserializeValue(value, (fnId: string) => this._createProxyFunction(fnId));
  }

  /**
   * Create a proxy function that calls a remote function
   *
   * Returns a function that, when called, sends a FUNCTION_CALL message
   * to the remote side and waits for a response.
   *
   * @param fnId - Function ID to call remotely
   * @returns Proxy function that forwards calls to remote side
   */
  private _createProxyFunction(fnId: string): Function {
    const proxy: Function = (...args: unknown[]) => this._callRemoteFunction(fnId, args);
    // When the stand-in is collected, release only this send's id.
    // Without FinalizationRegistry nothing changes.
    this.#finalizationRegistry?.register(proxy, fnId, proxy);
    return proxy;
  }

  /**
   * Call a function registered on the remote side
   *
   * Sends a FUNCTION_CALL message and waits for FUNCTION_RESPONSE.
   * Includes timeout protection to prevent indefinite waiting.
   *
   * @param fnId - Function ID to call
   * @param params - Parameters to pass to the function
   * @returns Promise that resolves with the function result
   * @throws Error if call times out or remote function throws
   */
  private _callRemoteFunction(fnId: string, params: unknown[]): Promise<unknown> {
    const callId = crypto.randomUUID();

    return new Promise((resolve, reject) => {
      const timeout = setTimeout(() => {
        this.#pendingFunctionCalls.delete(callId);
        reject(new Error(`Function call timeout: ${fnId}`));
      }, FUNCTION_CALL_TIMEOUT);

      this.#pendingFunctionCalls.set(callId, { reject, resolve, timeout });
      let ids: Iterable<string> = [];
      const fail = (error: unknown) => {
        this.#releaseAll(ids);
        clearTimeout(timeout);
        this.#pendingFunctionCalls.delete(callId);
        reject(error instanceof Error ? error : new Error(String(error)));
      };

      try {
        const { ids: registered, serialized, transferables } = this.#serializeWithIds(params);
        ids = registered;
        if (
          !this.#send(
            {
              callId,
              fnId,
              params: serialized,
              type: MessageEvent.FUNCTION_CALL,
            },
            transferables,
          )
        ) {
          fail(new Error(`Failed to send function call: ${fnId}`));
        }
      } catch (error) {
        fail(error);
      }
    });
  }

  /**
   * Handle incoming function call from remote side
   */
  async handleFunctionCall(callId: string, fnId: string, params: unknown): Promise<void> {
    try {
      const fn = this.#functionRegistry.get(fnId);
      if (!fn) {
        throw new Error(`Function not found: ${fnId}`);
      }

      // Deserialize params (may contain functions from remote)
      const deserializedParams = this.deserialize(params);
      const args = Array.isArray(deserializedParams) ? deserializedParams : [deserializedParams];

      // Call function
      const result = await fn(...args);

      // Serialize result (may contain functions)
      const { ids, serialized, transferables } = this.#serializeWithIds(result);

      let answerSent = true;
      try {
        answerSent = this.#send(
          {
            callId,
            result: serialized,
            success: true,
            type: MessageEvent.FUNCTION_RESPONSE,
          },
          transferables,
        );
      } catch {
        answerSent = false;
      }
      if (!answerSent) {
        this.#releaseAll(ids);
        // The answer cannot be sent: tell the caller now instead of
        // leaving it to wait for the timeout.
        try {
          this.#send({
            callId,
            error: "Failed to send function response",
            success: false,
            type: MessageEvent.FUNCTION_RESPONSE,
          });
        } catch {
          // The port itself is gone; nothing else can reach the caller.
        }
      }
    } catch (err) {
      try {
        this.#send({
          callId,
          error: err instanceof Error ? err.message : "Unknown error",
          success: false,
          type: MessageEvent.FUNCTION_RESPONSE,
        });
      } catch {
        // The port itself is gone; nothing else can reach the caller.
      }
    }
  }

  /**
   * Handle function call response from remote side
   */
  handleFunctionResponse(callId: string, success: boolean, result?: unknown, error?: string): void {
    const pending = this.#pendingFunctionCalls.get(callId);
    if (!pending) return;

    clearTimeout(pending.timeout);
    this.#pendingFunctionCalls.delete(callId);

    if (success) {
      // Deserialize result (may contain functions from remote)
      try {
        pending.resolve(this.deserialize(result));
      } catch (error) {
        pending.reject(error instanceof Error ? error : new Error(String(error)));
      }
    } else {
      pending.reject(new Error(error || "Unknown error"));
    }
  }

  /**
   * Release a function from registry
   */
  releaseFunction(fnId: string): void {
    this.#functionRegistry.delete(fnId);
    this.#trackedFunctions.delete(fnId);
  }

  /**
   * Get all tracked function IDs (for cleanup)
   */
  getTrackedFunctions(): string[] {
    return Array.from(this.#trackedFunctions);
  }

  /**
   * Cleanup all resources
   *
   * CRITICAL: Clears ALL pending function call timeouts to prevent memory leaks.
   * Must be called when destroying the frame or parent component.
   */
  cleanup(): void {
    // Clear ALL pending timeouts and reject pending calls
    for (const [_callId, pending] of this.#pendingFunctionCalls) {
      clearTimeout(pending.timeout);
      pending.reject(new Error("FunctionManager destroyed"));
    }
    this.#pendingFunctionCalls.clear();

    // Clear registries
    this.#functionRegistry.clear();
    this.#trackedFunctions.clear();
  }
}
