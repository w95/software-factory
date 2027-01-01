import { createECDH, createHash, createPrivateKey, generateKeyPairSync, hkdfSync, randomBytes, sign, type KeyObject } from "node:crypto";
import { rootCertificates } from "node:tls";

/**
 * The way out signs as the few hosts for which it adds a test key. Its authority comes from the key that the engine and the way out share
 * already, so both know it and nothing new has to be stored. Only sandboxes that have such a key trust it.
 */
const ORDER = BigInt("0xffffffff00000000ffffffffffffffffbce6faada7179e84f3b9cac2fc632551");
const der = (tag: number, ...parts: Buffer[]): Buffer => {
  const body = Buffer.concat(parts), n = body.length, size = n < 128 ? [n] : n < 256 ? [0x81, n] : [0x82, n >> 8, n & 255];
  return Buffer.concat([Buffer.from([tag, ...size]), body]);
};
const seq = (...p: Buffer[]) => der(0x30, ...p), octets = (b: Buffer) => der(0x04, b), yes = der(0x01, Buffer.from([0xff]));
const oid = (text: string) => { const [a, b, ...rest] = text.split(".").map(Number) as [number, number, ...number[]]; return der(0x06, Buffer.from([a * 40 + b, ...rest.flatMap((n) => { const out = [n & 127]; while ((n = Math.floor(n / 128))) out.unshift((n & 127) | 128); return out; })])); };
const whole = (b: Buffer) => der(0x02, b[0]! & 0x80 ? Buffer.concat([Buffer.from([0]), b]) : b);
const bits = (unused: number, b: Buffer) => der(0x03, Buffer.from([unused]), b);
/** Until 2049 a certificate writes its years with two digits. */
const time = (d: Date) => der(0x17, Buffer.from(`${d.toISOString().replace(/[-:T]/g, "").slice(2, 14)}Z`));
const named = (cn: string) => seq(der(0x31, seq(oid("2.5.4.3"), der(0x0c, Buffer.from(cn)))));
const extension = (id: string, critical: boolean, value: Buffer) => seq(oid(id), ...(critical ? [yes] : []), octets(value));
const pem = (b: Buffer) => `-----BEGIN CERTIFICATE-----\n${b.toString("base64").match(/.{1,64}/g)!.join("\n")}\n-----END CERTIFICATE-----\n`;
/** The last 65 bytes of this form are the point itself. */
const spki = (point: Buffer) => seq(seq(oid("1.2.840.10045.2.1"), oid("1.2.840.10045.3.1.7")), bits(0, point));
const print = (point: Buffer) => createHash("sha1").update(point).digest();
const ISSUER = "Software factory, way out of the sandboxes";

interface Authority { key: KeyObject; point: Buffer; }
function authority(exitKey: string): Authority {
  if (!exitKey) throw new Error("FACTORY_EXIT_KEY is not set");
  const d = BigInt(`0x${Buffer.from(hkdfSync("sha256", exitKey, "", "factory exit authority", 48)).toString("hex")}`) % (ORDER - 1n) + 1n;
  const secret = Buffer.from(d.toString(16).padStart(64, "0"), "hex"), curve = createECDH("prime256v1"); curve.setPrivateKey(secret);
  const point = curve.getPublicKey(), part = (from: number) => point.subarray(from, from + 32).toString("base64url");
  return { point, key: createPrivateKey({ format: "jwk", key: { kty: "EC", crv: "P-256", d: secret.toString("base64url"), x: part(1), y: part(33) } }) };
}
function certificate(ca: Authority, o: { subject: string; point: Buffer; serial: Buffer; from: Date; to: Date; extensions: Buffer[] }): string {
  const how = seq(oid("1.2.840.10045.4.3.2"));
  const body = seq(der(0xa0, whole(Buffer.from([2]))), whole(o.serial), how, named(ISSUER), seq(time(o.from), time(o.to)), named(o.subject), spki(o.point), der(0xa3, seq(...o.extensions,
    extension("2.5.29.14", false, octets(print(o.point))), extension("2.5.29.35", false, seq(der(0x80, print(ca.point)))))));
  return pem(seq(body, how, bits(0, sign("sha256", body, ca.key))));
}
/** Public, and the same authority each time. Only the signature in it differs. */
export function authorityCertificate(exitKey: string): string {
  const ca = authority(exitKey);
  return certificate(ca, { subject: ISSUER, point: ca.point, serial: Buffer.from([1]), from: new Date("2026-01-01T00:00:00Z"), to: new Date("2046-01-01T00:00:00Z"), extensions: [
    extension("2.5.29.19", true, seq(yes, der(0x02, Buffer.from([0])))), extension("2.5.29.15", true, bits(1, Buffer.from([0x06])))] });
}
/** What a program in the sandbox trusts: everybody that Node trusts, and the way out. */
export const trusted = (exitKey: string) => `${rootCertificates.join("\n")}\n${authorityCertificate(exitKey)}`;

const DAY = 86_400_000;
/** Certificates for single hosts, made when they are needed and kept only in memory. */
export function certificates(exitKey: string) {
  const ca = authority(exitKey), made = new Map<string, { key: string; cert: string; to: number }>();
  return (host: string, now = Date.now()): { key: string; cert: string } => {
    const had = made.get(host); if (had && had.to - now > DAY) return had;
    const pair = generateKeyPairSync("ec", { namedCurve: "P-256" }), point = pair.publicKey.export({ type: "spki", format: "der" }).subarray(-65), serial = randomBytes(16); serial[0] = (serial[0]! & 0x3f) | 0x40;
    const to = now + 7 * DAY, cert = certificate(ca, { subject: host.length > 64 ? "a host of the way out" : host, point, serial, from: new Date(now - DAY), to: new Date(to), extensions: [
      extension("2.5.29.19", true, seq()), extension("2.5.29.15", true, bits(7, Buffer.from([0x80]))), extension("2.5.29.37", false, seq(oid("1.3.6.1.5.5.7.3.1"))), extension("2.5.29.17", false, seq(der(0x82, Buffer.from(host))))] });
    const one = { key: pair.privateKey.export({ type: "pkcs8", format: "pem" }) as string, cert, to };
    if (made.size >= 200) made.clear(); made.set(host, one); return one;
  };
}
