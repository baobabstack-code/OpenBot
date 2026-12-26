import { useQuery } from "@tanstack/react-query";
import { createFileRoute, Link, useNavigate } from "@tanstack/react-router";
import * as React from "react";
import {
  IconCamera,
  IconCopy,
  IconExternalLink,
  IconMail,
  IconMicrophone,
  IconMicrophoneOff,
  IconPlayerStop,
  IconPlus,
  IconSend,
  IconTrash,
  IconVideo,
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
import { Textarea } from "@/components/ui/textarea";
import { agentListQueryOptions } from "@/lib/agents/queries";
import { currentUserQueryOptions } from "@/lib/auth/queries";
import { hasOrganizationPermission } from "@/lib/auth/roles";
import { deploymentCapabilitiesQueryOptions } from "@/lib/deployment/queries";
import {
  buildMeetingSummaryPrompt,
  buildMeetingUrl,
  loadMeetings,
  type MeetingRoom,
  saveMeetings,
  slugifyRoomName,
} from "@/lib/meetings/store";
import { useCurrentOrganizationId } from "@/lib/organizations/current";

export const Route = createFileRoute("/_authed/_app/meetings")({
  component: MeetingsPage,
});

function MeetingsPage() {
  const navigate = useNavigate();
  const orgId = useCurrentOrganizationId();
  const { data: user } = useQuery(currentUserQueryOptions());
  const { data: capabilities } = useQuery(deploymentCapabilitiesQueryOptions());
  const { data: agents = [] } = useQuery(agentListQueryOptions());

  const personal = capabilities?.edition === "personal";
  const canHost = hasOrganizationPermission(user?.role, "meetings.host", {
    personal,
  });

  const [rooms, setRooms] = React.useState<MeetingRoom[]>(() =>
    loadMeetings(orgId),
  );
  const [activeId, setActiveId] = React.useState<string>(
    () => rooms[0]?.id ?? "",
  );
  const [newTitle, setNewTitle] = React.useState("");
  const [newCustomUrl, setNewCustomUrl] = React.useState("");
  const [newBotId, setNewBotId] = React.useState("");
  const [copiedLink, setCopiedLink] = React.useState(false);

  // Local WebRTC media preview state
  const videoRef = React.useRef<HTMLVideoElement | null>(null);
  const streamRef = React.useRef<MediaStream | null>(null);
  const [cameraOn, setCameraOn] = React.useState(false);
  const [micMuted, setMicMuted] = React.useState(false);
  const [mediaError, setMediaError] = React.useState<string | null>(null);
  const [embedOpen, setEmbedOpen] = React.useState(false);

  React.useEffect(() => {
    const loaded = loadMeetings(orgId);
    setRooms(loaded);
    setActiveId(loaded[0]?.id ?? "");
  }, [orgId]);

  const stopMedia = React.useCallback(() => {
    if (streamRef.current) {
      for (const track of streamRef.current.getTracks()) track.stop();
      streamRef.current = null;
    }
    if (videoRef.current) {
      videoRef.current.srcObject = null;
    }
    setCameraOn(false);
    setMicMuted(false);
  }, []);

  React.useEffect(() => stopMedia, [stopMedia]);

  const activeRoom = rooms.find((r) => r.id === activeId) ?? rooms[0] ?? null;
  const activeUrl = activeRoom ? buildMeetingUrl(activeRoom) : "";

  const startLocalPreview = async () => {
    setMediaError(null);
    if (
      typeof navigator === "undefined" ||
      !navigator.mediaDevices?.getUserMedia
    ) {
      setMediaError(
        "Camera and microphone preview requires a secure browser context (HTTPS or localhost).",
      );
      return;
    }
    try {
      const stream = await navigator.mediaDevices.getUserMedia({
        video: true,
        audio: true,
      });
      streamRef.current = stream;
      if (videoRef.current) {
        videoRef.current.srcObject = stream;
      }
      setCameraOn(true);
      setMicMuted(false);
    } catch (err) {
      setMediaError(
        err instanceof Error
          ? err.message
          : "Camera or microphone permission was denied.",
      );
    }
  };

  const toggleMic = () => {
    if (!streamRef.current) return;
    const nextMuted = !micMuted;
    for (const track of streamRef.current.getAudioTracks()) {
      track.enabled = !nextMuted;
    }
    setMicMuted(nextMuted);
  };

  const handleCreateRoom = (e: React.FormEvent) => {
    e.preventDefault();
    if (!canHost || !newTitle.trim()) return;
    const picked = agents.find((a) => a.id === newBotId);
    const created: MeetingRoom = {
      id: `mtg-${Date.now()}`,
      title: newTitle.trim(),
      roomSlug: slugifyRoomName(newTitle, String(Date.now()).slice(-6)),
      customUrl: newCustomUrl.trim() || undefined,
      botId: picked?.id ?? null,
      botName: picked?.name ?? "Chief of Staff",
      notes: "",
      createdAt: new Date().toISOString(),
    };
    const next = [created, ...rooms];
    setRooms(next);
    saveMeetings(next, orgId);
    setActiveId(created.id);
    setNewTitle("");
    setNewCustomUrl("");
    setNewBotId("");
    setEmbedOpen(false);
  };

  const handleUpdateNotes = (notes: string) => {
    if (!activeRoom) return;
    const next = rooms.map((r) =>
      r.id === activeRoom.id ? { ...r, notes } : r,
    );
    setRooms(next);
    saveMeetings(next, orgId);
  };

  const handleDeleteRoom = (id: string) => {
    if (!canHost) return;
    const remaining = rooms.filter((r) => r.id !== id);
    setRooms(remaining);
    saveMeetings(remaining, orgId);
    if (activeId === id) {
      setActiveId(remaining[0]?.id ?? "");
      setEmbedOpen(false);
    }
  };

  const handleSendNotesToBot = () => {
    if (!activeRoom) return;
    void navigate({
      to: "/",
      search: { ask: buildMeetingSummaryPrompt(activeRoom) } as never,
    });
  };

  return (
    <PageShell
      width="wide"
      title="Meetings"
      description="Host team video calls with Bot co-hosts, capture live notes, and hand action items directly to your Bots."
      action={
        <Badge variant="outline" className="gap-1.5">
          <IconVideo className="size-3.5" />
          WebRTC + Jitsi
        </Badge>
      }
    >
      <div className="grid gap-6 lg:grid-cols-[280px_1fr]">
        <div className="flex flex-col gap-4">
          <Card>
            <CardHeader className="p-4 pb-2">
              <CardTitle className="text-sm">Meeting rooms</CardTitle>
              <CardDescription className="text-xs">
                {rooms.length} room{rooms.length === 1 ? "" : "s"}
              </CardDescription>
            </CardHeader>
            <CardContent className="flex flex-col gap-1.5 p-3 pt-1">
              {rooms.map((room) => (
                <div
                  key={room.id}
                  className="flex items-center justify-between gap-1"
                >
                  <Button
                    type="button"
                    variant={room.id === activeRoom?.id ? "secondary" : "ghost"}
                    size="sm"
                    className="flex-1 justify-start truncate"
                    onClick={() => {
                      setActiveId(room.id);
                      setEmbedOpen(false);
                    }}
                  >
                    <IconVideo className="size-3.5 shrink-0" />
                    <span className="truncate">{room.title}</span>
                  </Button>
                  {canHost && rooms.length > 1 ? (
                    <Button
                      type="button"
                      variant="ghost"
                      size="xs"
                      aria-label={`Delete ${room.title}`}
                      onClick={() => handleDeleteRoom(room.id)}
                    >
                      <IconTrash className="size-3.5 text-muted-foreground" />
                    </Button>
                  ) : null}
                </div>
              ))}
            </CardContent>
          </Card>

          <Card>
            <CardHeader className="p-4 pb-2">
              <CardTitle className="text-sm">New meeting room</CardTitle>
              <CardDescription className="text-xs">
                Instant Jitsi WebRTC room or paste your own Meet/LiveKit URL.
              </CardDescription>
            </CardHeader>
            <CardContent className="p-4 pt-2">
              <form onSubmit={handleCreateRoom} className="space-y-3">
                <div className="space-y-1">
                  <Label htmlFor="mtg-title">Meeting title</Label>
                  <Input
                    id="mtg-title"
                    disabled={!canHost}
                    value={newTitle}
                    onChange={(e) => setNewTitle(e.target.value)}
                    placeholder="Product Sprint Review"
                  />
                </div>
                {agents.length > 0 ? (
                  <div className="space-y-1">
                    <Label htmlFor="mtg-bot">Bot co-host</Label>
                    <select
                      id="mtg-bot"
                      disabled={!canHost}
                      value={newBotId}
                      onChange={(e) => setNewBotId(e.target.value)}
                      className="h-9 w-full rounded-md border border-border bg-background px-3 text-sm text-foreground"
                    >
                      <option value="">Chief of Staff (default)</option>
                      {agents.map((a) => (
                        <option key={a.id} value={a.id}>
                          {a.name}
                        </option>
                      ))}
                    </select>
                  </div>
                ) : null}
                <div className="space-y-1">
                  <Label htmlFor="mtg-url">Custom room URL (optional)</Label>
                  <Input
                    id="mtg-url"
                    disabled={!canHost}
                    value={newCustomUrl}
                    onChange={(e) => setNewCustomUrl(e.target.value)}
                    placeholder="https://meet.jit.si/your-room"
                  />
                </div>
                <Button
                  type="submit"
                  size="sm"
                  disabled={!canHost || !newTitle.trim()}
                >
                  <IconPlus className="size-4" />
                  Create room
                </Button>
              </form>
            </CardContent>
          </Card>
        </div>

        {activeRoom ? (
          <div className="flex flex-col gap-4">
            <Card>
              <CardHeader className="flex flex-row flex-wrap items-start justify-between gap-3 p-4">
                <div>
                  <CardTitle>{activeRoom.title}</CardTitle>
                  <CardDescription className="text-xs">
                    Bot co-host: {activeRoom.botName} · Room:{" "}
                    <code>{activeUrl}</code>
                  </CardDescription>
                </div>
                <div className="flex flex-wrap items-center gap-2">
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    onClick={() => {
                      void navigator.clipboard?.writeText(activeUrl);
                      setCopiedLink(true);
                      setTimeout(() => setCopiedLink(false), 1500);
                    }}
                  >
                    <IconCopy className="size-3.5" />
                    {copiedLink ? "Copied link" : "Copy invite"}
                  </Button>
                  <Button
                    type="button"
                    variant={embedOpen ? "secondary" : "default"}
                    size="sm"
                    onClick={() => setEmbedOpen((open) => !open)}
                  >
                    <IconVideo className="size-4" />
                    {embedOpen ? "Close room view" : "Join in app"}
                  </Button>
                  <Button
                    variant="outline"
                    size="sm"
                    nativeButton={false}
                    render={
                      <a href={activeUrl} target="_blank" rel="noreferrer" />
                    }
                  >
                    <IconExternalLink className="size-3.5" />
                    Open tab
                  </Button>
                </div>
              </CardHeader>

              <CardContent className="space-y-4 p-4 pt-0">
                {mediaError ? (
                  <Alert variant="destructive">
                    <AlertTitle>Media check</AlertTitle>
                    <AlertDescription>{mediaError}</AlertDescription>
                  </Alert>
                ) : null}

                {embedOpen ? (
                  <div className="overflow-hidden rounded-lg border border-border bg-muted">
                    <iframe
                      title={activeRoom.title}
                      src={activeUrl}
                      allow="camera; microphone; fullscreen; display-capture"
                      className="h-96 w-full border-0"
                    />
                  </div>
                ) : (
                  <div className="flex flex-col items-center justify-center gap-3 rounded-lg border border-border bg-muted/40 p-4">
                    <video
                      ref={videoRef}
                      autoPlay
                      muted
                      playsInline
                      className={
                        cameraOn
                          ? "h-64 w-full max-w-md rounded-md bg-background object-cover"
                          : "hidden"
                      }
                    />
                    {!cameraOn ? (
                      <p className="py-6 text-xs text-muted-foreground">
                        Test your camera and microphone before joining, or click{" "}
                        <strong>Join in app</strong> to enter the live video
                        room.
                      </p>
                    ) : null}
                    <div className="flex flex-wrap items-center gap-2">
                      {!cameraOn ? (
                        <Button
                          type="button"
                          variant="secondary"
                          size="sm"
                          onClick={() => void startLocalPreview()}
                        >
                          <IconCamera className="size-4" />
                          Test camera & mic
                        </Button>
                      ) : (
                        <>
                          <Button
                            type="button"
                            variant="outline"
                            size="sm"
                            onClick={toggleMic}
                          >
                            {micMuted ? (
                              <IconMicrophoneOff className="size-4" />
                            ) : (
                              <IconMicrophone className="size-4" />
                            )}
                            {micMuted ? "Unmute mic" : "Mute mic"}
                          </Button>
                          <Button
                            type="button"
                            variant="destructive"
                            size="sm"
                            onClick={stopMedia}
                          >
                            <IconPlayerStop className="size-4" />
                            Stop preview
                          </Button>
                        </>
                      )}
                    </div>
                  </div>
                )}
              </CardContent>
            </Card>

            <Card>
              <CardHeader className="flex flex-row flex-wrap items-center justify-between gap-2 p-4 pb-2">
                <div>
                  <CardTitle className="text-sm">
                    Meeting notes & Bot handoff
                  </CardTitle>
                  <CardDescription className="text-xs">
                    Capture decisions during the call and dispatch them to{" "}
                    {activeRoom.botName}.
                  </CardDescription>
                </div>
                <div className="flex flex-wrap gap-2">
                  <Button
                    type="button"
                    size="sm"
                    onClick={handleSendNotesToBot}
                  >
                    <IconSend className="size-3.5" />
                    Hand notes to Bot
                  </Button>
                  <Button
                    variant="outline"
                    size="sm"
                    nativeButton={false}
                    render={<Link to="/mail" />}
                  >
                    <IconMail className="size-3.5" />
                    Email recap
                  </Button>
                </div>
              </CardHeader>
              <CardContent className="p-4 pt-2">
                <Textarea
                  aria-label="Meeting notes"
                  rows={5}
                  value={activeRoom.notes}
                  onChange={(e) => handleUpdateNotes(e.target.value)}
                  placeholder="Write live decisions, blockers, and action items…"
                />
              </CardContent>
            </Card>
          </div>
        ) : null}
      </div>
    </PageShell>
  );
}
