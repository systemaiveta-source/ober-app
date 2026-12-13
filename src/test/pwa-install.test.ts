import { describe, expect, test } from "bun:test";
import { runInNewContext } from "node:vm";
import { readFileSync } from "node:fs";
import { inflateSync } from "node:zlib";
import { INSTALL_CAPTURE_SCRIPT, mayOfferInstall, requestNativeInstall, type InstallPrompt, type InstallState } from "../lib/pwa-install";

describe("native install lifecycle", () => {
  test("captures early events exactly once and clears on appinstalled", () => {
    const listeners: Record<string, ((e: unknown) => void)[]> = {};
    const window: any = { addEventListener: (name: string, fn: (e: unknown) => void) => (listeners[name] ??= []).push(fn), dispatchEvent: () => {} };
    runInNewContext(INSTALL_CAPTURE_SCRIPT, { window, Event });
    runInNewContext(INSTALL_CAPTURE_SCRIPT, { window, Event });
    expect(listeners['beforeinstallprompt']?.length).toBe(1);
    let prevented = false;
    const event = { preventDefault: () => { prevented = true; } };
    listeners['beforeinstallprompt']![0]!(event);
    expect(prevented).toBe(true);
    expect(window.__oberInstall.pending).toBe(event);
    listeners['appinstalled']![0]!({});
    expect(window.__oberInstall.installed).toBe(true);
    expect(window.__oberInstall.pending).toBeNull();
  });
  test("calls prompt synchronously, prevents double use, and does not invent installation", async () => {
    let calls = 0;
    const state: InstallState = { pending: { prompt: () => { calls++; return Promise.resolve(); }, userChoice: Promise.resolve({ outcome: 'accepted' }) } as InstallPrompt, installed: false, busy: false };
    const result = requestNativeInstall(state);
    expect(calls).toBe(1);
    expect(await requestNativeInstall(state)).toBe('unavailable');
    expect(await result).toBe('accepted');
    expect(state.installed).toBe(false);
    expect(state.pending).toBeNull();
  });
  test("dismissal and failure allow a later fresh event", async () => {
    const state: InstallState = { pending: { prompt: () => Promise.reject(new Error('blocked')), userChoice: Promise.resolve({ outcome: 'dismissed' }) } as InstallPrompt, installed: false, busy: false };
    expect(await requestNativeInstall(state)).toBe('unavailable');
    expect(state.busy).toBe(false);
    state.pending = { prompt: () => Promise.resolve(), userChoice: Promise.resolve({ outcome: 'dismissed' }) } as InstallPrompt;
    expect(await requestNativeInstall(state)).toBe('dismissed');
  });
  test("retains a newer browser event while the previous choice settles", async () => {
    let resolveChoice!: (value: { outcome: 'dismissed' }) => void;
    const state: InstallState = { pending: { prompt: () => Promise.resolve(), userChoice: new Promise(resolve => { resolveChoice = resolve; }) } as InstallPrompt, installed: false, busy: false };
    const result = requestNativeInstall(state);
    const next = { prompt: () => Promise.resolve(), userChoice: Promise.resolve({ outcome: 'dismissed' }) } as InstallPrompt;
    state.pending = next;
    resolveChoice({ outcome: 'dismissed' });
    expect(await result).toBe('dismissed');
    expect(state.pending).toBe(next);
    expect(state.busy).toBe(false);
  });
  test("remembers Ahora no for seven days", () => {
    expect(mayOfferInstall(1000, 1001)).toBe(false);
    expect(mayOfferInstall(1000, 1000 + 7 * 86400000)).toBe(true);
    expect(mayOfferInstall(0, 1000)).toBe(true);
  });
});

describe("install assets", () => {
  const manifest = JSON.parse(readFileSync('public/manifest.webmanifest', 'utf8'));
  test("keeps installed identity, scope and launch URL stable", () => {
    expect([manifest.id, manifest.scope, manifest.start_url]).toEqual(['/', '/', '/']);
    expect(manifest.display).toBe('standalone');
  });
  for (const size of [192, 512]) test(`PNG ${size} has valid chunks, checksums and decodable pixels`, () => {
    const icon = manifest.icons.find((i: any) => i.sizes === `${size}x${size}`);
    expect(icon.purpose).toBe('any');
    expect(['image/png', 'image/svg+xml']).toContain(icon.type);
    if (icon.type === 'image/svg+xml') {
      const svg = readFileSync('public' + icon.src, 'utf8');
      expect(svg).toMatch(/<svg\b[^>]*xmlns="http:\/\/www\.w3\.org\/2000\/svg"/);
      expect(svg).toMatch(/viewBox="0 0 512 512"/);
      expect(svg).toMatch(/<path\b/);
    }
    // Keep validating the PNG compatibility assets even when the manifest uses SVG.
    const bytes = readFileSync(icon.type === 'image/png' ? 'public' + icon.src : `public/ober-install-${size}.png`);
    expect(bytes.subarray(0, 8).toString('hex')).toBe('89504e470d0a1a0a');
    expect([bytes.readUInt32BE(16), bytes.readUInt32BE(20)]).toEqual([size, size]);
    const chunks: Buffer[] = [];
    let ended = false;
    for (let offset = 8; offset < bytes.length;) {
      const length = bytes.readUInt32BE(offset);
      const data = bytes.subarray(offset + 4, offset + 8 + length);
      let crc = 0xffffffff;
      for (const byte of data) {
        crc ^= byte;
        for (let bit = 0; bit < 8; bit++) crc = (crc >>> 1) ^ ((crc & 1) ? 0xedb88320 : 0);
      }
      expect((crc ^ 0xffffffff) >>> 0).toBe(bytes.readUInt32BE(offset + 8 + length));
      const type = bytes.toString('ascii', offset + 4, offset + 8);
      if (type === 'IDAT') chunks.push(bytes.subarray(offset + 8, offset + 8 + length));
      if (type === 'IEND') ended = true;
      offset += 12 + length;
    }
    expect(ended).toBe(true);
    expect(inflateSync(Buffer.concat(chunks)).length).toBe(size * (1 + size * 4));
  });
});