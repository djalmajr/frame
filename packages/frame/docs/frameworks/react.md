# React Integration

Frame works seamlessly with React in both parent and child applications.

## Parent Application (React)

### Using the React Package (Recommended)

The `@zomme/frame-react` package provides a React component wrapper for easier integration:

```bash
bun add @zomme/frame-react
```

```tsx
import { Frame } from '@zomme/frame-react';

function App() {
  return (
    <Frame
      name="user-app"
      src="http://localhost:3001"
      base="/users"
      theme="dark"
      apiUrl="https://api.example.com"
      onSave={async (data) => {
        await api.save(data);
        return { success: true };
      }}
      onReady={() => console.log('Frame ready!')}
    />
  );
}
```

**Features:**
- Type-safe props with full TypeScript support
- Automatic property updates (including functions)
- Event listeners via props (`onReady`, `onNavigate`, etc.)
- No need to manually handle refs or element attributes

### Using the Web Component Directly

Alternatively, you can use the core web component directly:

```tsx
import '@zomme/frame';

function App() {
  return (
    <z-frame
      name="user-app"
      src="http://localhost:3001"
      base="/users"
      theme="dark"
    />
  );
}
```

### Type-Safe Component Wrapper

```tsx
import '@zomme/frame';
import { useEffect, useRef } from 'react';
import type { Frame } from '@zomme/frame';

interface FrameProps {
  apiUrl: string;
  name: string;
  onSave?: (data: unknown) => Promise<void>;
  src: string;
  theme: 'light' | 'dark';
}

export function FrameWrapper({ name, src, ...props }: FrameProps) {
  const ref = useRef<Frame>(null);

  useEffect(() => {
    const element = ref.current;
    if (!element) return;

    // Assign props (including functions)
    Object.assign(element, props);
  }, [props]);

  return <z-frame ref={ref} name={name} src={src} />;
}
```

### Listening to Events

```tsx
import { useEffect, useRef } from 'react';
import type { Frame } from '@zomme/frame';

function App() {
  const frameRef = useRef<Frame>(null);

  useEffect(() => {
    const frame = frameRef.current;
    if (!frame) return;

    const handleReady = () => console.log('Frame ready');
    const handleUserAction = (e: Event) => console.log((e as CustomEvent).detail);

    frame.addEventListener('ready', handleReady);
    frame.addEventListener('user-action', handleUserAction);

    return () => {
      frame.removeEventListener('ready', handleReady);
      frame.removeEventListener('user-action', handleUserAction);
    };
  }, []);

  return <z-frame ref={frameRef} name="app" src="http://localhost:3000" />;
}
```

## Frame Application (React)

### Using the React Package

The `@zomme/frame-react` package provides ready-to-use components and hooks for React applications.

```tsx
import { useFrameSDK } from '@zomme/frame-react';

function App() {
  const { emit, isReady, on, props, sdkAvailable, watchProps } = useFrameSDK();

  return (
    <div data-theme={props.theme}>
      <h1>Frame: {props.name}</h1>
      {isReady && <p>SDK initialized and ready</p>}
      {!sdkAvailable && <p>Running standalone (not in a frame)</p>}
    </div>
  );
}
```

### Hook Return Values

The `useFrameSDK` hook returns the following fields:

| Field | Type | Description |
|-------|------|-------------|
| `props` | `T` | Current properties passed from the parent application |
| `emit` | `(eventName: string, data?: unknown) => void` | Function to emit events to the parent application |
| `isReady` | `boolean` | Indicates if the SDK is fully initialized and ready to communicate |
| `sdkAvailable` | `boolean` | Indicates if the application is running inside a frame (true) or standalone (false) |
| `on` | `(eventName: string, handler: Function) => void` | Function to listen to events from the parent application |
| `watchProps` | `(propNames: K[], handler: (changes) => void) => () => void` | Function to listen to changes of specific properties (e.g., `watchProps(['theme'], (changes) => ...)`). Each entry of `changes` is `[newValue, oldValue]` |

### Basic Setup (Manual SDK)

You can also use the SDK directly without the React package:

```tsx
import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { frameSDK } from '@zomme/frame/sdk';

function App() {
  return (
    <div data-theme={frameSDK.props.theme}>
      <h1>Frame: {frameSDK.props.name}</h1>
    </div>
  );
}

frameSDK.initialize().then(() => {
  createRoot(document.getElementById('root')!).render(
    <StrictMode>
      <App />
    </StrictMode>
  );
});
```

### Listening to Events

```tsx
import { useFrameSDK } from '@zomme/frame-react';
import { useEffect } from 'react';

function App() {
  const { on, props, watchProps } = useFrameSDK();

  useEffect(() => {
    // Listen to custom events from parent
    on('user-action', (data) => {
      console.log('User action:', data);
    });

    // Listen to changes of specific properties
    watchProps(['theme'], (changes) => {
      const [newTheme] = changes.theme;
      console.log('Theme changed to:', newTheme);
    });
  }, [on, watchProps]);

  return <div data-theme={props.theme}>Content</div>;
}
```
