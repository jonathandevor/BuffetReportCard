/// <reference types="vite/client" />

interface ImportMetaEnv {
  readonly DEFAULT_TICKER?: string;
  readonly VERSION?: string;
}

interface ImportMeta {
  readonly env: ImportMetaEnv;
}
