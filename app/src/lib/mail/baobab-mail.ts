import { z } from "zod";

export const BAOBAB_MAIL_DEFAULT_API_URL = "https://baobabmail.dev/api";
export const BAOBAB_MAIL_MCP_URL = "https://baobabmail.dev/api/mcp";
export const BAOBAB_MAIL_TEST_DELIVERED = "delivered@baobabmail.dev";

export const BotMailboxSchema = z.object({
  id: z.string().min(1),
  address: z.string().email(),
  displayName: z.string().min(1),
  botId: z.string().nullable(),
  botName: z.string().min(1),
  requireApprovalToReply: z.boolean().default(true),
  createdAt: z.string(),
});

export type BotMailbox = z.infer<typeof BotMailboxSchema>;

export const MailRecordSchema = z.object({
  id: z.string().min(1),
  from: z.string().min(1),
  to: z.array(z.string().email()).min(1),
  subject: z.string().min(1),
  body: z.string(),
  status: z.enum(["sent", "queued", "failed"]),
  providerId: z.string().optional(),
  error: z.string().optional(),
  sentAt: z.string(),
});

export type MailRecord = z.infer<typeof MailRecordSchema>;

export interface BaobabMailConfig {
  apiUrl: string;
  apiKey: string;
  defaultDomain: string;
}

export interface SendBaobabEmailInput {
  from: string;
  to: string[];
  subject: string;
  text: string;
  html?: string;
}

export interface SendBaobabEmailResult {
  ok: boolean;
  id?: string;
  status: number;
  error?: string;
}

function escapeHtml(text: string): string {
  return text
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

export function plainTextToHtml(text: string): string {
  return `<p>${escapeHtml(text).replace(/\n\n+/g, "</p><p>").replace(/\n/g, "<br />")}</p>`;
}

/**
 * Sends a transactional or agentic email through the Baobab Mail REST API
 * (`POST https://baobabmail.dev/api/emails`).
 */
export async function sendBaobabEmail(
  config: Pick<BaobabMailConfig, "apiUrl" | "apiKey">,
  input: SendBaobabEmailInput,
  fetchImpl: typeof fetch = fetch,
): Promise<SendBaobabEmailResult> {
  const apiUrl = (config.apiUrl || BAOBAB_MAIL_DEFAULT_API_URL).replace(
    /\/+$/,
    "",
  );
  if (!config.apiKey.trim()) {
    return {
      ok: false,
      status: 0,
      error: "Add your Baobab Mail API key in the Setup tab before sending.",
    };
  }
  const recipients = input.to
    .map((r) => r.trim())
    .filter((r) => r.length > 0);
  if (recipients.length === 0) {
    return {
      ok: false,
      status: 0,
      error: "Enter at least one recipient email address.",
    };
  }
  if (!input.subject.trim()) {
    return {
      ok: false,
      status: 0,
      error: "Enter a subject line.",
    };
  }

  try {
    const response = await fetchImpl(`${apiUrl}/emails`, {
      method: "POST",
      headers: {
        Authorization: `Bearer ${config.apiKey.trim()}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        from: input.from.trim(),
        to: recipients,
        subject: input.subject.trim(),
        text: input.text,
        html: input.html ?? plainTextToHtml(input.text),
      }),
    });

    const data = (await response.json().catch(() => ({}))) as {
      id?: string;
      message?: string;
      error?: string;
    };

    if (!response.ok) {
      return {
        ok: false,
        status: response.status,
        error:
          data.error ??
          data.message ??
          `Baobab Mail responded with HTTP ${response.status}.`,
      };
    }

    return {
      ok: true,
      status: response.status,
      id: data.id,
    };
  } catch (err) {
    return {
      ok: false,
      status: 0,
      error:
        err instanceof Error
          ? err.message
          : "Could not reach Baobab Mail API.",
    };
  }
}

const MAILBOX_PREFIX = "openbot.baobab-mail.mailboxes.v1";
const LOG_PREFIX = "openbot.baobab-mail.log.v1";
const SETTINGS_PREFIX = "openbot.baobab-mail.settings.v1";
const SESSION_KEY_PREFIX = "openbot.baobab-mail.apikey.v1";

export function defaultMailboxes(domain = "yourdomain.com"): BotMailbox[] {
  const now = new Date().toISOString();
  return [
    {
      id: "mb-chief-of-staff",
      address: `chief-of-staff@${domain}`,
      displayName: "Chief of Staff",
      botId: null,
      botName: "Chief of Staff",
      requireApprovalToReply: true,
      createdAt: now,
    },
    {
      id: "mb-support",
      address: `support-bot@${domain}`,
      displayName: "Support Bot",
      botId: null,
      botName: "Support Bot",
      requireApprovalToReply: true,
      createdAt: now,
    },
  ];
}

export function loadMailboxes(orgId?: string): BotMailbox[] {
  if (typeof window === "undefined") return defaultMailboxes();
  try {
    const raw = window.localStorage.getItem(
      `${MAILBOX_PREFIX}:${orgId ?? "default"}`,
    );
    if (!raw) return defaultMailboxes();
    const parsed = z.array(BotMailboxSchema).safeParse(JSON.parse(raw));
    return parsed.success && parsed.data.length > 0
      ? parsed.data
      : defaultMailboxes();
  } catch {
    return defaultMailboxes();
  }
}

export function saveMailboxes(mailboxes: BotMailbox[], orgId?: string): void {
  if (typeof window === "undefined") return;
  try {
    window.localStorage.setItem(
      `${MAILBOX_PREFIX}:${orgId ?? "default"}`,
      JSON.stringify(mailboxes),
    );
  } catch {
    // Ignore quota errors.
  }
}

export function loadMailLog(orgId?: string): MailRecord[] {
  if (typeof window === "undefined") return [];
  try {
    const raw = window.localStorage.getItem(
      `${LOG_PREFIX}:${orgId ?? "default"}`,
    );
    if (!raw) return [];
    const parsed = z.array(MailRecordSchema).safeParse(JSON.parse(raw));
    return parsed.success ? parsed.data : [];
  } catch {
    return [];
  }
}

export function saveMailLog(records: MailRecord[], orgId?: string): void {
  if (typeof window === "undefined") return;
  try {
    window.localStorage.setItem(
      `${LOG_PREFIX}:${orgId ?? "default"}`,
      JSON.stringify(records.slice(0, 50)),
    );
  } catch {
    // Ignore quota errors.
  }
}

export function loadMailSettings(
  orgId?: string,
): Pick<BaobabMailConfig, "apiUrl" | "defaultDomain"> {
  const fallback = {
    apiUrl: BAOBAB_MAIL_DEFAULT_API_URL,
    defaultDomain: "yourdomain.com",
  };
  if (typeof window === "undefined") return fallback;
  try {
    const raw = window.localStorage.getItem(
      `${SETTINGS_PREFIX}:${orgId ?? "default"}`,
    );
    if (!raw) return fallback;
    const parsed = z
      .object({ apiUrl: z.string().url(), defaultDomain: z.string().min(1) })
      .safeParse(JSON.parse(raw));
    return parsed.success ? parsed.data : fallback;
  } catch {
    return fallback;
  }
}

export function saveMailSettings(
  settings: Pick<BaobabMailConfig, "apiUrl" | "defaultDomain">,
  orgId?: string,
): void {
  if (typeof window === "undefined") return;
  try {
    window.localStorage.setItem(
      `${SETTINGS_PREFIX}:${orgId ?? "default"}`,
      JSON.stringify(settings),
    );
  } catch {
    // Ignore quota errors.
  }
}

/** Keeps the Baobab Mail API key in sessionStorage only so it clears when the tab closes. */
export function loadSessionApiKey(orgId?: string): string {
  if (typeof window === "undefined") return "";
  try {
    return (
      window.sessionStorage.getItem(
        `${SESSION_KEY_PREFIX}:${orgId ?? "default"}`,
      ) ?? ""
    );
  } catch {
    return "";
  }
}

export function saveSessionApiKey(key: string, orgId?: string): void {
  if (typeof window === "undefined") return;
  try {
    const k = `${SESSION_KEY_PREFIX}:${orgId ?? "default"}`;
    if (key.trim()) window.sessionStorage.setItem(k, key.trim());
    else window.sessionStorage.removeItem(k);
  } catch {
    // Ignore storage errors.
  }
}
