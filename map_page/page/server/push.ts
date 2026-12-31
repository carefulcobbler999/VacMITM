import { createCipheriv, createECDH, createPrivateKey, hkdfSync, randomBytes, sign, type JsonWebKey } from 'node:crypto';
import { existsSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import type { RobotAlert } from '../shared/api.js';
import { log } from './log.js';
import { UserError } from './vacuum/errors.js';

/*
 * Alerts on phones and computers, also while the page is closed (Web Push).
 * A browser that wants them gives us an address at its maker's push service (Apple, Google, Mozilla or Microsoft) and a key.
 * We encrypt each alert with that key (RFC 8291), so the push service passes it on but can't read it, and sign it with a key of
 * our own (RFC 8292), so nobody else can send to that address. No account is needed for any of it.
 * What we keep is in <dataDir>/alerts.json: our own key, and one entry for each device.
 */

export interface Device { endpoint: string; p256dh: string; auth: string; since: number }
interface Kept { privateKey: string; publicKey: string; devices: Device[] }
export interface Message { title: string; body: string; tag: string }

/** Only the push services of the browsers. Any other address would let a page make this server send requests wherever it likes. */
const SERVICES = [/^web\.push\.apple\.com$/, /\.push\.apple\.com$/, /^fcm\.googleapis\.com$/, /^updates\.push\.services\.mozilla\.com$/, /\.notify\.windows\.com$/];
/** Push services want an address for questions about the sender. This one belongs to nobody on purpose, so it says nothing about who runs this server. */
const CONTACT = 'mailto:nobody@example.com';
const MOST_DEVICES = 20;
const TTL_S = 12 * 60 * 60;
const b64 = (b: Uint8Array) => Buffer.from(b).toString('base64url');
const raw = (s: string) => Buffer.from(s, 'base64url');

/** Checks what a browser sent before it is kept. */
export function deviceOf(v: unknown): Omit<Device, 'since'> {
  const o = (v ?? {}) as { endpoint?: unknown; keys?: { p256dh?: unknown; auth?: unknown } }, { p256dh, auth } = o.keys ?? {};
  let url: URL | null = null;
  try { url = new URL(String(o.endpoint)); } catch { /* refused below */ }
  if (!url || url.protocol !== 'https:' || url.port || url.username || url.href.length > 2048 || !SERVICES.some((s) => s.test(url.hostname))) throw new UserError("This browser's alert service isn't one this server knows");
  if (typeof p256dh !== 'string' || typeof auth !== 'string' || raw(p256dh).length !== 65 || raw(p256dh)[0] !== 4 || raw(auth).length !== 16) throw new UserError("This browser's key for alerts can't be used");
  return { endpoint: url.href, p256dh, auth };
}

/** Encrypts a message for one device: RFC 8291, all in one record. own and salt are only given in tests. */
export function encrypt(text: string, to: Pick<Device, 'p256dh' | 'auth'>, own?: { privateKey: string; salt: string }): Buffer {
  const ecdh = createECDH('prime256v1');
  if (own) ecdh.setPrivateKey(raw(own.privateKey)); else ecdh.generateKeys();
  const mine = ecdh.getPublicKey(), theirs = raw(to.p256dh), salt = own ? raw(own.salt) : randomBytes(16);
  const secret = Buffer.from(hkdfSync('sha256', ecdh.computeSecret(theirs), raw(to.auth), Buffer.concat([Buffer.from('WebPush: info\0'), theirs, mine]), 32));
  const key = Buffer.from(hkdfSync('sha256', secret, salt, 'Content-Encoding: aes128gcm\0', 16)), nonce = Buffer.from(hkdfSync('sha256', secret, salt, 'Content-Encoding: nonce\0', 12));
  const size = Buffer.alloc(4);
  size.writeUInt32BE(4096);
  const c = createCipheriv('aes-128-gcm', key, nonce);
  return Buffer.concat([salt, size, Buffer.from([mine.length]), mine, c.update(Buffer.from(text)), c.update(Buffer.from([2])), c.final(), c.getAuthTag()]);
}

/** Says that a message comes from us: RFC 8292. */
export function signature(endpoint: string, k: Pick<Kept, 'privateKey' | 'publicKey'>, now = Date.now()): string {
  const pub = raw(k.publicKey), jwk: JsonWebKey = { kty: 'EC', crv: 'P-256', d: k.privateKey, x: b64(pub.subarray(1, 33)), y: b64(pub.subarray(33)) };
  const head = b64(Buffer.from('{"typ":"JWT","alg":"ES256"}')), body = b64(Buffer.from(JSON.stringify({ aud: new URL(endpoint).origin, exp: Math.floor(now / 1000) + TTL_S, sub: CONTACT })));
  const proof = sign('sha256', Buffer.from(`${head}.${body}`), { key: createPrivateKey({ key: jwk, format: 'jwk' }), dsaEncoding: 'ieee-p1363' });
  return `vapid t=${head}.${body}.${b64(proof)}, k=${k.publicKey}`;
}

export class Push {
  private data: Kept;

  /** wait: how long until it tries again when a push service doesn't answer. send is only given in tests. */
  constructor(private readonly file: string, private readonly send: typeof fetch = (...a) => fetch(...a), private readonly wait = [30_000, 120_000]) {
    let kept: Kept | null = null;
    if (existsSync(file)) {
      try { kept = JSON.parse(readFileSync(file, 'utf8')) as Kept; } catch (e) {
        log.error(`Could not read ${file}: ${(e as Error).message}. It is kept as alerts.json.broken.`);
        try { renameSync(file, `${file}.broken`); } catch { /* it stays until the next save */ }
      }
    }
    if (!kept?.privateKey || !kept.publicKey || !Array.isArray(kept.devices)) {
      const k = createECDH('prime256v1');
      k.generateKeys();
      const d = k.getPrivateKey();
      kept = { privateKey: b64(Buffer.concat([Buffer.alloc(32 - d.length), d])), publicKey: b64(k.getPublicKey()), devices: [] };   // saved with the first device
    }
    this.data = kept;
  }

  get key(): string { return this.data.publicKey; }
  get count(): number { return this.data.devices.length; }

  private save(): void {
    const tmp = `${this.file}.tmp`;
    writeFileSync(tmp, JSON.stringify(this.data, null, 1), { encoding: 'utf8', mode: 0o600 });
    renameSync(tmp, this.file);
  }

  /** Keeps a device. True when it is a new one. */
  add(v: unknown): boolean {
    const d = deviceOf(v), was = this.data.devices.find((x) => x.endpoint === d.endpoint);
    if (was && was.p256dh === d.p256dh && was.auth === d.auth) return false;
    if (!was && this.count >= MOST_DEVICES) this.data.devices.shift();   // the oldest one makes room
    this.data.devices = [...this.data.devices.filter((x) => x !== was), { ...d, since: was?.since ?? Date.now() }];
    this.save();
    return !was;
  }

  drop(endpoint: string): void {
    const left = this.data.devices.filter((d) => d.endpoint !== endpoint);
    if (left.length === this.count) return;
    this.data.devices = left;
    this.save();
  }

  /** To every device, or only to the one with this address. Resolves to how many took it. */
  async tell(m: Message, urgent: boolean, only?: string): Promise<number> {
    const all = this.data.devices.filter((d) => only === undefined || d.endpoint === only);
    return (await Promise.all(all.map((d) => this.one(d, m, urgent)))).filter(Boolean).length;
  }

  alert(a: RobotAlert): Promise<number> {
    return this.tell({ title: a.title, body: a.body, tag: a.kind }, a.alert);
  }

  private async one(d: Device, m: Message, urgent: boolean): Promise<boolean> {
    const host = new URL(d.endpoint).hostname;   // the whole address is a secret, so it never gets into the log
    for (let i = 0; ; i++) {
      let why: string;
      try {
        const r = await this.send(d.endpoint, {
          method: 'POST', redirect: 'error', signal: AbortSignal.timeout(15_000), body: new Uint8Array(encrypt(JSON.stringify(m), d)),
          headers: { Authorization: signature(d.endpoint, this.data), 'Content-Encoding': 'aes128gcm', 'Content-Type': 'application/octet-stream', TTL: String(TTL_S), Urgency: urgent ? 'high' : 'normal' },
        });
        if (r.ok) return true;
        if (r.status === 404 || r.status === 410) { log.info(`${host}: that device no longer wants alerts`); this.drop(d.endpoint); return false; }
        why = `answered ${r.status} ${(await r.text().catch(() => '')).slice(0, 120)}`;
        if (r.status < 500 && r.status !== 429) { log.warn(`Alert not delivered, ${host} ${why}`); return false; }
      } catch (e) { why = (e as Error).message; }
      const next = this.wait[i];
      if (next === undefined) { log.warn(`Alert not delivered, ${host}: ${why}`); return false; }
      await new Promise((ok) => { setTimeout(ok, next).unref(); });
      if (!this.data.devices.includes(d)) return false;   // turned off in the meantime
    }
  }
}
