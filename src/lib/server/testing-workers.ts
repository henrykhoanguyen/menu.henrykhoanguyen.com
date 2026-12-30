// Test-only stand-in for `cloudflare:workers` (aliased in vite.config.ts): it
// has no bindings, so tests only ever see the ones their event brings.
export const env = {};
