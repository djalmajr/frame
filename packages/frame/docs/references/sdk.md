# SDK API

The SDK provides APIs for frame applications to communicate with the parent.

## Import

```typescript
import { frameSDK } from '@zomme/frame/sdk';
```

> [!NOTE]
> The SDK is a singleton instance. Import and use directly.

## Initialization

### `initialize()`

Initialize the SDK. Must be called before using any other methods.

```typescript
await frameSDK.initialize();
console.log('SDK ready');
```

**Returns:** `Promise<void>` - Resolves when `__INIT__` message received

> [!IMPORTANT]
> Call `initialize()` at the start of your frame application, before rendering UI.

## Configuration

### `props`

Access configuration and properties passed from parent via the `props` property.

```typescript
const config = frameSDK.props;
console.log(config.name);     // "my-app"
console.log(config.base);     // "/my-app"
console.log(config.apiUrl);   // Custom attribute
console.log(config.theme);    // Custom attribute
```

**Type:** `FrameProps` - Configuration object with all attributes and properties

Properties are automatically updated when parent changes attributes:

```typescript
// Parent changes theme
frame.theme = 'dark';

// Frame's props are updated automatically
console.log(frameSDK.props.theme); // "dark"
```

## Events

### `emit(eventName, data?)`

Emit custom event to parent.

```typescript
frameSDK.emit('user-action', { type: 'click', id: 123 });
frameSDK.emit('data-loaded');
```

**Parameters:**
* `eventName` (string) - Event name
* `data` (unknown, optional) - Event data

### `register(name, fn)` / `register(functions)`

Register functions that can be called by the parent. This is the recommended way to expose frame functions to the parent.

**Overload 1: Register single function**

```typescript
const unregister = frameSDK.register('refresh', () => {
  console.log('Refreshing data');
  loadData();
});

// Later: cleanup
unregister();
```

**Parameters:**
* `name` (string) - Function name for identification
* `fn` (function) - Function to expose to parent

**Returns:** `() => void` - Cleanup function to unregister

**Overload 2: Register multiple functions**

```typescript
const unregister = frameSDK.register({
  refresh: () => loadData(),
  export: async (format) => {
    const data = await generateExport(format);
    return data;
  },
  close: () => cleanup(),
});

// Later: cleanup
unregister();
```

**Parameters:**
* `functions` (Record<string, function>) - Object with functions to expose to parent

**Returns:** `() => void` - Cleanup function to unregister all functions

**Parent side:**

The parent receives registered functions via the `'register'` event:

```typescript
const frame = document.querySelector('z-frame');
const actions = {};

frame.addEventListener('register', (event) => {
  // Accumulate functions
  Object.assign(actions, event.detail);

  // Call immediately if needed
  event.detail.refresh?.();
});

// Use accumulated functions later
await actions.export('csv');
actions.close();
```

**Cleanup:**

When the cleanup function is called, an `'unregister'` event is emitted:

```typescript
frame.addEventListener('unregister', (event) => {
  console.log('Functions unregistered:', event.detail.functions);
  // Clean up cache
  for (const name of event.detail.functions) {
    delete actions[name];
  }
});
```

**Features:**

* **Type validation**: Throws `TypeError` if non-function values provided
* **Built-in cleanup**: Returns function to unregister
* **Standard convention**: Always uses `'register'` event
* **Automatic cleanup**: Cleanup also happens on `pagehide` (when the page really goes away; `beforeunload` also fires for navigations that do not happen)

> [!NOTE]
> Cleanup is automatic when the frame unloads, so calling the unregister function is optional unless you need to unregister before unmounting.

### `on(eventName, handler)`

Listen to events from parent.

```typescript
frameSDK.on('theme-changed', (theme) => {
  console.log('New theme:', theme);
  updateTheme(theme);
});

frameSDK.on('user-updated', (user) => {
  console.log('User updated:', user);
});
```

**Parameters:**
* `eventName` (string) - Event name
* `handler` (function) - Event handler `(data: unknown) => void`

### `watch(props, handler)`

Watch for property changes with modern, type-safe API.

**Signatures:**
* `watch(handler: (changes) => void): () => void` - Watch all properties
* `watch(props: string[], handler: (changes) => void): () => void` - Watch specific properties

**Parameters:**
* `props` (optional string[]) - Array of property names to watch. If omitted, watches all properties.
* `handler` (function) - Callback receiving property changes as `{ [prop]: [newValue, oldValue] }`

**Returns:** Function to unwatch (cleanup)

```typescript
// Watch specific properties
const unwatch = frameSDK.watch(['apiUrl', 'theme'], (changes) => {
  if ('apiUrl' in changes && changes.apiUrl) {
    const [newUrl, oldUrl] = changes.apiUrl;
    console.log(`API URL changed from ${oldUrl} to ${newUrl}`);
    updateApiClient(newUrl);
  }

  if ('theme' in changes && changes.theme) {
    const [newTheme, oldTheme] = changes.theme;
    console.log(`Theme changed from ${oldTheme} to ${newTheme}`);
  }
});

// Later: cleanup
unwatch();

// Watch all properties
const unwatchAll = frameSDK.watch((changes) => {
  Object.entries(changes).forEach(([prop, [newVal, oldVal]]) => {
    console.log(`${prop} changed from ${oldVal} to ${newVal}`);
  });
});
```

### `off(eventName, handler)`

Remove event listener.

```typescript
const handler = (data) => console.log(data);

frameSDK.on('user-updated', handler);
frameSDK.off('user-updated', handler);
```

**Parameters:**
* `eventName` (string) - Event name
* `handler` (function) - Handler to remove

## Lifecycle

### `cleanup()`

Clean up resources when unmounting the frame.

```typescript
// React
useEffect(() => {
  return () => frameSDK.cleanup();
}, []);

// Vue
onUnmounted(() => {
  frameSDK.cleanup();
});

// Angular
ngOnDestroy() {
  frameSDK.cleanup();
}
```

**Purpose:** Removes all event listeners, closes MessagePort, and releases function references to prevent memory leaks.

> [!IMPORTANT]
> Always call `cleanup()` when unmounting your frame to avoid memory leaks.

## TypeScript Types

Extend `FrameProps` for type-safe access to custom properties:

```typescript
import type { FrameProps } from '@zomme/frame/types';

interface MyFrameProps extends FrameProps {
  apiUrl: string;
  theme: 'light' | 'dark';
  userId: string;
  onSave: (data: unknown) => Promise<void>;
}

const props = frameSDK.props as MyFrameProps;
console.log(props.apiUrl);  // Type-safe
await props.onSave({ name: 'John' }); // Type-safe function call
```

## Parent-Provided Functions

The parent can pass functions as properties, which can be called from the frame:

```typescript
// Parent provides callback
frame.onSave = async (data) => {
  await api.save(data);
  return { success: true };
};

// Frame calls it
const result = await frameSDK.props.onSave({ name: 'John' });
console.log(result); // { success: true }
```

**Function call timeout:** 5 seconds. If a function call doesn't respond within 5 seconds, it will throw a timeout error.

## Example: Complete Setup

```typescript
import { frameSDK } from '@zomme/frame/sdk';

// 1. Initialize
await frameSDK.initialize();

// 2. Access props
console.log('Frame started:', frameSDK.props.name);
console.log('Base path:', frameSDK.props.base);

// 3. Watch for property changes
const unwatch = frameSDK.watch(['theme', 'apiUrl'], (changes) => {
  if ('theme' in changes && changes.theme) {
    const [newTheme] = changes.theme;
    applyTheme(newTheme);
  }

  if ('apiUrl' in changes && changes.apiUrl) {
    const [newUrl] = changes.apiUrl;
    updateApiClient(newUrl);
  }
});

// 4. Listen to custom events
frameSDK.on('refresh-data', () => {
  loadData();
});

// 5. Emit events
button.addEventListener('click', () => {
  frameSDK.emit('button-clicked', { id: 'save' });
});

// 6. Call parent functions
async function saveData(data) {
  try {
    const result = await frameSDK.props.onSave(data);
    console.log('Saved:', result);
  } catch (error) {
    console.error('Save failed:', error);
  }
}

// 7. Cleanup on unmount
// React
useEffect(() => {
  return () => frameSDK.cleanup();
}, []);

// Vue
onUnmounted(() => frameSDK.cleanup());

// Angular
ngOnDestroy() {
  frameSDK.cleanup();
}
```
