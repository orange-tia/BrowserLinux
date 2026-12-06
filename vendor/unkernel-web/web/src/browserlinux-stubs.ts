// SPDX-License-Identifier: MIT
// Copyright (C) 2026 Orange Tia
// BrowserLinux bridge stubs. The vendored page runs its Linux machine on the
// BrowserLinux VM host, not in this page, so the page-side kernel services
// these functions backed are host-owned (disks, media devices, the guest
// preview's socket relay) and the features they enabled stay off. Each export
// replaces one import from the SDK source (js/) that the VM host provides.
//
// Patched imports (documented in vendor/unkernel-web/README.md):
//   data-worker.ts  js/web/disk.ts        → the host owns the data disk
//   preview-ws.ts   js/core/ws.ts         → the host proxies guest HTTP itself
//   media.ts        js/web/user-media.ts  → the host owns microphone and camera

export const DATA_DISK_NAME = "kwdata";

export class DataDiskSpaceError extends Error {}

export async function clearMovedDataDisk(): Promise<void> {
	throw new Error('The data disk belongs to the BrowserLinux VM host.');
}

export async function importDataDisk(): Promise<never> {
	throw new Error('The data disk belongs to the BrowserLinux VM host.');
}

export async function migrateDataDisk(): Promise<never> {
	throw new Error('The data disk belongs to the BrowserLinux VM host.');
}

export function websocketOver(): never {
	throw new Error('Guest WebSockets are not proxied in BrowserLinux.');
}

export interface GuestWebSocket {
	send(data: string | Uint8Array): void;
	close(code?: number, reason?: string): void;
}

export async function requestUserMedia(): Promise<never> {
	throw new Error('Microphone and camera belong to the BrowserLinux VM host.');
}

export function stopUserMedia(): void {}

export async function dataDiskInfo(): Promise<{ backend: "opfs"; exists: boolean; complete: boolean }> {
	return { backend: "opfs", exists: false, complete: false };
}

export async function fenceDataDisk(): Promise<void> {
	throw new Error("The data disk belongs to the BrowserLinux VM host.");
}

export async function openDataDisk(): Promise<never> {
	throw new Error("The data disk belongs to the BrowserLinux VM host.");
}

export async function resetDataDisk(): Promise<never> {
	throw new Error("The data disk belongs to the BrowserLinux VM host.");
}

export async function openDistroDisk(): Promise<never> {
	throw new Error("Distro images are attached by the BrowserLinux VM host.");
}
