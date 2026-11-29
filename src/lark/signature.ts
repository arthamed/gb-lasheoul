import { createDecipheriv, createHash, timingSafeEqual } from "node:crypto";

const MAX_SKEW_MS = 5 * 60 * 1000;

export function larkSignature(timestamp: string, nonce: string, encryptKey: string, rawBody: string): string {
  return createHash("sha256").update(`${timestamp}${nonce}${encryptKey}`).update(rawBody).digest("hex");
}

export function verifyLarkSignature(input: {
  timestamp: string;
  nonce: string;
  encryptKey: string;
  rawBody: string;
  signature: string;
  now?: Date;
}): boolean {
  if (!input.encryptKey || !input.signature || !input.timestamp || !input.nonce) return false;
  const ts = Number(input.timestamp);
  if (!Number.isFinite(ts)) return false;
  const millis = input.timestamp.length > 10 ? ts : ts * 1000;
  const now = (input.now ?? new Date()).getTime();
  if (Math.abs(now - millis) > MAX_SKEW_MS) return false;
  const expected = larkSignature(input.timestamp, input.nonce, input.encryptKey, input.rawBody);
  const a = Buffer.from(expected);
  const b = Buffer.from(input.signature);
  if (a.length !== b.length) return false;
  return timingSafeEqual(a, b);
}

export function tokensMatch(expected: string, received: string | undefined): boolean {
  if (!expected || !received) return false;
  const a = Buffer.from(expected);
  const b = Buffer.from(received);
  if (a.length !== b.length) return false;
  return timingSafeEqual(a, b);
}

/** AES-256-CBC. Key is SHA-256(encrypt_key). IV is the first 16 bytes of the ciphertext. */
export function decryptLark(encryptKey: string, base64Cipher: string): string {
  const key = createHash("sha256").update(encryptKey).digest();
  const buf = Buffer.from(base64Cipher, "base64");
  const iv = buf.subarray(0, 16);
  const data = buf.subarray(16);
  const decipher = createDecipheriv("aes-256-cbc", key, iv);
  return Buffer.concat([decipher.update(data), decipher.final()]).toString("utf8");
}
