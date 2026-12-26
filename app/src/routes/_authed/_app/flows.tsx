import { useQuery } from "@tanstack/react-query";
import { createFileRoute, useNavigate } from "@tanstack/react-router";
import * as React from "react";
import { FlowCanvas } from "@/components/flows/flow-canvas";
import {
  IconCopy,
  IconGitBranch,
  IconLock,
  IconPlayerPlay,
  IconPlus,
  IconTrash,
} from "@/components/icons";
import { PageShell } from "@/components/layout/page-shell";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Switch } from "@/components/ui/switch";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { Textarea } from "@/components/ui/textarea";
import { agentListQueryOptions } from "@/lib/agents/queries";
import { currentUserQueryOptions } from "@/lib/auth/queries";
import { hasOrganizationPermission } from "@/lib/auth/roles";
import { deploymentCapabilitiesQueryOptions } from "@/lib/deployment/queries";
import {
  type AgentFlow,
  buildFlowRunPrompt,
  type FlowNode,
  type FlowTrigger,
  flowToMermaid,
  loadFlows,
  saveFlows,
  TRIGGER_LABELS,
  validateFlow,
} from "@/lib/flows/store";
import { useCurrentOrganizationId } from "@/lib/organizations/current";

export const Route = createFileRoute("/_authed/_app/flows")({
  component: FlowsPage,
});

function FlowsPage() {
  const navigate = useNavigate();
  const orgId = useCurrentOrganizationId();
  const { data: user } = useQuery(currentUserQueryOptions());
  const { data: capabilities } = useQuery(deploymentCapabilitiesQueryOptions());
  const { data: agents = [] } = useQuery(agentListQueryOptions());

  const personal = capabilities?.edition === "personal";
  const canManage = hasOrganizationPermission(user?.role, "flows.manage", {
    personal,
  });
  const canRun = hasOrganizationPermission(user?.role, "flows.run", {
    personal,
  });

  const [flows, setFlows] = React.useState<AgentFlow[]>(() => loadFlows(orgId));
  const [activeFlowId, setActiveFlowId] = React.useState<string>(
    () => flows[0]?.id ?? "",
  );
  const [selectedNodeId, setSelectedNodeId] = React.useState<string | null>(
    () => flows[0]?.nodes[0]?.id ?? null,
  );
  const [edgeFrom, setEdgeFrom] = React.useState<string>("");
  const [edgeTo, setEdgeTo] = React.useState<string>("");
  const [edgeCondition, setEdgeCondition] = React.useState("On completion");
  const [copiedMermaid, setCopiedMermaid] = React.useState(false);

  React.useEffect(() => {
    const loaded = loadFlows(orgId);
    setFlows(loaded);
    setActiveFlowId(loaded[0]?.id ?? "");
    setSelectedNodeId(loaded[0]?.nodes[0]?.id ?? null);
  }, [orgId]);

  const activeFlow =
    flows.find((f) => f.id === activeFlowId) ?? flows[0] ?? null;

  const commitFlows = (next: AgentFlow[]) => {
    setFlows(next);
    saveFlows(next, orgId);
  };

  const updateActiveFlow = (updater: (flow: AgentFlow) => AgentFlow) => {
    if (!activeFlow || !canManage) return;
    const next = flows.map((f) =>
      f.id === activeFlow.id
        ? { ...updater(f), updatedAt: new Date().toISOString() }
        : f,
    );
    commitFlows(next);
  };

  const handleCreateFlow = () => {
    if (!canManage) return;
    const firstBot = agents[0];
    const id = `flow-${Date.now()}`;
    const nodeId = `n-${Date.now()}`;
    const created: AgentFlow = {
      id,
      name: "New Agent Flow",
      description: "Coordinate multiple Bots in sequence.",
      trigger: "manual",
      updatedAt: new Date().toISOString(),
      nodes: [
        {
          id: nodeId,
          label: "First step",
          botId: firstBot?.id ?? null,
          botName: firstBot?.name ?? "Default Bot",
          instruction: "Analyze the request and produce a structured handoff.",
          requiresApproval: false,
        },
      ],
      edges: [],
    };
    commitFlows([created, ...flows]);
    setActiveFlowId(id);
    setSelectedNodeId(nodeId);
  };

  const handleDeleteFlow = (id: string) => {
    if (!canManage) return;
    const remaining = flows.filter((f) => f.id !== id);
    commitFlows(remaining);
    if (activeFlowId === id) {
      setActiveFlowId(remaining[0]?.id ?? "");
      setSelectedNodeId(remaining[0]?.nodes[0]?.id ?? null);
    }
  };

  const handleAddStep = () => {
    if (!activeFlow || !canManage) return;
    const bot = agents[activeFlow.nodes.length % Math.max(agents.length, 1)];
    const newNodeId = `n-${Date.now()}`;
    const prevNode = activeFlow.nodes[activeFlow.nodes.length - 1];
    updateActiveFlow((flow) => ({
      ...flow,
      nodes: [
        ...flow.nodes,
        {
          id: newNodeId,
          label: `Step ${flow.nodes.length + 1}`,
          botId: bot?.id ?? null,
          botName: bot?.name ?? "Assistant Bot",
          instruction: "Process the previous handoff and continue.",
          requiresApproval: false,
        },
      ],
      edges: prevNode
        ? [
            ...flow.edges,
            {
              id: `e-${Date.now()}`,
              from: prevNode.id,
              to: newNodeId,
              condition: "On completion",
            },
          ]
        : flow.edges,
    }));
    setSelectedNodeId(newNodeId);
  };

  const handleUpdateNode = (
    nodeId: string,
    patch: Partial<Omit<FlowNode, "id">>,
  ) => {
    updateActiveFlow((flow) => ({
      ...flow,
      nodes: flow.nodes.map((n) =>
        n.id === nodeId ? { ...n, ...patch } : n,
      ),
    }));
  };

  const handleRemoveNode = (nodeId: string) => {
    if (!activeFlow || !canManage) return;
    updateActiveFlow((flow) => ({
      ...flow,
      nodes: flow.nodes.filter((n) => n.id !== nodeId),
      edges: flow.edges.filter((e) => e.from !== nodeId && e.to !== nodeId),
    }));
    if (selectedNodeId === nodeId) {
      setSelectedNodeId(
        activeFlow.nodes.find((n) => n.id !== nodeId)?.id ?? null,
      );
    }
  };

  const handleAddEdge = (e: React.FormEvent) => {
    e.preventDefault();
    if (!activeFlow || !canManage || !edgeFrom || !edgeTo || edgeFrom === edgeTo)
      return;
    updateActiveFlow((flow) => ({
      ...flow,
      edges: [
        ...flow.edges,
        {
          id: `e-${Date.now()}`,
          from: edgeFrom,
          to: edgeTo,
          condition: edgeCondition.trim() || "On completion",
        },
      ],
    }));
    setEdgeCondition("On completion");
  };

  const handleRunFlow = () => {
    if (!activeFlow || !canRun) return;
    const prompt = buildFlowRunPrompt(activeFlow);
    void navigate({
      to: "/",
      search: { ask: prompt } as never,
    });
  };

  const issues = activeFlow ? validateFlow(activeFlow) : [];
  const selectedNode =
    activeFlow?.nodes.find((n) => n.id === selectedNodeId) ??
    activeFlow?.nodes[0] ??
    null;
  const mermaid = activeFlow ? flowToMermaid(activeFlow) : "";

  return (
    <PageShell
      width="wide"
      title="Agent Flows"
      description="Visually orchestrate multi-Bot handoffs, approval gates, and triggers across your workspace."
      action={
        canManage ? (
          <Button type="button" size="sm" onClick={handleCreateFlow}>
            <IconPlus className="size-4" />
            New flow
          </Button>
        ) : (
          <Badge variant="secondary" className="gap-1.5">
            <IconLock className="size-3.5" />
            Read-only (Admin to edit)
          </Badge>
        )
      }
    >
      <div className="grid gap-6 lg:grid-cols-[260px_1fr]">
        <Card>
          <CardHeader className="p-4 pb-2">
            <CardTitle className="text-sm">Workspace flows</CardTitle>
            <CardDescription className="text-xs">
              {flows.length} configured
            </CardDescription>
          </CardHeader>
          <CardContent className="flex flex-col gap-1.5 p-3 pt-1">
            {flows.map((flow) => {
              const isActive = flow.id === activeFlow?.id;
              return (
                <div
                  key={flow.id}
                  className="flex items-center justify-between gap-1"
                >
                  <Button
                    type="button"
                    variant={isActive ? "secondary" : "ghost"}
                    size="sm"
                    className="flex-1 justify-start truncate"
                    onClick={() => {
                      setActiveFlowId(flow.id);
                      setSelectedNodeId(flow.nodes[0]?.id ?? null);
                    }}
                  >
                    <IconGitBranch className="size-3.5 shrink-0" />
                    <span className="truncate">{flow.name}</span>
                  </Button>
                  {canManage && flows.length > 1 ? (
                    <Button
                      type="button"
                      variant="ghost"
                      size="xs"
                      aria-label={`Delete ${flow.name}`}
                      onClick={() => handleDeleteFlow(flow.id)}
                    >
                      <IconTrash className="size-3.5 text-muted-foreground" />
                    </Button>
                  ) : null}
                </div>
              );
            })}
          </CardContent>
        </Card>

        {activeFlow ? (
          <div className="flex flex-col gap-4">
            <Card>
              <CardHeader className="flex flex-row flex-wrap items-start justify-between gap-3 p-4">
                <div className="flex-1 space-y-2">
                  {canManage ? (
                    <>
                      <Input
                        aria-label="Flow name"
                        value={activeFlow.name}
                        onChange={(e) =>
                          updateActiveFlow((f) => ({
                            ...f,
                            name: e.target.value,
                          }))
                        }
                        className="font-semibold"
                      />
                      <Input
                        aria-label="Flow description"
                        value={activeFlow.description}
                        placeholder="Describe what this multi-Bot flow accomplishes"
                        onChange={(e) =>
                          updateActiveFlow((f) => ({
                            ...f,
                            description: e.target.value,
                          }))
                        }
                      />
                    </>
                  ) : (
                    <>
                      <CardTitle>{activeFlow.name}</CardTitle>
                      <CardDescription>
                        {activeFlow.description}
                      </CardDescription>
                    </>
                  )}
                </div>

                <div className="flex flex-wrap items-center gap-2">
                  <select
                    aria-label="Flow trigger"
                    disabled={!canManage}
                    value={activeFlow.trigger}
                    onChange={(e) =>
                      updateActiveFlow((f) => ({
                        ...f,
                        trigger: e.target.value as FlowTrigger,
                      }))
                    }
                    className="h-8 rounded-md border border-border bg-background px-2.5 text-xs text-foreground"
                  >
                    {Object.entries(TRIGGER_LABELS).map(([key, label]) => (
                      <option key={key} value={key}>
                        {label}
                      </option>
                    ))}
                  </select>
                  <Button
                    type="button"
                    size="sm"
                    disabled={!canRun || issues.some((i) => i.code === "cycle" || i.code === "empty")}
                    onClick={handleRunFlow}
                  >
                    <IconPlayerPlay className="size-4" />
                    Run flow
                  </Button>
                </div>
              </CardHeader>

              <CardContent className="space-y-4 p-4 pt-0">
                {issues.length > 0 ? (
                  <Alert variant="destructive">
                    <AlertTitle>Flow validation</AlertTitle>
                    <AlertDescription>
                      <ul className="list-disc pl-4 text-xs">
                        {issues.map((issue) => (
                          <li key={issue.message}>{issue.message}</li>
                        ))}
                      </ul>
                    </AlertDescription>
                  </Alert>
                ) : null}

                <Tabs defaultValue="canvas">
                  <TabsList>
                    <TabsTrigger value="canvas">Visual Canvas</TabsTrigger>
                    <TabsTrigger value="mermaid">Mermaid Export</TabsTrigger>
                  </TabsList>

                  <TabsContent value="canvas" className="mt-4">
                    <FlowCanvas
                      flow={activeFlow}
                      selectedNodeId={selectedNode?.id ?? null}
                      canManage={canManage}
                      onSelectNode={setSelectedNodeId}
                      onAddStep={handleAddStep}
                      onRemoveEdge={(edgeId) =>
                        updateActiveFlow((f) => ({
                          ...f,
                          edges: f.edges.filter((e) => e.id !== edgeId),
                        }))
                      }
                    />
                  </TabsContent>

                  <TabsContent value="mermaid" className="mt-4 space-y-2">
                    <div className="flex justify-end">
                      <Button
                        type="button"
                        variant="outline"
                        size="xs"
                        onClick={() => {
                          void navigator.clipboard?.writeText(mermaid);
                          setCopiedMermaid(true);
                          setTimeout(() => setCopiedMermaid(false), 1500);
                        }}
                      >
                        <IconCopy className="size-3.5" />
                        {copiedMermaid ? "Copied" : "Copy Mermaid"}
                      </Button>
                    </div>
                    <pre className="overflow-x-auto rounded-md border border-border bg-muted/50 p-3 text-xs text-foreground">
                      {mermaid}
                    </pre>
                  </TabsContent>
                </Tabs>
              </CardContent>
            </Card>

            <div className="grid gap-4 md:grid-cols-2">
              {selectedNode ? (
                <Card>
                  <CardHeader className="flex flex-row items-center justify-between p-4 pb-2">
                    <div>
                      <CardTitle className="text-sm">Step inspector</CardTitle>
                      <CardDescription className="text-xs">
                        Configure the Bot and instructions for this node.
                      </CardDescription>
                    </div>
                    {canManage && activeFlow.nodes.length > 1 ? (
                      <Button
                        type="button"
                        variant="ghost"
                        size="xs"
                        onClick={() => handleRemoveNode(selectedNode.id)}
                      >
                        <IconTrash className="size-3.5" />
                        Remove
                      </Button>
                    ) : null}
                  </CardHeader>
                  <CardContent className="space-y-3 p-4 pt-2">
                    <div className="space-y-1">
                      <Label htmlFor="flow-node-label">Step label</Label>
                      <Input
                        id="flow-node-label"
                        disabled={!canManage}
                        value={selectedNode.label}
                        onChange={(e) =>
                          handleUpdateNode(selectedNode.id, {
                            label: e.target.value,
                          })
                        }
                      />
                    </div>

                    <div className="space-y-1">
                      <Label htmlFor="flow-node-bot">Assigned Bot</Label>
                      {agents.length > 0 ? (
                        <select
                          id="flow-node-bot"
                          disabled={!canManage}
                          value={selectedNode.botId ?? ""}
                          onChange={(e) => {
                            const picked = agents.find(
                              (a) => a.id === e.target.value,
                            );
                            handleUpdateNode(selectedNode.id, {
                              botId: picked?.id ?? null,
                              botName: picked?.name ?? selectedNode.botName,
                            });
                          }}
                          className="h-9 w-full rounded-md border border-border bg-background px-3 text-sm text-foreground"
                        >
                          <option value="">
                            {selectedNode.botName} (custom)
                          </option>
                          {agents.map((agent) => (
                            <option key={agent.id} value={agent.id}>
                              {agent.name}
                            </option>
                          ))}
                        </select>
                      ) : (
                        <Input
                          id="flow-node-bot"
                          disabled={!canManage}
                          value={selectedNode.botName}
                          onChange={(e) =>
                            handleUpdateNode(selectedNode.id, {
                              botName: e.target.value,
                            })
                          }
                        />
                      )}
                    </div>

                    <div className="space-y-1">
                      <Label htmlFor="flow-node-instruction">
                        Step instructions
                      </Label>
                      <Textarea
                        id="flow-node-instruction"
                        disabled={!canManage}
                        rows={3}
                        value={selectedNode.instruction}
                        onChange={(e) =>
                          handleUpdateNode(selectedNode.id, {
                            instruction: e.target.value,
                          })
                        }
                      />
                    </div>

                    <div className="flex items-center justify-between pt-1">
                      <Label
                        htmlFor="flow-node-approval"
                        className="text-xs text-muted-foreground"
                      >
                        Require human approval before handoff
                      </Label>
                      <Switch
                        id="flow-node-approval"
                        disabled={!canManage}
                        checked={selectedNode.requiresApproval}
                        onCheckedChange={(checked) =>
                          handleUpdateNode(selectedNode.id, {
                            requiresApproval: checked,
                          })
                        }
                      />
                    </div>
                  </CardContent>
                </Card>
              ) : null}

              <Card>
                <CardHeader className="p-4 pb-2">
                  <CardTitle className="text-sm">Wire handoff edge</CardTitle>
                  <CardDescription className="text-xs">
                    Connect one Bot step to another with a condition.
                  </CardDescription>
                </CardHeader>
                <CardContent className="p-4 pt-2">
                  <form onSubmit={handleAddEdge} className="space-y-3">
                    <div className="grid grid-cols-2 gap-2">
                      <div className="space-y-1">
                        <Label htmlFor="edge-from">From step</Label>
                        <select
                          id="edge-from"
                          disabled={!canManage}
                          value={edgeFrom}
                          onChange={(e) => setEdgeFrom(e.target.value)}
                          className="h-9 w-full rounded-md border border-border bg-background px-2 text-xs text-foreground"
                        >
                          <option value="">Select step…</option>
                          {activeFlow.nodes.map((n) => (
                            <option key={n.id} value={n.id}>
                              {n.label}
                            </option>
                          ))}
                        </select>
                      </div>
                      <div className="space-y-1">
                        <Label htmlFor="edge-to">To step</Label>
                        <select
                          id="edge-to"
                          disabled={!canManage}
                          value={edgeTo}
                          onChange={(e) => setEdgeTo(e.target.value)}
                          className="h-9 w-full rounded-md border border-border bg-background px-2 text-xs text-foreground"
                        >
                          <option value="">Select step…</option>
                          {activeFlow.nodes.map((n) => (
                            <option key={n.id} value={n.id}>
                              {n.label}
                            </option>
                          ))}
                        </select>
                      </div>
                    </div>
                    <div className="space-y-1">
                      <Label htmlFor="edge-condition">Handoff condition</Label>
                      <Input
                        id="edge-condition"
                        disabled={!canManage}
                        value={edgeCondition}
                        onChange={(e) => setEdgeCondition(e.target.value)}
                        placeholder="e.g. Approved, Urgent, Draft ready"
                      />
                    </div>
                    <Button
                      type="submit"
                      variant="secondary"
                      size="sm"
                      disabled={
                        !canManage || !edgeFrom || !edgeTo || edgeFrom === edgeTo
                      }
                    >
                      <IconGitBranch className="size-3.5" />
                      Add handoff
                    </Button>
                  </form>
                </CardContent>
              </Card>
            </div>
          </div>
        ) : null}
      </div>
    </PageShell>
  );
}
