# Dependency audit gate

CI's **Dependency audit** job runs:

```sh
pnpm audit --prod --audit-level=high
```

It fails the build on any **high** or **critical** advisory in a production
dependency (dev-only tooling is not gated; run `pnpm audit` without `--prod`
to see it). Run the same command locally before opening a PR that touches
`package.json` or `pnpm-lock.yaml`.

## When the gate fails

Fix it in this order:

1. **Bump the direct dependency** to a patched version in the same major
   (`pnpm add <pkg>@<version>`), then read its changelog for the bumped range.
2. **Transitive dependency, parent's range already allows the fix:** add a
   scoped override under `pnpm.overrides` in `package.json` that only matches
   the vulnerable range, e.g. `"axios@<1.20.0": "^1.20.0"`. Never override
   across a major the parent does not declare support for.
3. **No non-breaking fix exists** (the fix is only in a new major): allowlist
   it, below, and track the real upgrade as follow-up work.

## Allowlisting an advisory

1. Add the GHSA id to `pnpm.auditConfig.ignoreGhsas` in `package.json`.
2. Add a row to the table below: the id, package, what it is, why it is not
   fixed or not reachable here, and what removes it.

Both lists must match - `tests/security/audit-allowlist.test.ts` fails if an
id is ignored without a justification row (or a row is left behind after the
id is removed). Remove the entry as soon as the upgrade that fixes it lands.

<!-- audit-allowlist:start -->
| Advisory | Package | Issue | Why allowlisted | Removed by |
| --- | --- | --- | --- | --- |
| GHSA-mrhx-c7xc-m3w5 | zod | Memory exhaustion on huge arrays | Fixed only in zod 4 (breaking API; `inngest` also depends on zod 3). Every `z.array` input is `.max()`-bounded and Server Action bodies are capped at Next's 1 MB default. | zod 4 migration |
<!-- audit-allowlist:end -->

## Known dev-only advisories (not gated)

- `tinypool` (GHSA-5gmw-xhrv-c9v3, GHSA-85c8-ppgw-ccpr, critical) via
  `vitest@3`: fixed only in tinypool 2, which vitest 3 does not support. It
  only runs the local/CI test workers on our own code. Removed by a vitest 4
  upgrade.
