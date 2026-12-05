# BrowserLinux

BrowserLinux manages ARM64 Linux virtual machines inside Chrome. Each machine
has its own unkernel worker, settings, and persistent disk. VMs share kernels
and Linux images downloaded into the Chrome profile.

## Powered by unkernel

Unkernel is the runtime behind BrowserLinux, developed by Pooya Parsa and
the unkernel contributors. It compiles the Linux kernel to WebAssembly and
provides the JavaScript SDK for booting guests, accessing their consoles,
and connecting virtual devices. The kernels and Linux images available in
Extension Settings come from unkernel's GitHub releases.
[unkernel on GitHub](https://github.com/pithings/unkernel) · [unkernel.dev](https://unkernel.dev/)

## Build and load

Use Bun and Chrome 137 or later.

```sh
bun install --frozen-lockfile
bun run build
```

1. Open `chrome://extensions` and enable **Developer mode**.
2. Click **Load unpacked** and select `.output/chrome-mv3`.
3. In **Extension Settings → Kernels**, select an unkernel release and
   download its kernel. BrowserLinux verifies the download and reads its
   `distros.json`. [unkernel releases](https://github.com/pithings/unkernel/releases)
4. Open **Images**, select the installed kernel, and download one of its
   images. The kernel and image are stored for offline use.
5. Choose **Create VM**, then select the downloaded kernel and image in **Boot**.

## Desktop app

BrowserLinux also runs as an Electron app, without loading a Chrome extension. The guest runtime is the same unkernel web host, so display, audio, USB, Bluetooth, microphone, and camera stay available.

```sh
bun install --frozen-lockfile
bun run desktop:dev
```

`bun run desktop:build` writes a macOS zip and dmg under `desktop/dist`. The app stores its catalog and settings as JSON files in `~/Library/Application Support/BrowserLinux/data`. Kernels, images, data disks, and suspend snapshots stay in that app's Chromium profile, on disk, separate from Chrome. Use **Reveal Data Folder** in the app menu to open it. Export still writes a `.kwsparse.gz` backup through the system save dialog.

A virtual machine created in the Chrome extension is a different origin. Export its disk from the extension, then import that backup in the desktop app.

The unpacked build runs downloaded WebAssembly kernels with the packaged unkernel SDK.
Chrome Web Store treats downloaded WebAssembly as remotely hosted code.
[Chrome extension code policy](https://developer.chrome.com/docs/extensions/develop/migrate/remote-hosted-code)

`bun run compile` checks types. `bun run zip` packages the Chrome build.

The extension controls share the monochrome Tailwind theme in
`styles/global.css`. The console and guest screen render in color.
One hidden extension page in `entrypoints/vm-host` supervises the workers.

## Manage virtual machines

Open the side panel from the BrowserLinux toolbar button or press **Ctrl+B**.
The side panel lists every machine with its CPU, RAM, and power state.
Each machine displays its image and has controls for starting, powering off,
suspending, resuming, rebooting, and configuring it. Use **Console** for the
guest shell and **Display** for its screen. In **Configure → General**,
**Delete VM** opens a confirmation with the option to back up the data disk first.

**Extension Settings** manages shared kernels and images, the theme, terminal
appearance, console startup, and total resource budget. Four active VMs are
allowed by default. The total vCPU and RAM limits apply to new starts and resumes.
Change an individual machine’s allocation with **Configure**. Open **About**
in Extension settings for the installed version, source, and bundled software.

## VM settings

Select a machine and click **Configure**. Save changes and use **Reboot VM**
to apply its hardware and network settings.

- **Compute** controls vCPU count, RAM, allocation fallback, JIT, boot
  verbosity, and kernel arguments. Chrome reports the host’s logical
  processors and physical RAM. Allocations use those capacities within the
  kernel and browser limits. New VMs start with 1 vCPU and 512 MiB of RAM.
- **General** includes the VM name, guest system details, kernel diagnostics,
  and the option to delete the VM with its disk and saved session.
- **Boot** selects the kernel version, Linux image, and startup mode. Changes
  take effect on a fresh boot. A saved session uses its original kernel and
  image. Downloads assigned to a VM or used by a running or suspended VM are
  protected from deletion.
- **Storage** controls the data disk, which starts at 4 GiB and grows to the
  selected capacity. Check Chrome’s storage quota, sync files, and export
  compressed sparse backups from Storage. Import and reset work while the VM
  is stopped.
- **Network** offers offline mode, Tailscale, FreeWisp, and custom Wisp
  servers. Select **FreeWisp** to use the public relay at `wss://wisp.freewisp.org/`.
  Open a local guest HTTP preview from the same menu. The
  preview displays static pages, links, and assets in a sandboxed frame.
- **Display and Sound & capture** control the framebuffer, resolution,
  virtio GPU, OpenGL, Vulkan, VA-API, audio playback, microphone, and
  camera. New VMs start with the framebuffer and sound playback enabled.
  Graphics acceleration, microphone, and camera start off. Use the device
  access buttons to authorize microphone or camera use in Chrome.
- **Serial ports, USB devices, and Bluetooth** configure the guest
  controllers and attach devices selected in Chrome. When Chrome keeps
  the Bluetooth grant in the picker page, keep that Settings tab open.
- **Session** controls suspension when all VM views close. It can also
  save, resume, or discard a snapshot on demand. A resume restores guest
  memory and running processes.

## Networking with a Tailscale exit node

1. Advertise and approve an exit node in your tailnet. If your device is
   already configured, find its device name or Tailscale IPv4 address in
   [Tailscale Machines](https://login.tailscale.com/admin/machines).
2. In the VM wizard or under **Configure → Network**, select **Tailscale**,
   enter that device under **Exit node**, and save.
3. Select the VM in the side panel. If it is running, click **Reboot**.
   Click **Sign in to Tailscale** when it appears and join the same
   tailnet. If your tailnet requires device approval, approve the device
   name you configured in BrowserLinux. The tailnet must grant it
   [access to the exit node](https://tailscale.com/docs/features/exit-nodes/configure).
4. Once the VM shows the selected exit node, open **Console** and run
   `sudo apt update` on Debian or `sudo apk update` on Alpine to check guest connectivity.

Each VM registers as a separate Tailscale device. VMs can use the same exit
node, and each identity is saved in the local Chrome profile. unkernel relays WireGuard traffic through Tailscale
DERP and sends the guest’s IPv4 traffic and DNS through the selected exit node.
Guest internet access stays blocked if that node is unavailable. Tailscale
mode uses Tailscale’s coordination and relay services.

## Files and sessions

By default, guests keep running in the background while Chrome is open,
even after the side panel, console, and display close. **Poweroff** flushes the
VM’s disk and shuts down the guest. Use **Suspend** to save its memory and
running processes. Saved disks and completed snapshots stay in the Chrome
profile after Chrome exits.

## Contributing

Read the [contributing guide](CONTRIBUTING.md) to get started and the
[code of conduct](CODE_OF_CONDUCT.md) for project discussion guidelines.
For potential vulnerabilities, follow the [security policy](SECURITY.md).

## License

BrowserLinux's original code is [MIT licensed](LICENSE). For bundled software
and source information, see the [third-party notices](THIRD-PARTY.md).
