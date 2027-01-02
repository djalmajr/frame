/**
 * A random id. `crypto.randomUUID` exists only in secure contexts: a page on
 * plain HTTP in the local network does not have it.
 */
export function uuid(): string {
  if (typeof crypto.randomUUID === "function") return crypto.randomUUID();
  const bytes = crypto.getRandomValues(new Uint8Array(16));
  return Array.from(bytes, (byte) => byte.toString(16).padStart(2, "0")).join("");
}
