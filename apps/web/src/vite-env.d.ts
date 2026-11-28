/// <reference types="vite/client" />
/// <reference types="vite-plugin-pwa/client" />

/**
 * Environment variables baked into the web build.
 *
 * Keep this list explicit: it is the only place new `VITE_*` variables should be declared, so a
 * typo becomes a type error rather than `undefined` at runtime.
 */
interface ImportMetaEnv {
  /** Absolute API origin for split deployments (e.g. https://api.party.example). */
  readonly VITE_API_URL?: string;
}

interface ImportMeta {
  readonly env: ImportMetaEnv;
}
