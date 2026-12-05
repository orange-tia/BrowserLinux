# Repository Guidelines

## Project Structure

- `entrypoints/` contains the WXT service worker and Chrome pages for the side panel, setup, extension options, per-VM settings, console, and display. The offscreen page in `entrypoints/vm-host/` owns VM runtimes and workers so guests can keep running after their views close.
- `components/` contains shared React UI, with shadcn primitives in `components/ui/`. Theme tokens and Tailwind imports live in `styles/global.css`. Static icons and notices live in `public/`.
- `lib/` holds shared settings, the VM catalog, messaging, and storage. `build/unkernel-assets.ts` packages the SDK, while the extension downloads kernels and their associated Linux images from unkernel releases.
- `desktop/` is the Electron app. It loads the same pages and VM host, and keeps catalogs on disk under Application Support.

## Build and Development

Use Bun and Chrome 137 or later.

- `bun install --frozen-lockfile` installs locked dependencies and prepares WXT types.
- `bun run dev` starts WXT in development mode with live reload.
- `bun run compile` checks TypeScript types.
- `bun run build` creates the unpacked extension in `.output/chrome-mv3`. Load it from `chrome://extensions` with Developer mode enabled.
- `bun run zip` creates a packaged extension archive.
- `bun run desktop:dev` starts the Electron app. `bun run desktop:build` packages a macOS zip and dmg.

## Coding Style

Use two-space indentation and kebab-case filenames, such as `vm-settings.ts`. Use PascalCase for React components and types, and camelCase for functions and variables. Follow the surrounding file's quote and semicolon style. Reuse shadcn components and Tailwind theme tokens for UI changes. Keep VM settings and extension-wide settings in their respective modules.

## Testing

Validation relies on type checks and manual Chrome smoke tests. Run `bun run compile` and `bun run build` before opening a pull request. For boot or lifecycle changes, download a kernel and image in Extension Settings, create a VM, start it, and open its console. Exercise suspend and resume for session changes. Check light and dark themes for UI changes.

## Commits and Pull Requests

Use short, imperative commit subjects with the prefixes used in history, such as `feat: add host resource limits` or `fix: preserve suspended sessions`. In pull requests, summarize the behavior change, list the checks you ran, link relevant issues, and include screenshots for visible UI changes.
