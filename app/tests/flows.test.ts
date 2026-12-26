import { describe, expect, test } from "bun:test";
import {
  type AgentFlow,
  buildFlowRunPrompt,
  flowToMermaid,
  starterFlows,
  validateFlow,
} from "@/lib/flows/store";

describe("Agent Flows graph validation & export", () => {
  test("starter flows are valid and produce Mermaid flowcharts", () => {
    for (const flow of starterFlows()) {
      expect(validateFlow(flow)).toEqual([]);
      const mermaid = flowToMermaid(flow);
      expect(mermaid).toContain("flowchart LR");
      expect(mermaid).toContain("trigger([");
    }
  });

  test("detects cycles in handoff edges", () => {
    const cyclic: AgentFlow = {
      id: "cyclic",
      name: "Loop",
      description: "",
      trigger: "manual",
      updatedAt: "2026-12-26T00:00:00.000Z",
      nodes: [
        {
          id: "a",
          label: "Step A",
          botId: null,
          botName: "Bot A",
          instruction: "Do A",
          requiresApproval: false,
        },
        {
          id: "b",
          label: "Step B",
          botId: null,
          botName: "Bot B",
          instruction: "Do B",
          requiresApproval: false,
        },
      ],
      edges: [
        { id: "e1", from: "a", to: "b", condition: "Next" },
        { id: "e2", from: "b", to: "a", condition: "Retry" },
      ],
    };
    const issues = validateFlow(cyclic);
    expect(issues.some((i) => i.code === "cycle")).toBe(true);
  });

  test("detects disconnected nodes and compiles run prompt with approval notes", () => {
    const flow: AgentFlow = {
      id: "f1",
      name: "Launch Flow",
      description: "Ship release notes",
      trigger: "email_received",
      updatedAt: "2026-12-26T00:00:00.000Z",
      nodes: [
        {
          id: "n1",
          label: "Draft notes",
          botId: "bot_1",
          botName: "Writer",
          instruction: "Summarize PRs",
          requiresApproval: true,
        },
        {
          id: "n2",
          label: "Orphan step",
          botId: null,
          botName: "Reviewer",
          instruction: "Check tone",
          requiresApproval: false,
        },
      ],
      edges: [],
    };
    expect(validateFlow(flow).some((i) => i.code === "disconnected")).toBe(true);
    const prompt = buildFlowRunPrompt(flow);
    expect(prompt).toContain('Run Agent Flow: "Launch Flow"');
    expect(prompt).toContain("(ask for human approval first)");
    expect(prompt).toContain("[Writer] Draft notes");
  });
});
