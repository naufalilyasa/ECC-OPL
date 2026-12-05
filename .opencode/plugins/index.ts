/**
 * ECC Plugins for OpenCode
 *
 * RETIRED v1 hook surface. This module previously re-exported the OpenCode v1
 * `ECCHooksPlugin` factory from `./ecc-hooks.ts`. OpenCode 2.x replaced the v1
 * hook-function plugin API with the Plugin Events API, and the v1 shape is
 * rejected at startup with
 * `PluginModule.LoadError: Plugin must export a default definition with an id
 * and an effect or setup function`.
 *
 * The v1 implementation (`ecc-hooks.ts`) and the custom tools it registered
 * (`../tools/*`, backed by `plugins/lib/changed-files-store.ts`) are retired and
 * deleted. OpenCode auto-loads every `*.ts` under `.opencode/plugins/`, so this
 * entry is kept as a V2-valid no-op definition rather than removed outright:
 * that keeps the published `ecc-universal` package entry (`dist/index.js`,
 * `./plugins` export) resolvable and keeps the installer's plugin-disable
 * machinery (`scripts/lib/install/hook-consent.js`) working, while contributing
 * zero hooks and zero tools at runtime.
 *
 * The retained, V2-native `workflow-gate.ts` plugin is unaffected and continues
 * to load and enforce.
 */

export default { id: "ecc-hooks", setup() {} }
