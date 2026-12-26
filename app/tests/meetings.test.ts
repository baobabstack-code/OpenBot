import { describe, expect, test } from "bun:test";
import {
  buildMeetingSummaryPrompt,
  buildMeetingUrl,
  slugifyRoomName,
  starterMeetings,
} from "@/lib/meetings/store";

describe("Meetings room store & safety", () => {
  test("slugifyRoomName produces clean URL-safe slugs", () => {
    expect(slugifyRoomName("Q4 Launch & Ops Sync!", "ab12")).toBe(
      "openbot-q4-launch-ops-sync-ab12",
    );
    expect(slugifyRoomName("   ", "xy")).toBe("openbot-team-sync-xy");
  });

  test("buildMeetingUrl allows safe http(s) custom URLs and blocks javascript: URLs", () => {
    expect(buildMeetingUrl({ roomSlug: "openbot-sync" })).toBe(
      "https://meet.jit.si/openbot-sync",
    );
    expect(
      buildMeetingUrl({
        roomSlug: "openbot-sync",
        customUrl: "https://meet.example.com/team",
      }),
    ).toBe("https://meet.example.com/team");
    expect(
      buildMeetingUrl({
        roomSlug: "openbot-sync",
        customUrl: "javascript:alert(1)",
      }),
    ).toBe("https://meet.jit.si/openbot-sync");
  });

  test("buildMeetingSummaryPrompt includes title, bot co-host, and notes", () => {
    const [room] = starterMeetings();
    expect(room).toBeDefined();
    if (!room) return;
    const prompt = buildMeetingSummaryPrompt(room);
    expect(prompt).toContain(room.title);
    expect(prompt).toContain(room.botName);
    expect(prompt).toContain("Meeting notes:");
  });
});
