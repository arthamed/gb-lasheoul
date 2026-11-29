import { createCipheriv, createHash, randomBytes } from "node:crypto";
import { describe, expect, it } from "vitest";
import { decryptLark, larkSignature, verifyLarkSignature } from "../src/lark/signature";

function encrypt(key: string, plain: string): string {
  const aesKey = createHash("sha256").update(key).digest();
  const iv = randomBytes(16);
  const cipher = createCipheriv("aes-256-cbc", aesKey, iv);
  return Buffer.concat([iv, cipher.update(plain, "utf8"), cipher.final()]).toString("base64");
}

describe("Lark signature", () => {
  const now = new Date("2026-11-29T04:00:00.000Z");
  const timestamp = String(Math.floor(now.getTime() / 1000));
  const body = JSON.stringify({ hello: "lasheoul" });

  it("accepts a fresh signature and rejects tampering and skew", () => {
    const signature = larkSignature(timestamp, "nonce", "encrypt-key", body);
    expect(
      verifyLarkSignature({
        timestamp,
        nonce: "nonce",
        encryptKey: "encrypt-key",
        rawBody: body,
        signature,
        now,
      }),
    ).toBe(true);
    expect(
      verifyLarkSignature({
        timestamp,
        nonce: "nonce",
        encryptKey: "encrypt-key",
        rawBody: body + " ",
        signature,
        now,
      }),
    ).toBe(false);
    expect(
      verifyLarkSignature({
        timestamp: String(Math.floor(now.getTime() / 1000) - 600),
        nonce: "nonce",
        encryptKey: "encrypt-key",
        rawBody: body,
        signature: larkSignature(String(Math.floor(now.getTime() / 1000) - 600), "nonce", "encrypt-key", body),
        now,
      }),
    ).toBe(false);
  });

  it("round-trips encrypted event bodies", () => {
    const plain = JSON.stringify({ token: "abc", challenge: "xyz" });
    expect(decryptLark("encrypt-key", encrypt("encrypt-key", plain))).toBe(plain);
  });
});
