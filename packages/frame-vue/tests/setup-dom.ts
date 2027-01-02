import { GlobalRegistrator } from "@happy-dom/global-registrator";

// Loaded with --preload, before any test imports Vue, so the runtime
// sees a document when it first evaluates.
GlobalRegistrator.register();
