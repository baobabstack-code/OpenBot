import { z } from "zod";

export const FlowTriggerSchema = z.enum([
  "manual",
  "schedule",
  "email_received",
  "meeting_ended",
]);

export type FlowTrigger = z.infer<typeof FlowTriggerSchema>;

export const FlowNodeSchema = z.object({
  id: z.string().min(1),
  label: z.string().min(1),
  botId: z.string().nullable(),
  botName: z.string().min(1),
  instruction: z.string(),
  requiresApproval: z.boolean().default(false),
});

export type FlowNode = z.infer<typeof FlowNodeSchema>;

export const FlowEdgeSchema = z.object({
  id: z.string().min(1),
  from: z.string().min(1),
  to: z.string().min(1),
  condition: z.string().default("On completion"),
});

export type FlowEdge = z.infer<typeof FlowEdgeSchema>;

export const AgentFlowSchema = z.object({
  id: z.string().min(1),
  name: z.string().min(1),
  description: z.string().default(""),
  trigger: FlowTriggerSchema.default("manual"),
  nodes: z.array(FlowNodeSchema),
  edges: z.array(FlowEdgeSchema),
  updatedAt: z.string(),
});

export type AgentFlow = z.infer<typeof AgentFlowSchema>;

const FlowListSchema = z.array(AgentFlowSchema);

const STORAGE_PREFIX = "openbot.agent-flows.v1";

export const TRIGGER_LABELS: Record<FlowTrigger, string> = {
  manual: "Manual run",
  schedule: "Scheduled routine",
  email_received: "Baobab Mail inbound",
  meeting_ended: "After team meeting",
};

export function starterFlows(): AgentFlow[] {
  const now = new Date().toISOString();
  return [
    {
      id: "flow-research-draft-review",
      name: "Research → Draft → Review",
      description:
        "Gather context, draft a polished deliverable, then review before sending.",
      trigger: "manual",
      updatedAt: now,
      nodes: [
        {
          id: "n1",
          label: "Gather research",
          botId: null,
          botName: "Researcher Bot",
          instruction:
            "Collect key facts, links, and prior memory on the requested topic.",
          requiresApproval: false,
        },
        {
          id: "n2",
          label: "Write deliverable",
          botId: null,
          botName: "Writer Bot",
          instruction:
            "Turn the research notes into a clear brief or artifact draft.",
          requiresApproval: false,
        },
        {
          id: "n3",
          label: "Quality & policy check",
          botId: null,
          botName: "Reviewer Bot",
          instruction:
            "Verify accuracy, tone, and policy compliance before human sign-off.",
          requiresApproval: true,
        },
      ],
      edges: [
        { id: "e1", from: "n1", to: "n2", condition: "Research brief ready" },
        { id: "e2", from: "n2", to: "n3", condition: "Draft complete" },
      ],
    },
    {
      id: "flow-inbound-mail-triage",
      name: "Agentic Mail Triage",
      description:
        "Classify incoming Baobab Mail threads, draft a reply, and escalate urgent tickets.",
      trigger: "email_received",
      updatedAt: now,
      nodes: [
        {
          id: "m1",
          label: "Classify & summarize",
          botId: null,
          botName: "Inbox Triage Bot",
          instruction:
            "Extract sender intent, urgency, and account context from the inbound email.",
          requiresApproval: false,
        },
        {
          id: "m2",
          label: "Draft Baobab Mail reply",
          botId: null,
          botName: "Support Bot",
          instruction:
            "Compose a concise response and pause for human approval before sending.",
          requiresApproval: true,
        },
      ],
      edges: [
        { id: "em1", from: "m1", to: "m2", condition: "Reply needed" },
      ],
    },
    {
      id: "flow-meeting-followup",
      name: "Meeting Notes → Action Items",
      description:
        "Turn a team meeting summary into tracked follow-ups and a stakeholder email.",
      trigger: "meeting_ended",
      updatedAt: now,
      nodes: [
        {
          id: "mt1",
          label: "Extract decisions",
          botId: null,
          botName: "Chief of Staff",
          instruction:
            "Pull action items, owners, and deadlines from the meeting notes.",
          requiresApproval: false,
        },
        {
          id: "mt2",
          label: "Send recap email",
          botId: null,
          botName: "Comms Bot",
          instruction:
            "Send the recap to attendees via Baobab Mail after approval.",
          requiresApproval: true,
        },
      ],
      edges: [
        { id: "emt1", from: "mt1", to: "mt2", condition: "Actions extracted" },
      ],
    },
  ];
}

function storageKey(orgId: string | undefined): string {
  return `${STORAGE_PREFIX}:${orgId ?? "default"}`;
}

export function loadFlows(orgId?: string): AgentFlow[] {
  if (typeof window === "undefined") return starterFlows();
  try {
    const raw = window.localStorage.getItem(storageKey(orgId));
    if (!raw) return starterFlows();
    const parsed = FlowListSchema.safeParse(JSON.parse(raw));
    if (parsed.success && parsed.data.length > 0) return parsed.data;
    return starterFlows();
  } catch {
    return starterFlows();
  }
}

export function saveFlows(flows: AgentFlow[], orgId?: string): void {
  if (typeof window === "undefined") return;
  try {
    window.localStorage.setItem(storageKey(orgId), JSON.stringify(flows));
  } catch {
    // Ignore storage quota errors in private browsing.
  }
}

export interface FlowValidationIssue {
  code: "empty" | "cycle" | "dangling_edge" | "disconnected";
  message: string;
}

/**
 * Validates a flow graph for execution safety: checks for empty graphs,
 * dangling edges, cycles (DFS), and unreachable nodes.
 */
export function validateFlow(flow: AgentFlow): FlowValidationIssue[] {
  const issues: FlowValidationIssue[] = [];
  if (flow.nodes.length === 0) {
    issues.push({
      code: "empty",
      message: "Add at least one Bot step before running this flow.",
    });
    return issues;
  }

  const nodeIds = new Set(flow.nodes.map((n) => n.id));
  const adjacency = new Map<string, string[]>();
  const inDegree = new Map<string, number>();
  for (const id of nodeIds) {
    adjacency.set(id, []);
    inDegree.set(id, 0);
  }

  for (const edge of flow.edges) {
    if (!nodeIds.has(edge.from) || !nodeIds.has(edge.to)) {
      issues.push({
        code: "dangling_edge",
        message: `Handoff "${edge.condition}" references a missing step.`,
      });
      continue;
    }
    adjacency.get(edge.from)?.push(edge.to);
    inDegree.set(edge.to, (inDegree.get(edge.to) ?? 0) + 1);
  }

  // Detect cycles via 3-color DFS
  const color = new Map<string, 0 | 1 | 2>();
  let hasCycle = false;
  const dfs = (id: string) => {
    color.set(id, 1);
    for (const next of adjacency.get(id) ?? []) {
      const state = color.get(next) ?? 0;
      if (state === 1) {
        hasCycle = true;
        return;
      }
      if (state === 0) dfs(next);
    }
    color.set(id, 2);
  };
  for (const id of nodeIds) {
    if ((color.get(id) ?? 0) === 0) dfs(id);
  }
  if (hasCycle) {
    issues.push({
      code: "cycle",
      message: "This flow contains a cycle. Remove circular handoffs so it can finish.",
    });
  }

  if (flow.nodes.length > 1) {
    const connected = new Set<string>();
    for (const edge of flow.edges) {
      if (nodeIds.has(edge.from) && nodeIds.has(edge.to)) {
        connected.add(edge.from);
        connected.add(edge.to);
      }
    }
    const isolated = flow.nodes.filter((n) => !connected.has(n.id));
    if (isolated.length > 0) {
      issues.push({
        code: "disconnected",
        message: `Step${isolated.length > 1 ? "s" : ""} not connected by a handoff: ${isolated.map((n) => n.label).join(", ")}.`,
      });
    }
  }

  return issues;
}

function escapeMermaid(text: string): string {
  return text.replace(/"/g, "'").replace(/[\r\n]+/g, " ");
}

/** Exports an AgentFlow into a Mermaid `flowchart LR` definition. */
export function flowToMermaid(flow: AgentFlow): string {
  const lines: string[] = [
    "flowchart LR",
    `  trigger(["Trigger: ${escapeMermaid(TRIGGER_LABELS[flow.trigger])}"])`,
  ];

  const incoming = new Set(flow.edges.map((e) => e.to));
  for (const node of flow.nodes) {
    const gate = node.requiresApproval ? " [Approval]" : "";
    lines.push(
      `  ${node.id}["${escapeMermaid(node.label)} — ${escapeMermaid(node.botName)}${gate}"]`,
    );
  }

  for (const node of flow.nodes) {
    if (!incoming.has(node.id)) {
      lines.push(`  trigger --> ${node.id}`);
    }
  }

  for (const edge of flow.edges) {
    const label = edge.condition.trim();
    if (label) {
      lines.push(`  ${edge.from} -->|"${escapeMermaid(label)}"| ${edge.to}`);
    } else {
      lines.push(`  ${edge.from} --> ${edge.to}`);
    }
  }

  return lines.join("\n");
}

/** Compiles a flow into a clear multi-Bot orchestration prompt for OpenBot chat. */
export function buildFlowRunPrompt(flow: AgentFlow): string {
  const lines: string[] = [
    `Run Agent Flow: "${flow.name}"`,
    `Trigger: ${TRIGGER_LABELS[flow.trigger]}`,
  ];
  if (flow.description.trim()) {
    lines.push(`Goal: ${flow.description.trim()}`);
  }
  lines.push("", "Steps:");
  flow.nodes.forEach((node, index) => {
    const approval = node.requiresApproval ? " (ask for human approval first)" : "";
    lines.push(
      `${index + 1}. [${node.botName}] ${node.label}${approval}: ${node.instruction || "Complete this step and pass results forward."}`,
    );
  });
  if (flow.edges.length > 0) {
    lines.push("", "Handoffs:");
    const byId = new Map(flow.nodes.map((n) => [n.id, n.label]));
    for (const edge of flow.edges) {
      lines.push(
        `- ${byId.get(edge.from) ?? edge.from} -> ${byId.get(edge.to) ?? edge.to} (${edge.condition})`,
      );
    }
  }
  return lines.join("\n");
}
