import { z } from "zod";

export const DEFAULT_MEETING_BASE_URL = "https://meet.jit.si";

export const MeetingRoomSchema = z.object({
  id: z.string().min(1),
  title: z.string().min(1),
  roomSlug: z.string().min(1),
  customUrl: z.string().optional(),
  botId: z.string().nullable(),
  botName: z.string().min(1),
  notes: z.string().default(""),
  createdAt: z.string(),
});

export type MeetingRoom = z.infer<typeof MeetingRoomSchema>;

const STORAGE_PREFIX = "openbot.meetings.v1";

/** Converts a meeting title into a safe, URL-friendly room slug. */
export function slugifyRoomName(title: string, suffix?: string): string {
  const base = title
    .toLowerCase()
    .trim()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 40);
  const cleanSuffix = (suffix ?? "room").replace(/[^a-z0-9]/gi, "").slice(0, 8);
  return `openbot-${base || "team-sync"}-${cleanSuffix}`;
}

/**
 * Returns a validated https:// meeting URL. Rejects javascript: or other unsafe schemes
 * by falling back to the safe Jitsi room URL.
 */
export function buildMeetingUrl(room: Pick<MeetingRoom, "roomSlug" | "customUrl">): string {
  const custom = room.customUrl?.trim();
  if (custom) {
    try {
      const parsed = new URL(custom);
      if (parsed.protocol === "https:" || parsed.protocol === "http:") {
        return parsed.toString();
      }
    } catch {
      // Fall back to default safe URL below.
    }
  }
  return `${DEFAULT_MEETING_BASE_URL}/${encodeURIComponent(room.roomSlug)}`;
}

/** Compiles meeting notes into an actionable follow-up prompt for an OpenBot Bot. */
export function buildMeetingSummaryPrompt(room: MeetingRoom): string {
  return [
    `Summarize this team meeting and extract action items with owners and next steps.`,
    `Meeting: ${room.title}`,
    `Bot co-host: ${room.botName}`,
    "",
    "Meeting notes:",
    room.notes.trim() || "(No notes captured yet — ask me for the key points.)",
  ].join("\n");
}

export function starterMeetings(): MeetingRoom[] {
  return [
    {
      id: "mtg-daily-standup",
      title: "Daily Human + Bot Standup",
      roomSlug: "openbot-daily-standup",
      botId: null,
      botName: "Chief of Staff",
      notes:
        "- Review overnight routine results\n- Unblock pending approval requests\n- Assign today's priorities",
      createdAt: new Date().toISOString(),
    },
  ];
}

export function loadMeetings(orgId?: string): MeetingRoom[] {
  if (typeof window === "undefined") return starterMeetings();
  try {
    const raw = window.localStorage.getItem(
      `${STORAGE_PREFIX}:${orgId ?? "default"}`,
    );
    if (!raw) return starterMeetings();
    const parsed = z.array(MeetingRoomSchema).safeParse(JSON.parse(raw));
    return parsed.success && parsed.data.length > 0
      ? parsed.data
      : starterMeetings();
  } catch {
    return starterMeetings();
  }
}

export function saveMeetings(rooms: MeetingRoom[], orgId?: string): void {
  if (typeof window === "undefined") return;
  try {
    window.localStorage.setItem(
      `${STORAGE_PREFIX}:${orgId ?? "default"}`,
      JSON.stringify(rooms),
    );
  } catch {
    // Ignore storage quota errors.
  }
}
