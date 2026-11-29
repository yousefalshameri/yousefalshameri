import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  ChatwootError,
  getRecentMessages,
  sendMessage,
  setConversationStatus,
} from "@/lib/chatwoot";

const fetchMock = vi.fn();

function json(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), { status });
}

beforeEach(() => {
  vi.stubEnv("CHATWOOT_URL", "https://chat.example.com/");
  vi.stubEnv("CHATWOOT_BOT_TOKEN", "bot-token");
  vi.stubGlobal("fetch", fetchMock);
});
afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
  fetchMock.mockReset();
});

describe("chatwoot client", () => {
  it("يسحب الرسائل مرتبة ويقص على آخر 20", async () => {
    const payload = Array.from({ length: 25 }, (_, i) => ({
      id: 25 - i,
      content: `m${25 - i}`,
      message_type: 0,
      private: false,
      created_at: 0,
    }));
    fetchMock.mockResolvedValue(json({ meta: {}, payload }));

    const msgs = await getRecentMessages(1, 42);

    expect(msgs).toHaveLength(20);
    expect(msgs[0].id).toBe(6);
    expect(msgs.at(-1)?.id).toBe(25);
    const [url, init] = fetchMock.mock.calls[0];
    expect(url).toBe("https://chat.example.com/api/v1/accounts/1/conversations/42/messages");
    expect(init.method).toBe("GET");
    expect(init.headers.api_access_token).toBe("bot-token");
  });

  it("يرسل رسالة outgoing", async () => {
    fetchMock.mockResolvedValue(json({ id: 1 }));
    await sendMessage(1, 42, "هلا");
    const [url, init] = fetchMock.mock.calls[0];
    expect(url).toMatch(/\/conversations\/42\/messages$/);
    expect(JSON.parse(init.body)).toEqual({
      content: "هلا",
      message_type: "outgoing",
      private: false,
    });
  });

  it("يغير حالة المحادثة", async () => {
    fetchMock.mockResolvedValue(json({ payload: { success: true } }));
    await setConversationStatus(1, 42, "open");
    const [url, init] = fetchMock.mock.calls[0];
    expect(url).toMatch(/\/conversations\/42\/toggle_status$/);
    expect(JSON.parse(init.body)).toEqual({ status: "open" });
  });

  it("يرمي ChatwootError إذا الرد مو 2xx", async () => {
    fetchMock.mockResolvedValue(json({ error: "unauthorized" }, 401));
    await expect(sendMessage(1, 42, "x")).rejects.toBeInstanceOf(ChatwootError);
  });

  it("يرمي خطأ واضح إذا المتغيرات ناقصة", async () => {
    vi.stubEnv("CHATWOOT_BOT_TOKEN", "");
    await expect(sendMessage(1, 42, "x")).rejects.toThrow(/CHATWOOT_BOT_TOKEN/);
  });
});
