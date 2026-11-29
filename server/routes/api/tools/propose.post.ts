import { getHeader, readBody, setResponseStatus } from "h3";
import { AgentStopped, propose } from "../../../../src/affiliate/service";
import type { ActionType } from "../../../../src/domain";
import { authorize } from "../../../../src/guardrails/auth";
import { getRuntime } from "../../../../src/runtime";

const actions = new Set<ActionType>([
  "sample_send",
  "followup_message",
  "special_commission",
  "reward_challenge",
  "exclusive_collab",
  "extra_sample",
]);

export default defineEventHandler(async (event) => {
  const runtime = getRuntime();
  const auth = authorize(getHeader(event, "authorization"), "execute", {
    read: runtime.config.readToken,
    execute: runtime.config.executeToken,
  });
  if (!auth.ok) {
    setResponseStatus(event, auth.status);
    return { error: auth.error };
  }
  const body = (await readBody(event)) as { actionType?: ActionType; creatorId?: string; draft?: string };
  if (!body?.actionType || !actions.has(body.actionType) || !body.creatorId) {
    setResponseStatus(event, 400);
    return { error: "butuh actionType dan creatorId" };
  }
  try {
    const result = await propose(runtime.service, {
      actionType: body.actionType,
      creatorId: body.creatorId,
      ...(body.draft ? { draft: body.draft } : {}),
    });
    return result;
  } catch (error) {
    const stopped = error instanceof AgentStopped;
    setResponseStatus(event, stopped ? 423 : 400);
    return { error: error instanceof Error ? error.message : "gagal mengajukan" };
  }
});
