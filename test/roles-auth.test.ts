import { describe, expect, it } from "vitest";
import { authorize } from "../src/guardrails/auth";
import { assertCanApprove, assertCanStart, assertCanStop, RoleDenied } from "../src/lark/roles";
import { commandFromText } from "../src/lark/callback";
import { nextJakartaSlot } from "../src/time";

describe("roles", () => {
  it("lets a specialist approve samples and follow-ups, not scaling", () => {
    expect(() => assertCanApprove("affiliate_specialist", "sample_send")).not.toThrow();
    expect(() => assertCanApprove("affiliate_specialist", "followup_message")).not.toThrow();
    expect(() => assertCanApprove("affiliate_specialist", "special_commission")).toThrow(RoleDenied);
    expect(() => assertCanApprove("affiliate_specialist", "extra_sample")).toThrow(RoleDenied);
    expect(() => assertCanApprove("affiliate_specialist", "reward_challenge")).toThrow(RoleDenied);
    expect(() => assertCanApprove("affiliate_specialist", "exclusive_collab")).toThrow(RoleDenied);
  });

  it("lets manager and owner approve scaling", () => {
    expect(() => assertCanApprove("manager", "special_commission")).not.toThrow();
    expect(() => assertCanApprove("owner", "exclusive_collab")).not.toThrow();
    expect(() => assertCanApprove(null, "sample_send")).toThrow(RoleDenied);
  });

  it("lets any mapped role stop, and only manager or owner start", () => {
    expect(() => assertCanStop("affiliate_specialist")).not.toThrow();
    expect(() => assertCanStop(null)).toThrow(RoleDenied);
    expect(() => assertCanStart("affiliate_specialist")).toThrow(RoleDenied);
    expect(() => assertCanStart("manager")).not.toThrow();
    expect(() => assertCanStart("owner")).not.toThrow();
  });
});

describe("permissions", () => {
  const tokens = { read: "read-token", execute: "exec-token" };

  it("rejects a read token on execute routes and accepts it on reads", () => {
    expect(authorize("Bearer read-token", "read", tokens).ok).toBe(true);
    expect(authorize("Bearer exec-token", "read", tokens).ok).toBe(true);
    const denied = authorize("Bearer read-token", "execute", tokens);
    expect(denied.ok).toBe(false);
    if (!denied.ok) expect(denied.status).toBe(403);
    expect(authorize(undefined, "read", tokens).ok).toBe(false);
    expect(authorize("Bearer read-token", "read", { read: "", execute: "" }).ok).toBe(false);
  });
});

describe("schedule and commands", () => {
  it("fires at 08:00 and 16:00 Asia/Jakarta", () => {
    expect(nextJakartaSlot(new Date("2026-11-29T00:59:00.000Z")).toISOString()).toBe("2026-11-29T01:00:00.000Z");
    expect(nextJakartaSlot(new Date("2026-11-29T01:00:00.000Z")).toISOString()).toBe("2026-11-29T09:00:00.000Z");
    expect(nextJakartaSlot(new Date("2026-11-29T10:00:00.000Z")).toISOString()).toBe("2026-11-30T01:00:00.000Z");
  });

  it("reads the kill switch command out of a Lark mention", () => {
    expect(commandFromText('{"text":"nope"}')).toBeNull();
    expect(commandFromText("<at user_id=\"ou_1\">bot</at> /stop-agent now")).toBe("/stop-agent");
    expect(commandFromText("/resume-rpa")).toBe("/resume-rpa");
  });
});
