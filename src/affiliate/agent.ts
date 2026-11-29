import { AGENT_NAME, isOutboundMessage, type AuditStore, type CreatorRow } from "../domain";
import type { AlertSink } from "../kalodata/sync";
import type { LlmClient } from "../llm/client";
import { jakartaDayStart, formatJakartaDate } from "../time";
import type { StateStore } from "../state";
import { classifyCreator, type Classification } from "./classify";
import { AFFILIATE_SYSTEM_PROMPT, wordingUserMessage } from "./prompt";
import { followupDraft } from "./rules";
import { propose, type ServiceDeps } from "./service";

export class ToolTimeout extends Error {
  constructor(step: string, ms: number) {
    super(`tool timeout ${step} ${ms}ms`);
    this.name = "ToolTimeout";
  }
}

export interface AgentDeps {
  service: ServiceDeps;
  audit: AuditStore;
  state: StateStore;
  llm: LlmClient;
  alert: AlertSink;
  now: () => Date;
  loopCap: number;
  toolTimeoutMs: number;
  dailyTokenBudget: number;
  dailySendCap: number;
}

export interface AgentRunResult {
  proposed: number;
  skipped: number;
  halted: "budget" | "stopped" | null;
}

type Step = "classify" | "read_sku" | "draft" | "propose" | "done" | "budget" | "proposed" | "skipped";

export async function runAffiliateAgent(deps: AgentDeps): Promise<AgentRunResult> {
  const state = await deps.state.read();
  if (state.stopped) return { proposed: 0, skipped: 0, halted: "stopped" };

  const now = deps.now();
  const creators = await deps.service.creators.list();
  let proposed = 0;
  let skipped = 0;
  let halted: AgentRunResult["halted"] = null;

  for (const creator of creators) {
    if (halted) break;
    try {
      const outcome = await runCreatorTask(deps, creator, now);
      if (outcome === "proposed") proposed += 1;
      else if (outcome === "skipped") skipped += 1;
      else if (outcome === "budget") halted = "budget";
    } catch (error) {
      const message = error instanceof Error ? error.message : "task gagal";
      await deps.audit.create({
        requestId: `agent-error:${creator.recordId}:${now.toISOString()}`,
        timestamp: now.toISOString(),
        agent: AGENT_NAME,
        actionText: `task gagal ${creator.nama}`,
        actionType: "guardrail",
        status: "Error",
        logError: message,
      });
    }
  }

  await deps.audit.create({
    requestId: `agent-run:${now.toISOString()}`,
    timestamp: now.toISOString(),
    agent: AGENT_NAME,
    actionText: `agent affiliate: ${proposed} kartu, ${skipped} dilewati`,
    actionType: "sync_job",
    status: halted ? "Error" : "Dieksekusi",
    logError: halted === "budget" ? "batas token harian" : "",
  });

  return { proposed, skipped, halted };
}

async function runCreatorTask(deps: AgentDeps, creator: CreatorRow, now: Date): Promise<"proposed" | "skipped" | "budget" | "none"> {
  let step: Step = "classify";
  let iterations = 0;
  let classification: Classification | null = null;
  let wording = "";

  while (step !== "done") {
    if (iterations >= deps.loopCap) {
      await deps.audit.create({
        requestId: `agent-loopcap:${creator.recordId}:${now.toISOString()}`,
        timestamp: now.toISOString(),
        agent: AGENT_NAME,
        actionText: `loop cap ${deps.loopCap} pada ${creator.nama}`,
        actionType: "guardrail",
        status: "Error",
        logError: `berhenti di langkah ${step}`,
      });
      return "none";
    }
    const current: Step = step;
    iterations += 1;
    const next: Step = await withTimeout(deps.toolTimeoutMs, current, async (): Promise<Step> => {
      if (current === "classify") {
        classification = classifyCreator(creator, now);
        if (!classification.action) return "done";
        if (isOutboundMessage(classification.action) && (await followupAtCap(deps, now))) {
          await deps.audit.create({
            requestId: `agent-cap:${creator.recordId}:${now.toISOString()}`,
            timestamp: now.toISOString(),
            agent: AGENT_NAME,
            actionText: `batas kirim harian, kartu follow-up ${creator.nama} tidak dibuat`,
            actionType: "guardrail",
            status: "Tolak",
          });
          return "done";
        }
        return "read_sku";
      }
      if (current === "read_sku") {
        if (creator.skuSampel) await deps.service.skus.getBySku(creator.skuSampel);
        return classification?.needsWording ? "draft" : "propose";
      }
      if (current === "draft") {
        const gate = await consumeWording(deps, creator, classification, now);
        if (gate.halted) return "budget";
        wording = gate.text;
        return "propose";
      }
      if (!classification?.action) return "done";
      const result = await propose(deps.service, {
        actionType: classification.action,
        creatorId: creator.recordId,
        draft: draftFor(creator, classification, wording),
        requestId: requestIdFor(creator.recordId, classification),
      });
      return result.skipped ? "skipped" : "proposed";
    });
    if (next === "budget") return "budget";
    if (next === "proposed") return "proposed";
    if (next === "skipped") return "skipped";
    step = next;
  }
  return "none";
}

function draftFor(creator: CreatorRow, classification: Classification, wording: string): string {
  if (classification.status === "stop" || classification.status === "scale") {
    const decision = classification.stopScale;
    const ratio = decision?.ratio ?? "-";
    const verdict = classification.status === "stop" ? "Stop" : "Scale";
    const codeLine = `Keputusan kode: ${verdict}, rasio ${ratio}, GMV ${creator.gmv ?? "-"}, biaya sampel ${creator.biayaSampel ?? "-"}, umur ${decision?.windowDays ?? "-"} hari.`;
    return `${codeLine}\nAlasan: ${wording || decision?.reason || verdict}`;
  }
  if (classification.status === "prospect") {
    return (
      wording ||
      `Halo ${creator.nama}, kami dari LASHEOUL, bulu mata tanpa lem. Kalau berkenan kolaborasi, balas chat ini ya. Terima kasih.`
    );
  }
  if (wording) return wording;
  if (classification.followupSlot) return followupDraft(creator, classification.followupSlot);
  return `Halo ${creator.nama}, mau konfirmasi kerja sama LASHEOUL: live atau konten video? Terima kasih.`;
}

function requestIdFor(id: string, classification: Classification): string {
  if (classification.followupSlot) return `followup:${id}:${classification.followupSlot}`;
  if (classification.status === "prospect") return `reachout:${id}`;
  if (classification.status === "awaiting_reply") return `followup:${id}:awaiting`;
  if (classification.action === "sample_send") return `sample:${id}`;
  if (classification.status === "scale") return `scale:${id}`;
  return `stop:${id}`;
}

async function consumeWording(
  deps: AgentDeps,
  creator: CreatorRow,
  classification: Classification | null,
  now: Date,
): Promise<{ text: string; halted: boolean }> {
  const day = formatJakartaDate(now);
  const snap = await deps.state.read();
  const used = snap.tokens.day === day ? snap.tokens.used : 0;
  const alreadyHalted = snap.tokens.day === day && snap.tokens.halted;
  if (alreadyHalted || used >= deps.dailyTokenBudget) {
    await haltForBudget(deps, day, used);
    return { text: "", halted: true };
  }
  try {
    const result = await deps.llm.complete({
      system: AFFILIATE_SYSTEM_PROMPT,
      user: wordingUserMessage({
        task: classification?.status === "stop" || classification?.status === "scale" ? "alasan_singkat" : "draf_followup",
        kind: classification?.status ?? "unknown",
        facts: {
          creator: creator.nama,
          sku: creator.skuSampel || null,
          keputusan_kode: classification?.stopScale?.treatment ?? null,
          rasio: classification?.stopScale?.ratio ?? null,
          gmv: creator.gmv,
          biaya_sampel: creator.biayaSampel,
          umur_hari: classification?.stopScale?.windowDays ?? null,
        },
      }),
      maxTokens: 180,
    });
    const spent = result.promptTokens + result.completionTokens;
    const after = await deps.state.addTokens(day, spent);
    const text = result.text.replace(/\s+/g, " ").trim().slice(0, 500);
    if (after.tokens.used > deps.dailyTokenBudget) await haltForBudget(deps, day, after.tokens.used);
    return { text, halted: false };
  } catch (error) {
    if (error instanceof ToolTimeout) throw error;
    return { text: "", halted: false };
  }
}

async function haltForBudget(deps: AgentDeps, day: string, used: number): Promise<void> {
  const snap = await deps.state.read();
  if (snap.tokens.day === day && snap.tokens.halted) return;
  await deps.state.markTokenHalt(day);
  const text = [
    "[OpenBot] Agent affiliate berhenti: batas token harian terlewati.",
    `Terpakai ${used} dari ${deps.dailyTokenBudget}.`,
    "Tidak ada draf atau kartu baru sampai hari Jakarta berganti, atau naikkan AGENT_DAILY_TOKEN_BUDGET.",
  ].join("\n");
  await deps.alert.send(text);
  await deps.audit.create({
    requestId: `agent-budget:${day}`,
    timestamp: deps.now().toISOString(),
    agent: AGENT_NAME,
    actionText: "batas token harian",
    actionType: "guardrail",
    status: "Error",
    logError: text,
  });
}

async function followupAtCap(deps: AgentDeps, now: Date): Promise<boolean> {
  const start = jakartaDayStart(now).getTime();
  const rows = await deps.audit.list();
  const queued = rows.filter(
    (row) =>
      isOutboundMessage(row.actionType) &&
      (row.status === "Dieksekusi" || row.status === "Menunggu") &&
      Date.parse(row.timestamp) >= start,
  ).length;
  return queued >= deps.dailySendCap;
}

function withTimeout<T>(ms: number, step: string, work: () => Promise<T>): Promise<T> {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new ToolTimeout(step, ms)), ms);
    work().then(
      (value) => {
        clearTimeout(timer);
        resolve(value);
      },
      (error: unknown) => {
        clearTimeout(timer);
        reject(error);
      },
    );
  });
}
