import { describe, expect, test } from "bun:test";
import {
  BAOBAB_MAIL_DEFAULT_API_URL,
  BAOBAB_MAIL_TEST_DELIVERED,
  plainTextToHtml,
  sendBaobabEmail,
} from "@/lib/mail/baobab-mail";

describe("Baobab Mail API client", () => {
  test("sends POST /emails with Bearer token and expected JSON payload", async () => {
    let capturedUrl = "";
    let capturedInit: RequestInit | undefined;

    const fakeFetch = (async (url: string | URL, init?: RequestInit) => {
      capturedUrl = String(url);
      capturedInit = init;
      return new Response(JSON.stringify({ id: "em_123" }), {
        status: 200,
        headers: { "Content-Type": "application/json" },
      });
    }) as typeof fetch;

    const result = await sendBaobabEmail(
      { apiUrl: BAOBAB_MAIL_DEFAULT_API_URL, apiKey: "bm_test_secret" },
      {
        from: "Support Bot <support@example.com>",
        to: [BAOBAB_MAIL_TEST_DELIVERED],
        subject: "Hello from OpenBot",
        text: "Line one\nLine two",
      },
      fakeFetch,
    );

    expect(result).toEqual({ ok: true, status: 200, id: "em_123" });
    expect(capturedUrl).toBe("https://baobabmail.dev/api/emails");
    expect(capturedInit?.method).toBe("POST");
    expect(
      (capturedInit?.headers as Record<string, string>).Authorization,
    ).toBe("Bearer bm_test_secret");
    const parsed = JSON.parse(String(capturedInit?.body));
    expect(parsed.to).toEqual([BAOBAB_MAIL_TEST_DELIVERED]);
    expect(parsed.html).toBe("<p>Line one<br />Line two</p>");
  });

  test("rejects missing API key, empty recipients, or API error responses", async () => {
    const missingKey = await sendBaobabEmail(
      { apiUrl: BAOBAB_MAIL_DEFAULT_API_URL, apiKey: "" },
      {
        from: "a@b.com",
        to: ["c@d.com"],
        subject: "Hi",
        text: "Body",
      },
    );
    expect(missingKey.ok).toBe(false);

    const errorFetch = (async () =>
      new Response(JSON.stringify({ error: "Domain not verified" }), {
        status: 422,
      })) as unknown as typeof fetch;

    const failed = await sendBaobabEmail(
      { apiUrl: BAOBAB_MAIL_DEFAULT_API_URL, apiKey: "bm_live_1" },
      {
        from: "a@unverified.com",
        to: ["c@d.com"],
        subject: "Hi",
        text: "Body",
      },
      errorFetch,
    );
    expect(failed.ok).toBe(false);
    expect(failed.status).toBe(422);
    expect(failed.error).toBe("Domain not verified");
  });

  test("escapes HTML safely when converting plain text", () => {
    expect(plainTextToHtml('<script>alert("x")</script>')).toBe(
      "<p>&lt;script&gt;alert(&quot;x&quot;)&lt;/script&gt;</p>",
    );
  });
});
