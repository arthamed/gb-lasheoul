export const BUTTON_APPROVE = "Setuju & Eksekusi";
export const BUTTON_EDIT = "Edit Draf";
export const BUTTON_REJECT = "Tolak / Eskalasi";

export type CardDecision = "approve" | "edit" | "reject";

function button(label: string, decision: CardDecision, type: string, requestId: string, actionType: string) {
  return {
    tag: "button",
    text: { tag: "plain_text", content: label },
    type,
    width: "fill",
    behaviors: [
      {
        type: "callback",
        value: {
          decision,
          request_id: requestId,
          action_type: actionType,
        },
      },
    ],
  };
}

export function approvalCard(input: { title: string; markdown: string; requestId: string; actionType: string }) {
  const warning = input.markdown.includes("PERINGATAN STOK");
  return {
    schema: "2.0",
    config: { update_multi: true },
    header: {
      title: { tag: "plain_text", content: input.title },
      template: warning ? "red" : "orange",
    },
    body: {
      elements: [
        { tag: "markdown", content: input.markdown },
        button(BUTTON_APPROVE, "approve", "primary", input.requestId, input.actionType),
        button(BUTTON_EDIT, "edit", "default", input.requestId, input.actionType),
        button(BUTTON_REJECT, "reject", "danger", input.requestId, input.actionType),
      ],
    },
  };
}

export function closedCard(markdown: string, template: "green" | "grey" | "red") {
  return {
    schema: "2.0",
    header: {
      title: { tag: "plain_text", content: "Approval selesai" },
      template,
    },
    body: {
      elements: [{ tag: "markdown", content: markdown }],
    },
  };
}

export function cardCallbackResponse(input: {
  toastType: "success" | "info" | "error" | "warning";
  toast: string;
  card?: unknown;
}) {
  const body: Record<string, unknown> = {
    toast: { type: input.toastType, content: input.toast },
  };
  if (input.card) body.card = { type: "raw", data: input.card };
  return body;
}
