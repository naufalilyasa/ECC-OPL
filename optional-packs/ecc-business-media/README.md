# ecc-business-media (optional pack)

Optional business and media-generation skills that were removed from the
default core npm tarball. They are opt-in: the core `business-content` and
`media-generation` install modules now list only the skills that retained
in-core consumers (design/demo/build flows, core agents, and CI).

## Install

Copy each skill back into a checkout/install at the same relative path so that
cross-skill relative links resolve:

```
optional-packs/ecc-business-media/skills/<name>/...  ->  skills/<name>/...
```

The machine-readable catalog is `manifest.json` (`business-content` and
`media-generation` modules, both `defaultInstall: false`).

## What stays in core and why

These members are deliberately **retained** in `skills/` because a retained
in-core consumer references them:

- `marketing-campaign`, `brand-voice`, `content-engine`, `market-research` —
  consumed by the core `agents/marketing-agent.md`.
- `seo` — consumed by the core `agents/seo-specialist.md`.
- `product-capability` — in `manifests/pi-core.json` include list and consumed
  by `skills/product-lens` and `skills/mle-workflow`.
- `article-writing` — consumed by `skills/skill-scout`.
- `brand-discovery`, `competitive-platform-analysis`,
  `competitive-report-structure` — consumed by `skills/benchmark-methodology`.
- `investor-outreach` — consumed by `skills/email-ops`.
- `lead-intelligence`, `social-graph-ranker` — consumed by
  `skills/connections-optimizer`, `skills/research-ops`,
  `skills/social-publisher`.
- `image` — consumed by `skills/taste-application` (design/build flow).
- The media cluster (`taste`, `taste-application`, `taste-distillation`,
  `tasteforge-video`, `fal-ai-media`, `manim-video`,
  `remotion-video-creation`, `video-editing`, `videodb`) — design/demo/build
  flows, `skills/frontend-scaffold`, and `.github/workflows/taste-skills.yml`.
