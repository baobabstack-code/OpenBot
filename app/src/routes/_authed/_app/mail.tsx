import { useQuery } from "@tanstack/react-query";
import { createFileRoute, Link, useNavigate } from "@tanstack/react-router";
import * as React from "react";
import {
  IconCopy,
  IconExternalLink,
  IconLock,
  IconMail,
  IconMailPlus,
  IconSend,
  IconShieldCheck,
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
  BAOBAB_MAIL_DEFAULT_API_URL,
  BAOBAB_MAIL_MCP_URL,
  BAOBAB_MAIL_TEST_DELIVERED,
  type BotMailbox,
  loadMailLog,
  loadMailboxes,
  loadMailSettings,
  loadSessionApiKey,
  type MailRecord,
  saveMailLog,
  saveMailboxes,
  saveMailSettings,
  saveSessionApiKey,
  sendBaobabEmail,
} from "@/lib/mail/baobab-mail";
import { useCurrentOrganizationId } from "@/lib/organizations/current";

export const Route = createFileRoute("/_authed/_app/mail")({
  component: MailPage,
});

function MailPage() {
  const navigate = useNavigate();
  const orgId = useCurrentOrganizationId();
  const { data: user } = useQuery(currentUserQueryOptions());
  const { data: capabilities } = useQuery(deploymentCapabilitiesQueryOptions());
  const { data: agents = [] } = useQuery(agentListQueryOptions());

  const personal = capabilities?.edition === "personal";
  const canConfigure = hasOrganizationPermission(
    user?.role,
    "mail.configure",
    { personal },
  );
  const canSend = hasOrganizationPermission(user?.role, "mail.send", {
    personal,
  });

  const [settings, setSettings] = React.useState(() => loadMailSettings(orgId));
  const [apiKey, setApiKey] = React.useState(() => loadSessionApiKey(orgId));
  const [mailboxes, setMailboxes] = React.useState<BotMailbox[]>(() =>
    loadMailboxes(orgId),
  );
  const [log, setLog] = React.useState<MailRecord[]>(() => loadMailLog(orgId));

  // Compose state
  const [fromMailboxId, setFromMailboxId] = React.useState(
    () => mailboxes[0]?.id ?? "",
  );
  const [toInput, setToInput] = React.useState("");
  const [subject, setSubject] = React.useState("");
  const [body, setBody] = React.useState("");
  const [sending, setSending] = React.useState(false);
  const [sendFeedback, setSendFeedback] = React.useState<{
    kind: "ok" | "error";
    text: string;
  } | null>(null);

  // New mailbox state
  const [newHandle, setNewHandle] = React.useState("");
  const [newDisplayName, setNewDisplayName] = React.useState("");
  const [newBotId, setNewBotId] = React.useState("");
  const [newRequireApproval, setNewRequireApproval] = React.useState(true);
  const [copiedMcp, setCopiedMcp] = React.useState(false);

  React.useEffect(() => {
    const nextBoxes = loadMailboxes(orgId);
    setSettings(loadMailSettings(orgId));
    setApiKey(loadSessionApiKey(orgId));
    setMailboxes(nextBoxes);
    setFromMailboxId(nextBoxes[0]?.id ?? "");
    setLog(loadMailLog(orgId));
  }, [orgId]);

  const activeMailbox =
    mailboxes.find((m) => m.id === fromMailboxId) ?? mailboxes[0];

  const handleSend = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!canSend || !activeMailbox) return;
    setSending(true);
    setSendFeedback(null);

    const recipients = toInput
      .split(",")
      .map((s) => s.trim())
      .filter(Boolean);
    const fromHeader = `${activeMailbox.displayName} <${activeMailbox.address}>`;

    const result = await sendBaobabEmail(
      { apiUrl: settings.apiUrl, apiKey },
      {
        from: fromHeader,
        to: recipients,
        subject,
        text: body,
      },
    );

    const record: MailRecord = {
      id: `mail-${Date.now()}`,
      from: fromHeader,
      to: recipients.length > 0 ? recipients : [BAOBAB_MAIL_TEST_DELIVERED],
      subject: subject || "(No subject)",
      body,
      status: result.ok ? "sent" : "failed",
      providerId: result.id,
      error: result.error,
      sentAt: new Date().toISOString(),
    };

    const nextLog = [record, ...log];
    setLog(nextLog);
    saveMailLog(nextLog, orgId);
    setSending(false);

    if (result.ok) {
      setSendFeedback({
        kind: "ok",
        text: `Delivered via Baobab Mail${result.id ? ` (id: ${result.id})` : ""}.`,
      });
      setSubject("");
      setBody("");
    } else {
      setSendFeedback({
        kind: "error",
        text: result.error ?? "Failed to send email via Baobab Mail.",
      });
    }
  };

  const handleCreateMailbox = (e: React.FormEvent) => {
    e.preventDefault();
    if (!canConfigure || !newHandle.trim()) return;
    const cleanHandle = newHandle
      .trim()
      .toLowerCase()
      .replace(/[^a-z0-9._-]/g, "");
    if (!cleanHandle) return;
    const pickedBot = agents.find((a) => a.id === newBotId);
    const created: BotMailbox = {
      id: `mb-${Date.now()}`,
      address: `${cleanHandle}@${settings.defaultDomain}`,
      displayName: newDisplayName.trim() || pickedBot?.name || cleanHandle,
      botId: pickedBot?.id ?? null,
      botName: pickedBot?.name ?? newDisplayName.trim() ?? "Assigned Bot",
      requireApprovalToReply: newRequireApproval,
      createdAt: new Date().toISOString(),
    };
    const next = [created, ...mailboxes];
    setMailboxes(next);
    saveMailboxes(next, orgId);
    setFromMailboxId(created.id);
    setNewHandle("");
    setNewDisplayName("");
    setNewBotId("");
  };

  const handleDeleteMailbox = (id: string) => {
    if (!canConfigure) return;
    const next = mailboxes.filter((m) => m.id !== id);
    setMailboxes(next);
    saveMailboxes(next, orgId);
  };

  const handleHandToBot = (record: MailRecord) => {
    const prompt = [
      `Follow up on this Baobab Mail thread:`,
      `From: ${record.from}`,
      `To: ${record.to.join(", ")}`,
      `Subject: ${record.subject}`,
      "",
      record.body,
    ].join("\n");
    void navigate({
      to: "/",
      search: { ask: prompt } as never,
    });
  };

  return (
    <PageShell
      width="wide"
      title="Agentic Mail"
      description="Give your Bots dedicated mailboxes powered by Baobab Mail (baobabmail.dev) REST API and MCP."
      action={
        <Badge variant="outline" className="gap-1.5">
          <IconMail className="size-3.5" />
          baobabmail.dev
        </Badge>
      }
    >
      <Tabs defaultValue="compose" className="space-y-4">
        <TabsList>
          <TabsTrigger value="compose">Compose & Activity</TabsTrigger>
          <TabsTrigger value="mailboxes">
            Bot Mailboxes ({mailboxes.length})
          </TabsTrigger>
          <TabsTrigger value="setup">Baobab Mail Setup & MCP</TabsTrigger>
        </TabsList>

        <TabsContent value="compose" className="space-y-4">
          <div className="grid gap-4 lg:grid-cols-[1.2fr_1fr]">
            <Card>
              <CardHeader className="p-4 pb-2">
                <CardTitle className="text-sm">Send from a Bot mailbox</CardTitle>
                <CardDescription className="text-xs">
                  Dispatches directly through{" "}
                  <code>{settings.apiUrl}/emails</code>.
                </CardDescription>
              </CardHeader>
              <CardContent className="p-4 pt-2">
                <form onSubmit={handleSend} className="space-y-3">
                  <div className="space-y-1">
                    <Label htmlFor="mail-from">From Bot mailbox</Label>
                    <select
                      id="mail-from"
                      value={activeMailbox?.id ?? ""}
                      onChange={(e) => setFromMailboxId(e.target.value)}
                      className="h-9 w-full rounded-md border border-border bg-background px-3 text-sm text-foreground"
                    >
                      {mailboxes.map((m) => (
                        <option key={m.id} value={m.id}>
                          {m.displayName} &lt;{m.address}&gt;
                        </option>
                      ))}
                    </select>
                  </div>

                  <div className="space-y-1">
                    <div className="flex items-center justify-between">
                      <Label htmlFor="mail-to">To (comma-separated)</Label>
                      <Button
                        type="button"
                        variant="ghost"
                        size="xs"
                        onClick={() => setToInput(BAOBAB_MAIL_TEST_DELIVERED)}
                      >
                        Use test address
                      </Button>
                    </div>
                    <Input
                      id="mail-to"
                      value={toInput}
                      onChange={(e) => setToInput(e.target.value)}
                      placeholder="recipient@company.com, delivered@baobabmail.dev"
                    />
                  </div>

                  <div className="space-y-1">
                    <Label htmlFor="mail-subject">Subject</Label>
                    <Input
                      id="mail-subject"
                      value={subject}
                      onChange={(e) => setSubject(e.target.value)}
                      placeholder="Weekly status update from Chief of Staff"
                    />
                  </div>

                  <div className="space-y-1">
                    <Label htmlFor="mail-body">Message</Label>
                    <Textarea
                      id="mail-body"
                      rows={5}
                      value={body}
                      onChange={(e) => setBody(e.target.value)}
                      placeholder="Write your message or paste a Bot draft…"
                    />
                  </div>

                  {sendFeedback ? (
                    <Alert
                      variant={
                        sendFeedback.kind === "error"
                          ? "destructive"
                          : "default"
                      }
                    >
                      <AlertTitle>
                        {sendFeedback.kind === "ok"
                          ? "Email sent"
                          : "Could not send"}
                      </AlertTitle>
                      <AlertDescription>{sendFeedback.text}</AlertDescription>
                    </Alert>
                  ) : null}

                  <Button
                    type="submit"
                    size="sm"
                    disabled={!canSend || sending || !activeMailbox}
                  >
                    <IconSend className="size-4" />
                    {sending ? "Sending…" : "Send via Baobab Mail"}
                  </Button>
                </form>
              </CardContent>
            </Card>

            <Card>
              <CardHeader className="p-4 pb-2">
                <CardTitle className="text-sm">Recent mail activity</CardTitle>
                <CardDescription className="text-xs">
                  Hand any thread directly to a Bot to draft follow-ups.
                </CardDescription>
              </CardHeader>
              <CardContent className="space-y-2 p-4 pt-2">
                {log.length === 0 ? (
                  <p className="text-xs text-muted-foreground">
                    No messages sent in this workspace yet.
                  </p>
                ) : (
                  log.slice(0, 8).map((item) => (
                    <div
                      key={item.id}
                      className="flex flex-col gap-1.5 rounded-md border border-border bg-muted/30 p-3 text-xs"
                    >
                      <div className="flex items-center justify-between gap-2">
                        <span className="font-medium text-foreground truncate">
                          {item.subject}
                        </span>
                        <Badge
                          variant={
                            item.status === "sent" ? "secondary" : "destructive"
                          }
                        >
                          {item.status}
                        </Badge>
                      </div>
                      <p className="text-muted-foreground truncate">
                        To: {item.to.join(", ")}
                      </p>
                      {item.error ? (
                        <p className="text-destructive">{item.error}</p>
                      ) : null}
                      <div className="flex justify-end pt-1">
                        <Button
                          type="button"
                          variant="ghost"
                          size="xs"
                          onClick={() => handleHandToBot(item)}
                        >
                          Hand to Bot
                        </Button>
                      </div>
                    </div>
                  ))
                )}
              </CardContent>
            </Card>
          </div>
        </TabsContent>

        <TabsContent value="mailboxes" className="space-y-4">
          <div className="grid gap-4 lg:grid-cols-[1.2fr_1fr]">
            <Card>
              <CardHeader className="p-4 pb-2">
                <CardTitle className="text-sm">
                  Configured Bot mailboxes
                </CardTitle>
                <CardDescription className="text-xs">
                  Dedicated addresses mapped to Bots in your organization.
                </CardDescription>
              </CardHeader>
              <CardContent className="space-y-2 p-4 pt-2">
                {mailboxes.map((box) => (
                  <div
                    key={box.id}
                    className="flex items-center justify-between gap-3 rounded-md border border-border bg-muted/30 p-3"
                  >
                    <div className="min-w-0">
                      <p className="truncate text-sm font-medium text-foreground">
                        {box.address}
                      </p>
                      <p className="text-xs text-muted-foreground">
                        Bot: {box.botName}
                      </p>
                    </div>
                    <div className="flex items-center gap-2">
                      {box.requireApprovalToReply ? (
                        <Badge variant="outline" className="gap-1">
                          <IconShieldCheck className="size-3" />
                          Approval
                        </Badge>
                      ) : null}
                      {canConfigure && mailboxes.length > 1 ? (
                        <Button
                          type="button"
                          variant="ghost"
                          size="xs"
                          aria-label={`Remove ${box.address}`}
                          onClick={() => handleDeleteMailbox(box.id)}
                        >
                          <IconTrash className="size-3.5" />
                        </Button>
                      ) : null}
                    </div>
                  </div>
                ))}
              </CardContent>
            </Card>

            <Card>
              <CardHeader className="p-4 pb-2">
                <div className="flex items-center justify-between">
                  <CardTitle className="text-sm">Add Bot mailbox</CardTitle>
                  {!canConfigure ? (
                    <Badge variant="secondary" className="gap-1">
                      <IconLock className="size-3" />
                      Admin only
                    </Badge>
                  ) : null}
                </div>
                <CardDescription className="text-xs">
                  Create an address on <code>@{settings.defaultDomain}</code>.
                </CardDescription>
              </CardHeader>
              <CardContent className="p-4 pt-2">
                <form onSubmit={handleCreateMailbox} className="space-y-3">
                  <div className="space-y-1">
                    <Label htmlFor="mb-handle">Mailbox handle</Label>
                    <Input
                      id="mb-handle"
                      disabled={!canConfigure}
                      value={newHandle}
                      onChange={(e) => setNewHandle(e.target.value)}
                      placeholder="sales-bot"
                    />
                  </div>
                  <div className="space-y-1">
                    <Label htmlFor="mb-name">Display name</Label>
                    <Input
                      id="mb-name"
                      disabled={!canConfigure}
                      value={newDisplayName}
                      onChange={(e) => setNewDisplayName(e.target.value)}
                      placeholder="Sales Assistant"
                    />
                  </div>
                  {agents.length > 0 ? (
                    <div className="space-y-1">
                      <Label htmlFor="mb-bot">Assigned Bot</Label>
                      <select
                        id="mb-bot"
                        disabled={!canConfigure}
                        value={newBotId}
                        onChange={(e) => setNewBotId(e.target.value)}
                        className="h-9 w-full rounded-md border border-border bg-background px-3 text-sm text-foreground"
                      >
                        <option value="">Choose a Bot…</option>
                        {agents.map((a) => (
                          <option key={a.id} value={a.id}>
                            {a.name}
                          </option>
                        ))}
                      </select>
                    </div>
                  ) : null}
                  <div className="flex items-center justify-between">
                    <Label
                      htmlFor="mb-approval"
                      className="text-xs text-muted-foreground"
                    >
                      Require human approval before Bot replies
                    </Label>
                    <Switch
                      id="mb-approval"
                      disabled={!canConfigure}
                      checked={newRequireApproval}
                      onCheckedChange={setNewRequireApproval}
                    />
                  </div>
                  <Button
                    type="submit"
                    size="sm"
                    disabled={!canConfigure || !newHandle.trim()}
                  >
                    <IconMailPlus className="size-4" />
                    Add mailbox
                  </Button>
                </form>
              </CardContent>
            </Card>
          </div>
        </TabsContent>

        <TabsContent value="setup" className="space-y-4">
          {!canConfigure ? (
            <Alert>
              <AlertTitle>Organization admin required</AlertTitle>
              <AlertDescription>
                Only organization owners and admins can edit Baobab Mail API
                credentials and domain configuration.
              </AlertDescription>
            </Alert>
          ) : null}

          <div className="grid gap-4 lg:grid-cols-2">
            <Card>
              <CardHeader className="p-4 pb-2">
                <CardTitle className="text-sm">
                  Baobab Mail REST API settings
                </CardTitle>
                <CardDescription className="text-xs">
                  API keys stay in session storage only and clear when this tab
                  closes.
                </CardDescription>
              </CardHeader>
              <CardContent className="space-y-3 p-4 pt-2">
                <div className="space-y-1">
                  <Label htmlFor="bm-api-url">API Base URL</Label>
                  <Input
                    id="bm-api-url"
                    disabled={!canConfigure}
                    value={settings.apiUrl}
                    onChange={(e) => {
                      const next = { ...settings, apiUrl: e.target.value };
                      setSettings(next);
                      saveMailSettings(next, orgId);
                    }}
                    placeholder={BAOBAB_MAIL_DEFAULT_API_URL}
                  />
                </div>
                <div className="space-y-1">
                  <Label htmlFor="bm-domain">Verified sending domain</Label>
                  <Input
                    id="bm-domain"
                    disabled={!canConfigure}
                    value={settings.defaultDomain}
                    onChange={(e) => {
                      const next = {
                        ...settings,
                        defaultDomain: e.target.value,
                      };
                      setSettings(next);
                      saveMailSettings(next, orgId);
                    }}
                    placeholder="yourdomain.com"
                  />
                </div>
                <div className="space-y-1">
                  <Label htmlFor="bm-api-key">
                    Baobab Mail Bearer API Key (session-only)
                  </Label>
                  <Input
                    id="bm-api-key"
                    type="password"
                    disabled={!canConfigure}
                    value={apiKey}
                    onChange={(e) => {
                      setApiKey(e.target.value);
                      saveSessionApiKey(e.target.value, orgId);
                    }}
                    placeholder="bm_live_…"
                  />
                </div>
              </CardContent>
            </Card>

            <Card>
              <CardHeader className="p-4 pb-2">
                <CardTitle className="text-sm">
                  Connect Baobab Mail MCP to every Bot
                </CardTitle>
                <CardDescription className="text-xs">
                  Attach Baobab Mail&apos;s native MCP server so both built-in
                  and AG-UI Bots can send mail, check DNS, and use templates.
                </CardDescription>
              </CardHeader>
              <CardContent className="space-y-3 p-4 pt-2">
                <div className="flex items-center gap-2 rounded-md border border-border bg-muted/40 p-2.5 text-xs">
                  <code className="flex-1 truncate text-foreground">
                    {BAOBAB_MAIL_MCP_URL}
                  </code>
                  <Button
                    type="button"
                    variant="outline"
                    size="xs"
                    onClick={() => {
                      void navigator.clipboard?.writeText(BAOBAB_MAIL_MCP_URL);
                      setCopiedMcp(true);
                      setTimeout(() => setCopiedMcp(false), 1500);
                    }}
                  >
                    <IconCopy className="size-3.5" />
                    {copiedMcp ? "Copied" : "Copy"}
                  </Button>
                </div>
                <div className="flex flex-wrap gap-2">
                  <Button
                    variant="secondary"
                    size="sm"
                    nativeButton={false}
                    render={<Link to="/connections/new" />}
                  >
                    Add as Custom MCP in Apps
                  </Button>
                  <Button
                    variant="outline"
                    size="sm"
                    nativeButton={false}
                    render={
                      <a
                        href="https://baobabmail.dev"
                        target="_blank"
                        rel="noreferrer"
                      />
                    }
                  >
                    <IconExternalLink className="size-3.5" />
                    Open baobabmail.dev
                  </Button>
                </div>
              </CardContent>
            </Card>
          </div>
        </TabsContent>
      </Tabs>
    </PageShell>
  );
}
