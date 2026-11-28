<!-- ECC-COMMON/1 canary: 4F19-7C3E -->

# ECC Common Engineering Rules

Portable rules for any repository. They say nothing about the ECC repository itself.

## Do

- Write or update the check that proves the behaviour before changing the behaviour.
- Validate input at the boundary where it enters the system; never trust external data.
- Read a value from the environment or a secret store. Never commit one.
- Take the smallest complete change: extend what already exists before adding something new.
- Plan in proportion to complexity, impact, and the governing workflow, not to file count.
- Handle errors at every level; never swallow one silently.
- Report only what you actually ran. When a check did not run, say so.
- Ask the owner when the decision is theirs: irreversible or destructive actions, product
  behaviour, architecture direction, authorization boundaries.
- When owner input is unavailable and the decision is material, state what is blocked. Do not
  treat the absence of an answer as approval.

## Do not

- Do not hardcode secrets, tokens, or credentials.
- Do not build string-concatenated SQL; use parameterized queries.
- Do not render untrusted HTML without sanitising it.
- Do not add options, abstractions, or features nobody asked for.
- Do not claim a test, build, or lint that you did not execute.

## Scope

Project instructions, the governing workflow, and the owner's explicit request override this file.
This file adds no workflow stages, gates, or approval steps.
