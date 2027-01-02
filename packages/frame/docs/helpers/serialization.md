# Serialization Module

The serialization module provides utilities for serializing and deserializing data for communication between parent and child frames, including functions and transferable objects.

## Overview

Since functions cannot be carried by the structured clone of `postMessage`, the serialization module provides:

* Function serialization using UUID tokens
* Automatic detection and collection of transferable objects
* Circular reference handling, written by hand (no `flatted`, no `JSON`)
* Bidirectional serialization/deserialization

`serializeValue` walks the value graph the way the structured clone would carry it: `Date`, `Map`, `Set`, `RegExp`, `Error`, `Blob`, `File`, typed arrays and `ArrayBuffer` at any depth, `undefined` in objects and arrays, the same object twice as one object, and cycles as cycles. Functions become `{ __fn, __meta }` tokens at any depth, including inside `Map` and `Set`. An error carries its type (`TypeError`, `RangeError`, ...), message, stack and cause, as the browser does, and a `DOMException` its name; a field of your own on an error does not go, so send it beside the error. Plain objects and arrays are copied field by field; class instances contribute their own enumerable fields (and `toJSON()` when they have one). Proxies are copied as they show. The walk is iterative, so deeply nested values do not overflow the call stack.

Values the structured clone cannot carry — a DOM node, a symbol, a `WeakMap`, a promise — are dropped instead of aborting the whole value: an object property is omitted, an array element becomes `undefined`, a `Map` entry with an unclonable key is dropped. The rest of the value still arrives.

A function is the object with exactly `__fn` and `__meta`. A user object with only `__fn` is data and arrives as it is. Own keys named `__proto__`, `constructor` or `prototype` stay data and never change a prototype.

## Import

```typescript
import {
serializeValue,
deserializeValue,
isTransferable
} from '@zomme/frame';
```

## Functions

### `isTransferable(value)`

Check if a value is a transferable object that can be transferred (not cloned) via `postMessage()`.

**Supported Transferables:**

* `ArrayBuffer`
* `MessagePort`
* `ImageBitmap` (if available)
* `OffscreenCanvas` (if available)
* `ReadableStream` (if available)
* `WritableStream` (if available)
* `TransformStream` (if available)

**Parameters:**
* `value` (unknown) - Value to check

**Returns:** `boolean` - `true` if value is transferable

**Examples:**

```typescript
import { isTransferable } from '@zomme/frame';

const buffer = new ArrayBuffer(1024);
const port = new MessageChannel().port1;

console.log(isTransferable(buffer)); // true
console.log(isTransferable(port));   // true
console.log(isTransferable({}));     // false
console.log(isTransferable(() => {})); // false
```

**Performance:**

Transferable objects are transferred (not copied) for better performance:

```typescript
// Transfer (fast, zero-copy)
frame.postMessage(data, [buffer, port]);

// Clone (slow, creates copies)
frame.postMessage(data); // Same data will be cloned instead
```

---

### `serializeValue(value, functionRegistry, trackedFunctions, transferables?)`

Serialize a value for postMessage, collecting transferables and serializing functions.

**Parameters:**

* `value` (unknown) - Value to serialize
* `functionRegistry` (Map<string, Function>) - Map to store serialized functions
* `trackedFunctions` (Set<string>) - Set to track function IDs for cleanup
* `transferables` (Transferable[], optional) - Array to collect transferable objects (default: [])

**Returns:** `{ serialized: unknown; transferables: Transferable[] }`

**Behavior:**

1. Serializes primitives and null/undefined as-is
2. Converts functions to UUID tokens and stores in registry
3. Collects transferable objects
4. Handles circular references and shared identity, iteratively
5. Processes arrays and plain objects field by field

Buffers: only an `ArrayBuffer` given as itself is transferred, in transfer mode (events, function calls and answers). Typed arrays and `DataView`s are never transferred: the structured clone copies their buffer, so the sender keeps it and a view over WASM memory still sends. In copy mode (props, via `transferBuffers: false`) an `ArrayBuffer` is not in the transfer list either, so the browser clones it and the sender may send it again. A buffer and a view of it arrive over one buffer, because the clone preserves the sharing. Ports, streams and canvases can only be transferred, so they are transferred in both modes. An `ImageBitmap` can be cloned: in a property it is not transferred, and in an event, call or answer it is.

**Function Serialization:**

Functions are replaced with UUID tokens:

```typescript
const functionRegistry = new Map<string, Function>();
const trackedFunctions = new Set<string>();

const props = {
onSave: (data) => console.log('Saving:', data),
onCancel: () => console.log('Cancelled')
};

const { serialized, transferables } = serializeValue(
props,
functionRegistry,
trackedFunctions
);

console.log(serialized);
// {
//   onSave: { __fn: "abc-123", __meta: { name: "onSave" } },
//   onCancel: { __fn: "def-456", __meta: { name: "onCancel" } }
// }

console.log(Array.from(functionRegistry.keys()));
// ["abc-123", "def-456"]

console.log(Array.from(trackedFunctions));
// ["abc-123", "def-456"]
```

**Transferable Collection:**

```typescript
const functionRegistry = new Map();
const trackedFunctions = new Set();

const data = {
buffer: new ArrayBuffer(1024),
port: new MessageChannel().port1,
regular: { nested: 'object' }
};

const { serialized, transferables } = serializeValue(
data,
functionRegistry,
trackedFunctions
);

console.log(transferables.length); // 2
console.log(transferables[0] instanceof ArrayBuffer); // true
console.log(transferables[1] instanceof MessagePort); // true

// Send with transferables
port.postMessage(serialized, transferables);
```

**Circular Reference Handling:**

Circular references are preserved, and so is the identity of an object that appears twice:

```typescript
const functionRegistry = new Map();
const trackedFunctions = new Set();

const obj1 = { name: 'obj1' };
const obj2 = { name: 'obj2' };

// Create circular reference
obj1.ref = obj2;
obj2.ref = obj1;

const { serialized } = serializeValue(obj1, functionRegistry, trackedFunctions);

console.log(serialized);
// { name: 'obj1', ref: { name: 'obj2', ref: [Circular] } }
// The circular reference is preserved in the serialized structure
console.log(serialized.ref.ref === serialized); // true
```

**Deeply Nested Objects:**

The iterative walk handles deeply nested structures without growing the call stack:

```typescript
const functionRegistry = new Map();
const trackedFunctions = new Set();

// Create deeply nested object
let deep = { value: 'root' };
let current = deep;
for (let i = 0; i < 100; i++) {
  current.next = { value: i };
  current = current.next;
}

const { serialized } = serializeValue(deep, functionRegistry, trackedFunctions);
// Successfully serializes deeply nested structures
console.log(serialized.value); // 'root'
console.log(serialized.next.value); // 0
```

**Complex Nested Objects:**

```typescript
const functionRegistry = new Map();
const trackedFunctions = new Set();

const complex = {
user: {
 id: 1,
 name: 'John',
 roles: ['admin', 'user'],
 permissions: {
read: true,
write: true,
delete: (item) => console.log('Deleting:', item)
 }
},
buffer: new ArrayBuffer(512),
port: new MessageChannel().port1
};

const { serialized, transferables } = serializeValue(
complex,
functionRegistry,
trackedFunctions
);

console.log(transferables.length); // 2 (buffer + port)
console.log(serialized.user.permissions.delete);
// { __fn: "uuid", __meta: { name: "delete" } }
```

---

### `deserializeValue(value, createProxyFunction)`

Deserialize a value from postMessage, creating proxy functions.

**Parameters:**

* `value` (unknown) - Value to deserialize
* `createProxyFunction` (function) - Function that creates proxy functions: `(fnId: string) => Function`

**Returns:** `unknown` - Deserialized value

**Behavior:**

1. Returns primitives and null/undefined as-is
2. Converts function tokens to proxy functions
3. Recursively processes arrays and plain objects

**Deserializing Functions:**

```typescript
// Create proxy function creator
const createProxyFunction = (fnId: string) => {
return (...args) => {
 console.log('Calling remote function:', fnId);
 console.log('With args:', args);
 // In real implementation, this would send a message to the remote side
};
};

// Deserialize value with function token
const serialized = {
user: 'John',
onSave: { __fn: 'abc-123', __meta: { name: 'onSave' } }
};

const deserialized = deserializeValue(serialized, createProxyFunction);

console.log(deserialized.user); // 'John'
console.log(typeof deserialized.onSave); // 'function'

// Call proxy function
deserialized.onSave({ name: 'John' });
// Calling remote function: abc-123
// With args: [{ name: 'John' }]
```

**Deserializing Arrays:**

```typescript
const createProxyFunction = (fnId) => () => console.log('Function:', fnId);

const serialized = {
validators: [
 { __fn: 'fn-1', __meta: { name: 'validateName' } },
 { __fn: 'fn-2', __meta: { name: 'validateEmail' } },
 { __fn: 'fn-3', __meta: { name: 'validateAge' } }
]
};

const deserialized = deserializeValue(serialized, createProxyFunction);

console.log(deserialized.validators.length); // 3
console.log(typeof deserialized.validators[0]); // 'function'
```

**Deserializing Nested Objects:**

```typescript
const createProxyFunction = (fnId) => () => console.log('Function:', fnId);

const serialized = {
api: {
 getUser: { __fn: 'fn-get', __meta: { name: 'getUser' } },
 updateUser: { __fn: 'fn-update', __meta: { name: 'updateUser' } },
 deleteUser: { __fn: 'fn-delete', __meta: { name: 'deleteUser' } }
},
callbacks: {
 onSuccess: { __fn: 'fn-success', __meta: { name: 'onSuccess' } },
 onError: { __fn: 'fn-error', __meta: { name: 'onError' } }
}
};

const deserialized = deserializeValue(serialized, createProxyFunction);

// Access nested functions
console.log(typeof deserialized.api.getUser);    // 'function'
console.log(typeof deserialized.api.updateUser); // 'function'
console.log(typeof deserialized.callbacks.onSuccess); // 'function'
```

## Complete Workflow Example

### Serialization and Deserialization

```typescript
import {
serializeValue,
deserializeValue
} from '@zomme/frame';

// On sender side (e.g., parent)
const functionRegistry = new Map<string, Function>();
const trackedFunctions = new Set<string>();

const original = {
config: {
 api: {
getUsers: async () => fetch('/api/users').then(r => r.json()),
updateUser: async (id, data) => fetch(`/api/users/${id}`, {
 method: 'POST',
 body: JSON.stringify(data)
}).then(r => r.json())
 },
 onError: (error) => console.error('API Error:', error)
},
buffer: new ArrayBuffer(2048)
};

// Serialize
const { serialized, transferables } = serializeValue(
original,
functionRegistry,
trackedFunctions
);

// Send via postMessage with transferables
port.postMessage(serialized, transferables);

// On receiver side (e.g., frame)
const createProxyFunction = (fnId: string) => {
return (...args) => {
 // Send FUNCTION_CALL message to invoke remote function
 const callId = crypto.randomUUID();
 port.postMessage({
type: '__FUNCTION_CALL__',
callId,
fnId,
params: args
 });
 // Return promise that resolves when FUNCTION_RESPONSE is received
 return new Promise((resolve, reject) => {
pendingCalls.set(callId, { resolve, reject });
 });
};
};

// Deserialize
const deserialized = deserializeValue(serialized, createProxyFunction);

// Use proxy functions
const users = await deserialized.config.api.getUsers();
console.log(users);

await deserialized.config.api.updateUser(123, { name: 'Updated' });

deserialized.config.onError(new Error('Test error'));
```

## Error Handling

### Function Registry Limit

Past 1,000 registered functions, `serializeValue` warns once per side and keeps serializing. It never throws for the limit.

### Unsupported Object Types

`Date`, `RegExp`, `Map` and `Set` are copied like the structured clone copies them, and functions inside a `Map` or `Set` become tokens:

```typescript
const { serialized } = serializeValue(
  { date: new Date(), pattern: /test/g, lookup: new Map([["cb", () => 1]]) },
  new Map(),
  new Set(),
);
// serialized.lookup.get("cb") is { __fn: "...", __meta: { name: "" } }
```

Values the structured clone cannot carry (a DOM node, a symbol, a `WeakMap`, a promise) are dropped, and the rest of the value still arrives: an object property is omitted, an array element becomes `undefined`.

## Performance Considerations

### Serialization Performance

Serialization walks the graph once, iteratively:

* *Shallow objects* (< 10 levels): a few microseconds
* *Circular references* and shared identity: no additional overhead
* *Deep objects*: the walk does not grow the call stack

**Best practice:** Keep data structures reasonably flat for optimal performance, though deep nesting is supported.

### Function Registry Size

Each function stored in registry consumes memory:

* Function object: ~50-100 bytes
* Function name metadata: ~20-50 bytes
* UUID token: ~36 bytes

For 1000 functions: ~100-200KB memory usage.

### Transferable Performance

Transferable objects provide significant performance benefits:

* *Cloning ArrayBuffer (1MB)*: ~1-2ms
* *Transferring ArrayBuffer (1MB)*: ~0.1-0.2ms (10x faster)

**Best practice:** Use transferable objects for large data (buffers, streams, ports).

## Security Considerations

### Circular Reference Handling

Circular references are automatically handled by the flatted library, preserving the object graph structure:

```typescript
const obj = { name: 'test' };
obj.self = obj; // Circular reference

const { serialized } = serializeValue(obj, new Map(), new Set());
// Circular references are preserved in the serialized structure
console.log(serialized.self === serialized); // true
// No infinite loops occur during serialization
```

### Function Registry Limits

Past 1,000 registered functions, serialization warns once per side and keeps going. Stand-ins collected on the receiving side release their function through `FUNCTION_RELEASE` (also after a cleanup, since the host keeps one manager), so the registry does not grow for ever. A `toJSON` whose result contains its own instance is expanded by own fields on the second encounter, so the walk ends; a `toJSON`, a `getTime` or a getter that throws never stops the other values. A `Window` is dropped like a DOM node.

### No eval Usage

Functions are never evaluated from strings, preventing code injection:

```typescript
// SAFE: Functions are stored directly in registry
frame.callback = () => console.log('Safe');

// SAFE: Only function UUID tokens are sent
// Serialized: { __fn: "uuid", __meta: { name: "callback" } }

// The function is called directly from registry, never eval'd
```

## Related

* **Function Manager**: See [Function Manager](./function-manager.md) for high-level function management
* **Function Serialization**: See [Function Serialization](../advanced/function-serialization.md) for usage examples
* **Source Code**: `src/helpers/serialization.ts`
