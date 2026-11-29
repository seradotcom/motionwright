# Motionwright v0.5 — independent technical observer admission

**SRS:** `MW05-E13-04 — Observación extensible`. A producer must declare a
method, version, units, coverage and limitations; an independent verifier
must pass a separate owner admission gate before its evidence can be used
technically. Merely installing a renderer never admits it as a certifier.

## Scope of this partial implementation

`tooling/observer-admission/verify_observer.py` is an **offline, data-only
technical admission prototype**, not a new Semwright Driver Host, policy
authority, creative judge, scheduler or executable plugin registry.

For the first exact method `png_dimensions_v1`, it enforces three separate
classes of provenance:

1. **An owner-approved verifier source descriptor** signed with Ed25519.
   It identifies an independently reviewed `.py` file by exact SHA-256,
   the approved measurement method/version/units/coverage, its limitations,
   and its narrow `observe_png_dimensions_only` permission. The gate **does
   not execute** that submitted source code; the supported implementation
   of actual PNG dimension readback is fixed and first-party.
2. **A separate owner-signed admission/revocation policy** specifying the
   admitted and revoked verifier identities at a monotonically updated
   owner generation. The caller also supplies an **owner-controlled trusted
   policy head** *outside* the untrusted evidence directory containing the
   current policy generation and SHA-256 of the exact canonical signed
   policy envelope. The gate rejects replay of a **previously validly signed
   old policy** after its revocation is recorded at that trusted head.
   Revocation prevents *new* accepted technical gate observations while
   retaining the prior signed historical evidence bytes intact.
3. **A distinct independent observer identity** signs one source-bound
   technical result. The admission explicitly binds verifier identity,
   Ed25519 raw public key, version, method, units, coverage, limitations,
   producer ID/source SHA, frame ID and PNG SHA-256. The verifier and owner
   public keys must differ, and the verifier ID cannot equal the renderer
   producer ID. The gate independently rereads and decodes the original
   PNG and checks the claimed width and height against the same captured
   bytes used for SHA-256. Admission rechecks the trusted owner policy after
   decoding so a concurrent revocation prevents a new accepted result.

The current fixed technical method accepts only a 4096×4096-or-smaller
original RGB/RGBA PNG, with explicit
`method=png_dimensions_v1`, `units=pixels`,
`coverage=single_full_frame` and bounded source SHA-256. It
**cannot certify** truthfulness, image appeal, typography readability,
animation continuity, rights, sound, or full-film technical conformance.
Adding another verifier or a more ambitious method requires its own
**independent owner admission and gate implementation**, with separate
negative tests. An imported Python module is never an implicit execution
grant.

## Inputs and trust anchor

A user/administrator who actually owns the project supplies:

- `--trusted-owner-key`: raw 32-byte Ed25519 **public** key from a
  trusted owner-controlled path outside the evidence bundle.
- `--trusted-policy-head`: a bounded JSON file, **also outside the
  evidence bundle**, controlled by that same owner/administrator, with
  schema `motionwright.observation-trusted-policy-head/1`, integer
  `owner_generation`, and
  `canonical_policy_envelope_sha256` (SHA-256 of canonical JSON for the
  currently signed `owner-policy.json` envelope). The head is changed by
  an authorized operation as part of an owner policy version update; it is
  not read from a project/producer-supplied file.
- `--admitted-verifier-source`: immutable original source bytes from
  a separately reviewed owner path, SHA-256 matching the signed admission
  descriptor. The validator inspects the bytes and **does not execute them**.
- `--expected-producer-sha256`: the exact source version SHA-256 supplied
  independently by the production coordinator/owner. The untrusted report
  cannot choose its own admitted producer source.
- `--root`: an untrusted bounded evidence directory containing
  `owner-admission.json`, `owner-policy.json`,
  `observed-frame.json` (each an explicitly signed envelope) and the
  referenced original PNG.
- `--output`: a **new** path for a technical-only result. Existing
  results are never overwritten.

Example invocation **after actual owner trusted keys have been separately
provisioned**:

```bash
python3 tooling/observer-admission/verify_observer.py \
  --root /path/to/untrusted/proof \
  --trusted-owner-key /path/to/owner/trusted-owner.pub \
  --trusted-policy-head /path/to/owner/current-head.json \
  --admitted-verifier-source /path/to/owner/reviewed-observer.py \
  --expected-producer-sha256 <64 LOWERCASE HEX DIGITS> \
  --output /path/to/NEW-observation-result.json
```

The trust of the **owner path**, freshness of that owner's policy head,
and independent operator sign-off cannot be established from a chat or from
a self-created document. The proof does not claim that the test's ephemeral
signing keys represent an actual Motionwright human owner. The true platform
gate still has to incorporate an authenticated owner policy source.

## Persisting the owner policy

Choose a local SQLite path in an owner-controlled directory outside any evidence bundle.
The initial signed policy must match the existing trusted head.

```bash
python3 tooling/observer-admission/verify_observer.py adopt-policy \
  --trusted-policy-store /path/to/owner/policies.sqlite3 \
  --trusted-owner-key /path/to/owner/trusted-owner.pub \
  --signed-policy /path/to/owner/current-signed-policy.json \
  --bootstrap-head /path/to/owner/current-head.json
```

Use `--trusted-policy-store` in place of `--trusted-policy-head` when inspecting
evidence. Subsequent `adopt-policy` commands omit `--bootstrap-head`. The
registry verifies each owner signature, retains past signed generations and
accepts only a newer generation or an exact retry of the current generation.
A new policy must retain previous revocations. Technical admission opens the
registry read-only and checks the current generation again after image decoding.

Keep the registry and public-key file under the owner's filesystem control.
Restoring an older database snapshot also restores its earlier policy state.
The legacy JSON head remains available for explicitly selected file-based checks.

## Review in Desktop

In the owner-controlled Motionwright app data folder, place the registry and
trusted inputs in `observer-policy/`.

- `policies.sqlite3` is the registry managed by `adopt-policy`.
- `owner.pub` is the separately provisioned raw Ed25519 public key.
- `verifier.py` holds the reviewed verifier source bytes.
- `producer.sha256` is the independently selected producer source digest in
  lowercase hexadecimal.

Open a saved project, go to **Integrations**, and choose **Review signed
evidence**. Select the evidence folder in the operating system picker. Desktop
shows the dimensions, policy generation, eligibility and limitations of
the result. StudioService uses strict Ed25519 verification and independently
decodes the original PNG. It checks both the saved project and the current
owner policy before returning the review. The result is a technical
observation. Creative and release approvals remain separate.

The verifier can bind the signed observation to the saved project by signing an
`observed-frame.json` payload with schema
`motionwright.observation-evidence/2`. Keep the existing measurement fields
and add `project_source` to the signed payload. The source object contains
`generation` and `project_id` as UUID strings and `revision` as a
nonnegative integer. Use the same compact, sorted-key JSON signing format.
The PNG, producer digest, independent signer and owner policy checks still
apply. A version 2 observation from another project, generation or revision
is refused even when the PNG bytes match. Version 1 measurements remain
readable as historical evidence and are ineligible for a saved project gate.

## Review through Native SDK

For a saved PNG asset, place its signed evidence bundle under
`observer-evidence/<asset-uuid>/` on the owner's `motionwright-data` mount.
Provision `observer-policy/` on the same mount using the files listed above.

Observe the saved Project resource with scope `signed-frame-inspection:<asset-uuid>`,
a limit of one and no cursor. Native requires Host resource-read admission and
the retained mounted Store. It verifies the PNG in the project's CAS, compares
its SHA-256 with the signed frame and returns one observation for the exact
saved revision. Eligibility requires a matching version 2 project source and
current verifier admission. A revoked verifier yields `gate_eligible=false`.
The observation carries the method, units, coverage, verifier version and
measurement limits.
Production effects and creative or release approval keep their existing authorization.

## Negative tests and limits

`test_observer.py` covers distinct owner/observer identities, forged
signatures, rejected self-certification, false image dimensions even with a
valid observer signature, modified original PNG bytes, stale/missing owner
head, replay of a previously signed unrevoked policy, unadmitted verifier,
changed source code, changes to method/units/limitations, symlinked source,
and unknown fields attempting to grant installation/publication authority.
Revoked evidence remains inspectable but `gate_eligible=false`.

GitHub Actions runs tests and generates a **synthetic, source-bound 320×180
real PNG** with **temporary, destroyed** Ed25519 owner and observer keys,
demonstrating successful technical admission and subsequent policy
revocation. The artifact explicitly contains **no private keys**,
no real owner authentication and **no production gate acceptance**.

**Production qualification remains pending.** The read scope now supplies
technical eligibility to Native SDK callers. Remaining gates include independently provisioned production
public keys/rights, semantically richer observation methods,
separate real renderer-host conformance, optional paid/source-code
verifier installation, multi-machine revocation propagation, and human
creative quality approval. This E13-04 addition remains **PARTIAL** until
those critical acceptance gates have demonstrated real results.

## Strict CI-only publication and provenance boundary

The disposable Ubuntu job verifies independent signed source observation and
revocation using *ephemeral synthetic signing identities*. Each synthetic
report and revocation record now carries the exact checked-out \`GITHUB_SHA\`.
Duplicated JSON keys and non-finite values in signed envelopes or the trusted
owner policy head are refused before source measurements can be admitted.
Changing the original PNG while keeping its pixel dimensions is also refused.

The CI evidence directory is **private to the disposable job**. No original
PNG, trusted owner public key, signed owner policy, observer signature,
verifier source, private signing key or owner path is uploaded as a GitHub
artifact. \`public_artifact.py\` publishes only \`public-evidence.json\`, with
a bounded source SHA, synthetic PNG digest/dimensions and explicit separate-key
and revocation technical flags. An unsuccessful or uncertain CI result is
reported as \`NOT_VERIFIED\` with zero image hashes or verified observations,
not as a prior success and never as permission to publish.

This public manifest does **not** verify real human owner identity, real
renderer quality, provenance rights, a future editable project, or approval
by the Motionwright/Launchwright product runtime. It performs no native
mutation, no provider job replay, and no executable source admission.
Production trusted key persistence and owner signoff remain out of scope.

### Trusted-path containment (independent of signed payload)

An independently trusted owner public key, the current trusted policy head and
the reviewed verifier-source file must be **outside the untrusted evidence
directory and every descendant directory**. The gate compares both the
lexical absolute path and the resolved file identity against the evidence
root; simply placing an owner key in a producer-controlled nested folder
cannot create a trusted owner. Three independent adversarial tests reject
nested owner-key, policy-head and verifier-source paths. A trusted owner path
is a separate administrative configuration, never a value supplied solely
by the renderer or the observer's signed report.
