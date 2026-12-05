# ecc-docs-locales (optional pack)

Optional translated documentation locales that were removed from the default
core npm tarball to keep `ecc-universal` lean.

Included locales (everything except English `docs/` and Simplified Chinese
`docs/zh-CN/`, which remain in core):

- `docs/ja-JP` — Japanese
- `docs/ko-KR` — Korean
- `docs/pt-BR` — Brazilian Portuguese
- `docs/ru` — Russian
- `docs/tr` — Turkish
- `docs/vi-VN` — Vietnamese
- `docs/zh-TW` — Traditional Chinese
- `docs/bn` — Bengali
- `docs/de-DE` — German
- `docs/uk-UA` — Ukrainian
- `docs/pl` — Polish
- `docs/ar` — Arabic

## Install

Copy each locale tree back into a checkout/install at the same relative path so
that in-pack relative links (for example `../zh-CN/README.md` or
`../../skills/<name>/SKILL.md`) keep resolving:

```
optional-packs/ecc-docs-locales/docs/<locale>/...  ->  docs/<locale>/...
```

The machine-readable catalog is `manifest.json`. Every module installs to
`docs/<locale>/` and is **not** part of the default core profile.

These locales are intentionally excluded from `package.json` `files[]` in the
core package. Distributing them is the responsibility of this pack.
