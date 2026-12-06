# B4B5 — Optional Pack Extraction (Reduced Scope)

Branch: `amendment/optional-packs`
Base commit: `6751f80b`
Date: 2026-12-05

## 1. Scope actually implemented

Two opt-in packs were created and the corresponding payload was removed from the
core `ecc-universal` package:

| Pack | Contents | Files moved |
| --- | --- | --- |
| `optional-packs/ecc-docs-locales` | 12 translated doc locales | 704 |
| `optional-packs/ecc-business-media` | 53 business skills + 2 media skills | 55 skill dirs |

Core keeps:

- `docs/` (English) and `docs/zh-CN/` — `scripts/ci/catalog.js` hard-reads
  `docs/zh-CN/README.md` and `docs/zh-CN/AGENTS.md`.
- 14 business skills and 9 media/creative skills that still have a retained
  in-core consumer (see §3).

Locales extracted (all except `zh-CN`): `ja-JP`, `ko-KR`, `pt-BR`, `ru`, `tr`,
`vi-VN`, `zh-TW`, `bn`, `de-DE`, `uk-UA`, `pl`, `ar`.

## 2. Mechanism

- Payload physically moved with `git mv`:
  - `docs/<locale>/` → `optional-packs/ecc-docs-locales/docs/<locale>/`
  - `skills/<name>/` → `optional-packs/ecc-business-media/skills/<name>/`
- The move is enforced at packaging time by deleting the moved prefixes from
  `package.json` `files[]` (12 `docs/<locale>/` entries plus
  `skills/investor-materials/`, `skills/blender-motion-state-inspection/`,
  `skills/ui-demo/`). Only those three extracted skills had been in the
  `files[]` allow-list at all.
- Core install catalogs updated:
  - `manifests/install-modules.json`: the 12 `docs-*` modules removed;
    `business-content` and `media-generation` reduced to retained paths.
  - `manifests/install-components.json`: 12 `locale:*` components removed;
    `locale:zh-cn` retained.
  - `manifests/install-profiles.json`: untouched — `business-content` and
    `media-generation` still exist, now with retained-only payload.
  - `manifests/pi-core.json`: extracted skill names removed from
    `skills.exclude` (they no longer exist on disk); `product-capability`
    remains in `include`.
  - `scripts/lib/install-manifests.js`: `SUPPORTED_LOCALES` and
    `LOCALE_ALIAS_TO_COMPONENT_ID` reduced to `zh-CN`, so `--locale ja` now
    fails cleanly instead of resolving a missing module.
- Each pack has a `manifest.json` (machine-readable module list, all
  `defaultInstall: false`) and a `README.md` documenting that installers must
  copy the payload back to `docs/<locale>/` and `skills/<name>/` so relative
  links keep resolving.
- `scripts/release.sh` no longer bumps `docs/tr` and `docs/pt-BR` version
  lines, since those trees are no longer in the core package.

## 3. Retained skills and reasons

Business/content skills retained (14):

| Skill | Retained because |
| --- | --- |
| `marketing-campaign`, `brand-voice`, `content-engine`, `market-research` | Referenced by `agents/marketing-agent.md` |
| `seo` | Referenced by `agents/seo-specialist.md` |
| `product-capability` | In `manifests/pi-core.json` include; referenced by `skills/product-lens`, `skills/mle-workflow`, and this repo's AGENTS contract |
| `article-writing` | Referenced by `skills/skill-scout` |
| `brand-discovery`, `competitive-platform-analysis`, `competitive-report-structure` | Referenced by `skills/benchmark-methodology` |
| `investor-outreach` | Referenced by `skills/email-ops` |
| `lead-intelligence`, `social-graph-ranker` | Referenced by `skills/connections-optimizer`, `skills/research-ops`, `skills/social-publisher` |
| `image` | Referenced by `skills/taste-application` (design/build flow) |

Media-generation skills retained (9):

| Skill | Retained because |
| --- | --- |
| `taste`, `taste-application`, `taste-distillation`, `tasteforge-video` | Design/demo/build flows, `.github/workflows/taste-skills.yml`, `tests/test_taste_*.py`, `tests/ci/tasteforge-video-skill.test.js` |
| `fal-ai-media`, `manim-video`, `remotion-video-creation`, `video-editing`, `videodb` | Dependencies of the retained taste cluster and `skills/frontend-scaffold`; covered by `tests/ci/fusion-bundle.test.js`, `tests/test_videodb_ws_listener.py` |

Extracted business skills (53): `ab-testing`, `ad-creative`, `ads`, `ai-seo`,
`analytics`, `aso`, `attribution`, `churn-prevention`, `co-marketing`,
`cold-email`, `community-marketing`, `competitor-profiling`, `competitors`,
`content-strategy`, `conversion-tracking`, `copy-editing`, `copywriting`,
`cro`, `customer-research`, `directory-submissions`, `emails`, `events`,
`free-tools`, `influencer-marketing`, `investor-materials`, `launch`,
`lead-magnets`, `link-building`, `marketing-council`, `marketing-ideas`,
`marketing-loops`, `marketing-plan`, `marketing-psychology`, `offers`,
`onboarding`, `paywalls`, `popups`, `pricing`, `product-marketing`,
`programmatic-seo`, `prospecting`, `public-relations`, `referrals`,
`reverse-engineer-marketing`, `revops`, `sales-enablement`, `schema`,
`seo-audit`, `signup`, `site-architecture`, `sms`, `social`, `video`.
Extracted media skills (2): `blender-motion-state-inspection`, `ui-demo`.

## 4. Measured reduction

Measured with `npm pack` before and after on this branch
(`/tmp/pack-before` vs `/tmp/pack-after`):

| Metric | Before | After | Delta |
| --- | ---: | ---: | ---: |
| Tarball file count | 2,666 | 1,959 | −707 (−26.5%) |
| Compressed size (bytes) | 7,881,276 | 6,137,371 | −1,743,905 (−22.1%) |
| Unpacked size (KB) | 27,084 | 20,404 | −6,680 (−24.7%) |

Content verification on the after-tarball:

- `package/docs/{ja-JP,ko-KR,pt-BR,ru,tr,vi-VN,zh-TW,bn,de-DE,uk-UA,pl,ar}/`
  → 0 entries.
- `package/skills/{investor-materials,blender-motion-state-inspection,ui-demo}/`
  → 0 entries.
- `package/docs/zh-CN/` → 343 entries (retained).
- `package/optional-packs/` → 0 entries (packs are distributed from the repo,
  not from the core tarball).

## 5. Verification run

| Command | Result |
| --- | --- |
| `npm run catalog:check` | PASS — 72 agents, 7 commands, 326 skills; docs counts match |
| `node scripts/ci/validate-install-manifests.js` | PASS — 39 modules, 81 components, 7 profiles |
| `npm run build:opencode` | PASS — `.opencode/dist/index.js` built |
| `npm pack` + 3 metrics | Recorded above |
| `node tests/lib/locale-install.test.js` | PASS — 7/7 |
| `node tests/ci/bengali-language-surface.test.js` | 7 pass / 1 fail — pre-existing (`AGENTS.md` has no `bengali-reviewer` row at base commit) |
| `node tests/lib/install-manifests.test.js` | 41 pass / 1 fail — pre-existing (`.cursor/` rules fixture absent at base commit) |
| `node tests/lib/selective-install.test.js` | 45 pass / 1 fail — pre-existing (no `.zed/` settings fixture at base commit) |
| `node tests/ci/catalog.test.js` | 7 pass / 2 fail — pre-existing (`.gemini/GEMINI.md` absent at base commit) |
| `node tests/docs/configure-ecc-install-paths.test.js` | 2 fail — pre-existing (`.codex-plugin/README.md`, `.kimi/README.md` absent at base commit) |
| `node tests/docs/ecc2-release-surface.test.js` | 2 fail — pre-existing (`docs/architecture/cross-harness.md` has no "Gemini" and `.codex-plugin/README.md` absent at base commit) |
| `node tests/scripts/ito-compute-sponsor.test.js` | 94 pass / 1 fail — pre-existing (`.kimi/README.md` absent at base commit) |
| `node tests/ci/{agent-payment-x402-doc,agent-payment-x402-seller-guard,secret-curl-flags,tasteforge-video-skill,fusion-bundle}.test.js` | PASS |
| `node tests/scripts/package-delivery-surface.test.js` | PASS (0 fail) |
| `node tests/docs/{install-identifiers,continuous-learning-v2-docs,github-ops-merge-authority}.test.js` | PASS |

All remaining failures reference files that do not exist at the base commit
(`git cat-file -e HEAD:<path>` fails for each), so they are environment gaps
rather than regressions from this change.

## 6. Other changes required by the move

- Repointed links to the moved locales in `README.md`, `README.zh-CN.md`,
  `docs/{es,th,ur,zh-CN}/README.md`.
- Rewrote relative links inside the moved locale trees so they keep resolving
  from their new depth (repo-root, core `docs/`, assets, and sibling extracted
  locales). Every extracted locale `README.md` still offers its language
  selector, now pointing at repo root / `docs/zh-CN` / sibling pack locales.
- Repointed path constants in tests that enumerate locale docs or translated
  skill files: `install-identifiers`, `continuous-learning-v2-docs`,
  `github-ops-merge-authority`, `ecc2-release-surface`,
  `configure-ecc-install-paths`, `agent-payment-x402-doc`,
  `agent-payment-x402-seller-guard`, `secret-curl-flags`,
  `ito-compute-sponsor`, `bengali-language-surface`, `locale-install`,
  `plugin-manifest`.
- `tests/lib/locale-install.test.js` rewritten to assert the reduced core
  surface (only `zh-CN` resolves) plus the optional pack contract
  (`docs/<locale>` paths, `installTo`, `defaultInstall: false`, payload on
  disk). No assertion was deleted without a replacement.
- `tests/plugin-manifest.test.js` keeps the English and zh-CN version-line
  checks, and replaces the removed `docs/tr` / `docs/pt-BR` release-heading
  checks with an assertion that those locales are retired from the core
  package and live in the optional pack.

## 7. Follow-ups / risks

- `optional-packs/` is intentionally outside `package.json` `files[]`. Publishing
  the packs separately (or adding a separate pack manifest) is a distribution
  decision left open.
- The locale trees are frozen snapshots; their self-referential version lines
  are no longer bumped by `scripts/release.sh` and will drift from
  `package.json`.
- Core `--locale` now accepts only `zh-CN`; users of the 12 extracted locales
  must install the optional pack and copy it back to `docs/<locale>/`.
