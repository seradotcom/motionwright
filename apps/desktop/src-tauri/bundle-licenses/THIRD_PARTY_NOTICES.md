# Third-party notices

Motionwright is AGPL-3.0-or-later. Dependencies remain subject to their own licenses.

## Semwright

Motionwright consumes the public Semwright source repository at an exact revision recorded in `SOURCE_LOCK.json`. At the observed revision, Semwright declares MIT OR Apache-2.0 licensing. Motionwright does not copy or relicense Semwright source in this repository.

## Impeccable

Development-only design guidance may use `pbakaus/impeccable` under its Apache-2.0 license. That tooling is not a Motionwright runtime dependency or part of the distributed application. Original third-party licensing remains applicable to any reused material.

## Tauri and gtk-rs

The Desktop lock selects the crates.io GLib 0.22.11 release (MIT). The retained Tauri
2.13.0 and Tauri dialog plugin 2.8.4 each declare Apache-2.0 OR MIT. The vendored
copies preserve the upstream license and copyright files. The Tauri changes retain
Motionwright's IPC diagnostic protections. The dialog manifest changes its rfd
dependency to 0.18 to use the same GTK3 bindings as Tauri.

The historical GLib 0.18.5 MIT notices, upstream archive and two-line FFI backport
source remain available for prior candidates. RUSTSEC-2024-0429 remains open for
installed-product review.

Other dependency notices will be generated/validated in CI as the dependency graph is finalized.
