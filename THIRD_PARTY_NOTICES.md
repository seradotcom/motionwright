# Third-party notices

Motionwright is AGPL-3.0-or-later. Dependencies remain subject to their own licenses.

## Semwright

Motionwright consumes the public Semwright source repository at an exact revision recorded in `SOURCE_LOCK.json`. At the observed revision, Semwright declares MIT OR Apache-2.0 licensing. Motionwright does not copy or relicense Semwright source in this repository.

## Tabler Icons

Studio uses a subset of [Tabler Icons v3.55.0](https://github.com/tabler/tabler-icons/tree/v3.55.0), distributed under the MIT license. The [license notice](apps/studio/public/licenses/tabler-icons.txt) is included with the Studio frontend.

## Three.js

Free scenes can import [Three.js v0.188.0](https://github.com/mrdoob/three.js), distributed under the MIT license. The [license notice](apps/studio/public/licenses/three.txt) is included with the Studio frontend.

## Programs downloaded on first use

To record scenes, the installed application downloads these programs from the addresses in its engine pack, checks their digests and runs them as separate programs: Chrome for Testing headless shell (its `LICENSE.headless_shell` is kept next to it), FFmpeg and FFprobe builds under the GNU General Public License, Node.js, and the npm packages listed in `tooling/engine-pack/package-lock.json`, each with its own license file. They are not part of the installer. See [docs/scene-engine.md](docs/scene-engine.md).

## Impeccable

Development-only design guidance may use `pbakaus/impeccable` under its Apache-2.0 license. That tooling is not a Motionwright runtime dependency or part of the distributed application. Original third-party licensing remains applicable to any reused material.

## gtk-rs glib 0.18.5 — source-bound v0.1 security backport

The Linux Tauri/GTK3 dependency graph uses glib 0.18.5. For the v0.1 security remediation candidate, Motionwright retains a source-exact copy of the crates.io release in `tooling/upstream-crates/glib-0.18.5.crate` and a vendored copy in `vendor/glib-0.18.5/`. The original upstream package declares the **MIT** license; its full copyright, license, and notices are preserved in the vendored directory. The sole source modification is the two-token Rust FFI out-parameter fix in `src/variant_iter.rs` to address the unsound `VariantStrIter::impl_get`. Its independent source-digest and complete 121-file verification is enforced by `tooling/v01_glib_product_admission.py`. Upstream advisory RUSTSEC-2024-0429 remains tracked as open pending actual built-product and distribution verification.

Other dependency notices will be generated/validated in CI as the dependency graph is finalized.
