import {
  IconArrowRight,
  IconBolt,
  IconGitBranch,
  IconPlus,
  IconShieldCheck,
  IconTrash,
} from "@/components/icons";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import {
  type AgentFlow,
  type FlowNode,
  TRIGGER_LABELS,
} from "@/lib/flows/store";
import { cn } from "@/lib/utils";

interface FlowCanvasProps {
  flow: AgentFlow;
  selectedNodeId: string | null;
  canManage: boolean;
  onSelectNode: (nodeId: string) => void;
  onAddStep: () => void;
  onRemoveEdge: (edgeId: string) => void;
}

export function FlowCanvas({
  flow,
  selectedNodeId,
  canManage,
  onSelectNode,
  onAddStep,
  onRemoveEdge,
}: FlowCanvasProps) {
  const nodeLabelById = new Map(flow.nodes.map((n) => [n.id, n.label]));

  return (
    <div className="flex flex-col gap-4">
      <div className="flex flex-wrap items-center gap-3 rounded-lg border border-border bg-muted/40 p-4">
        <div className="flex items-center gap-2 rounded-md border border-border bg-card px-3 py-2 text-xs font-medium text-foreground">
          <IconBolt className="size-3.5 text-primary" />
          <span>{TRIGGER_LABELS[flow.trigger]}</span>
        </div>

        {flow.nodes.map((node: FlowNode, index: number) => {
          const outgoing = flow.edges.filter((e) => e.from === node.id);
          const isSelected = node.id === selectedNodeId;
          return (
            <div key={node.id} className="flex items-center gap-3">
              <IconArrowRight className="size-4 shrink-0 text-muted-foreground" />
              <button
                type="button"
                onClick={() => onSelectNode(node.id)}
                className={cn(
                  "text-left transition-colors focus-visible:outline-none focus-visible:ring-3 focus-visible:ring-ring rounded-lg",
                  isSelected && "ring-2 ring-primary",
                )}
              >
                <Card className="w-56">
                  <CardHeader className="p-3 pb-1.5">
                    <div className="flex items-center justify-between gap-2">
                      <Badge variant="secondary">Step {index + 1}</Badge>
                      {node.requiresApproval ? (
                        <Badge variant="outline" className="gap-1">
                          <IconShieldCheck className="size-3" />
                          Approval
                        </Badge>
                      ) : null}
                    </div>
                    <CardTitle className="mt-1.5 text-sm">
                      {node.label}
                    </CardTitle>
                    <CardDescription className="text-xs">
                      {node.botName}
                    </CardDescription>
                  </CardHeader>
                  <CardContent className="p-3 pt-1">
                    <p className="line-clamp-2 text-xs text-muted-foreground">
                      {node.instruction || "No instruction set."}
                    </p>
                    {outgoing.length > 0 ? (
                      <div className="mt-2 flex flex-wrap gap-1">
                        {outgoing.map((edge) => (
                          <Badge key={edge.id} variant="outline" className="text-xs">
                            <IconGitBranch className="mr-1 size-3" />
                            {edge.condition}
                          </Badge>
                        ))}
                      </div>
                    ) : null}
                  </CardContent>
                </Card>
              </button>
            </div>
          );
        })}

        {canManage ? (
          <div className="flex items-center gap-3">
            <IconArrowRight className="size-4 shrink-0 text-muted-foreground" />
            <Button
              type="button"
              variant="outline"
              size="sm"
              onClick={onAddStep}
            >
              <IconPlus className="size-4" />
              Add Bot step
            </Button>
          </div>
        ) : null}
      </div>

      {flow.edges.length > 0 ? (
        <div className="flex flex-col gap-2">
          <p className="text-xs font-medium text-muted-foreground">
            Wired handoffs ({flow.edges.length})
          </p>
          <div className="flex flex-wrap gap-2">
            {flow.edges.map((edge) => (
              <div
                key={edge.id}
                className="flex items-center gap-2 rounded-md border border-border bg-card px-2.5 py-1.5 text-xs"
              >
                <span className="font-medium text-foreground">
                  {nodeLabelById.get(edge.from) ?? edge.from}
                </span>
                <IconArrowRight className="size-3 text-muted-foreground" />
                <span className="font-medium text-foreground">
                  {nodeLabelById.get(edge.to) ?? edge.to}
                </span>
                <span className="text-muted-foreground">
                  ({edge.condition})
                </span>
                {canManage ? (
                  <Button
                    type="button"
                    variant="ghost"
                    size="xs"
                    aria-label={`Remove handoff ${edge.condition}`}
                    onClick={() => onRemoveEdge(edge.id)}
                  >
                    <IconTrash className="size-3" />
                  </Button>
                ) : null}
              </div>
            ))}
          </div>
        </div>
      ) : null}
    </div>
  );
}
