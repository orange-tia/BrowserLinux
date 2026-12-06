# unkernel web desktop (vendored)

The desktop window that opens for a running machine is the unkernel web app
(the UI behind https://unkernel.dev/), vendored from
https://github.com/pithings/unkernel and driven by the BrowserLinux VM host
instead of a same-page kernel.

- Source: `pithings/unkernel` `web/src` (the page) and the SDK source the page
  imports at runtime (`js/core`, `js/web`), copied with their directories
  intact so relative imports keep working.
- License: MIT (`LICENSE-MIT`, the `SPDX-License-Identifier: MIT` headers in
  every file). Upstream kernel code under `js/` keeps its own headers; see
  `THIRD-PARTY.md`. Unused upstream files (`js/node`, the CLI, the bundled
  `unkernel.wasm` copies) are not carried.

## How it runs here

`web/src/sdk.ts` is the page's single seam to the SDK. Upstream it compiled
and booted the kernel in the page; here it is a BrowserLinux patch that keeps
every export the page imports, with `createKernel()` returning a handle that
proxies the running machine over the VM host protocol (`w-term` console,
`display-frame`, PTY sessions, guest `exec`, stats, disk sync and export).
Everything the host owns — data disk, sound, microphone, camera, serial,
Bluetooth, USB, Wayland, guest GL and Vulkan — reports unavailable, and the
page's own availability gates switch those features off.

`web/src/browserlinux-stubs.ts` holds the replacement implementations for the
three files that imported the SDK outside `sdk.ts` (`data-worker.ts`,
`preview-ws.ts`, `media.ts`); the feature flags in the session URL keep them
off.

Two call sites in `web/src/boot.ts` are patched, marked with
`BrowserLinux:` comments: `KW.suspend` suspends on the VM host (the host
saves the session; Resume reloads the page onto it), and `KW.beforeReboot`
syncs the guest's disks and reboots the machine on the host. Everything else
in the page — the window manager, terminals, desktop, launcher, applets,
themes — is upstream, unchanged.

## Updating

Copy a new upstream `web/src` over this directory, then reapply, in order:
the `sdk.ts` bridge (upstream file preserved at `/tmp/unkernel-sdk-upstream.ts`
when this vendor copy was made), the three `browserlinux-stubs.ts` import
patches, and the two `BrowserLinux:` patches in `boot.ts`. Diff the upstream
`sdk.ts` import surface against the bridge's exports first; the page imports
everything from that one module.
