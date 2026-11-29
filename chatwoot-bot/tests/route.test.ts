import { NextRequest } from "next/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import fixture from "./fixtures/message-created.json";

// after() يشتغل بعد الرد في Next؛ بالاختبار نجمع الشغل المؤجل وننتظره بنفسنا
const deferred: Promise<unknown>[] = [];
vi.mock("next/server", async (importOriginal) => ({
  ...(await importOriginal<typeof import("next/server")>()),
  after: (fn: () => Promise<unknown>) => void deferred.push(fn()),
}));

const generateReply = vi.fn();
vi.mock("@/lib/bot", () => ({ generateReply: (...a: unknown[]) => generateReply(...a) }));

import { POST } from "@/app/api/chatwoot/route";

type Payload = typeof fixture;
const fetchMock = vi.fn();

const history = [
  { id: 101, content: "السلام عليكم", message_type: 0, private: false, created_at: 1 },
  { id: 102, content: "وعليكم السلام حياك", message_type: 1, private: false, created_at: 2 },
  { id: 105, content: fixture.content, message_type: 0, private: false, created_at: 3 },
];

/** Chatwoot وهمي: يرد على GET بالرسائل ويسجل كل POST. */
function fakeChatwoot(messages: unknown[] = history) {
  fetchMock.mockImplementation(async (_url: string, init: RequestInit) =>
    Response.json(init.method === "GET" ? { meta: {}, payload: messages } : { id: 1 }),
  );
}

function calls() {
  return fetchMock.mock.calls.map(([url, init]) => ({
    method: init.method as string,
    path: new URL(url).pathname.replace("/api/v1/accounts/", ""),
    body: init.body ? JSON.parse(init.body as string) : undefined,
  }));
}

async function post(payload: unknown, query = "?secret=s3cret", headers: Record<string, string> = {}) {
  const res = await POST(
    new NextRequest(`http://localhost/api/chatwoot${query}`, {
      method: "POST",
      headers,
      body: typeof payload === "string" ? payload : JSON.stringify(payload),
    }),
  );
  await Promise.all(deferred.splice(0));
  return { status: res.status, body: await res.json() };
}

const withConv = (c: Partial<Payload["conversation"]>): Payload => ({
  ...fixture,
  conversation: { ...fixture.conversation, ...c },
});

beforeEach(() => {
  vi.stubEnv("CHATWOOT_URL", "https://chat.example.com");
  vi.stubEnv("CHATWOOT_BOT_TOKEN", "bot-token");
  vi.stubEnv("WEBHOOK_SECRET", "s3cret");
  vi.stubGlobal("fetch", fetchMock);
  vi.spyOn(console, "error").mockImplementation(() => {});
  vi.spyOn(console, "info").mockImplementation(() => {});
  fakeChatwoot();
});
afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  fetchMock.mockReset();
  generateReply.mockReset();
});

describe("POST /api/chatwoot — الفلترة", () => {
  it.each([
    ["حدث غير message_created", { ...fixture, event: "conversation_updated" }],
    ["رسالة outgoing", { ...fixture, message_type: "outgoing" }],
    ["ملاحظة خاصة", { ...fixture, private: true }],
    ["محادثة open", withConv({ status: "open" })],
    ["محادثة resolved", withConv({ status: "resolved" })],
  ])("يتجاهل: %s", async (_name, payload) => {
    const { status, body } = await post(payload);
    expect(status).toBe(200);
    expect(body.status).toBe("ignored");
    expect(fetchMock).not.toHaveBeenCalled();
    expect(generateReply).not.toHaveBeenCalled();
  });

  it("يرجع 400 على payload خربان", async () => {
    expect((await post("not json")).status).toBe(400);
    expect((await post({ event: "message_created" })).status).toBe(400);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("يرفض بدون السر الصحيح، ويقبله من الرابط أو الترويسة", async () => {
    generateReply.mockResolvedValue({ action: "reply", message: "هلا" });

    expect((await post(fixture, "")).status).toBe(401);
    expect((await post(fixture, "?secret=wrong!")).status).toBe(401);
    expect((await post(fixture, "", { "x-webhook-secret": "nope" })).status).toBe(401);
    expect(fetchMock).not.toHaveBeenCalled();
    expect(generateReply).not.toHaveBeenCalled();

    expect((await post(fixture, "?secret=s3cret")).body.status).toBe("accepted");
    expect((await post(fixture, "", { "x-webhook-secret": "s3cret" })).body.status).toBe("accepted");
  });

  it("يرفض كل شي إذا WEBHOOK_SECRET مو محطوط", async () => {
    vi.stubEnv("WEBHOOK_SECRET", "");
    expect((await post(fixture, "")).status).toBe(401);
    expect((await post(fixture, "?secret=")).status).toBe(401);
    expect(fetchMock).not.toHaveBeenCalled();
  });
});

describe("POST /api/chatwoot — الرد", () => {
  it("يسحب الرسائل، يعطيها لـ Claude مع معلومات الحساب، ويرسل الرد", async () => {
    generateReply.mockResolvedValue({ action: "reply", message: "عطر العود الملكي بـ 18 د.ك 🌹" });

    const { status, body } = await post(fixture);

    expect(status).toBe(200);
    expect(body.status).toBe("accepted");
    const [kb, passedHistory] = generateReply.mock.calls[0];
    expect(kb.shop_name).toBe("محل تجريبي للعطور");
    expect(passedHistory).toEqual(history);
    expect(calls()).toEqual([
      { method: "GET", path: "1/conversations/42/messages", body: undefined },
      {
        method: "POST",
        path: "1/conversations/42/messages",
        body: { content: "عطر العود الملكي بـ 18 د.ك 🌹", message_type: "outgoing", private: false },
      },
    ]);
  });

  it("ما يعطي Claude أكثر من آخر 20 رسالة", async () => {
    const long = Array.from({ length: 30 }, (_, i) => ({
      id: 76 + i, content: `m${i}`, message_type: i % 2, private: false, created_at: i,
    }));
    fakeChatwoot(long);
    generateReply.mockResolvedValue({ action: "reply", message: "تم" });

    await post(fixture);

    const passed = generateReply.mock.calls[0][1];
    expect(passed).toHaveLength(20);
    expect(passed.at(-1).id).toBe(105);
  });

  it("ما يرد إذا العميل طرش رسالة أحدث (الـ webhook الثاني يتكفل)", async () => {
    fakeChatwoot([...history, { id: 106, content: "؟", message_type: 0, private: false, created_at: 4 }]);

    await post(fixture);

    expect(generateReply).not.toHaveBeenCalled();
    expect(calls().filter((c) => c.method === "POST")).toEqual([]);
  });
});

describe("POST /api/chatwoot — التحويل لموظف", () => {
  const handoffCalls = (message: string) => [
    {
      method: "POST",
      path: "1/conversations/42/messages",
      body: { content: message, message_type: "outgoing", private: false },
    },
    { method: "POST", path: "1/conversations/42/toggle_status", body: { status: "open" } },
  ];
  const KB_HANDOFF = "لحظات من فضلك، بحولك على أحد الموظفين وبيرد عليك بأقرب وقت 🙏";

  it("إذا Claude قرر handoff: يرسل رسالة التحويل ويفتح المحادثة", async () => {
    generateReply.mockResolvedValue({ action: "handoff", reason: "model_handoff" });

    await post({ ...fixture, content: "ابي اكلم موظف" });

    expect(calls().slice(1)).toEqual(handoffCalls(KB_HANDOFF));
  });

  it("إذا Claude طاح: يحول لموظف بدل ما يخلي العميل معلق", async () => {
    generateReply.mockRejectedValue(new Error("anthropic down"));

    const { status } = await post(fixture);

    expect(status).toBe(200);
    expect(calls().slice(1)).toEqual(handoffCalls(KB_HANDOFF));
  });

  it("ما يسجل محتوى رسائل العميل في السجلات", async () => {
    const SECRET_TEXT = "رقمي 55512345 وعنواني الجهراء";
    fakeChatwoot([{ id: 105, content: SECRET_TEXT, message_type: 0, private: false, created_at: 1 }]);
    generateReply.mockRejectedValue(new Error(`failed on: ${SECRET_TEXT}`));

    await post({ ...fixture, content: SECRET_TEXT });

    const logged = [console.error, console.info]
      .flatMap((fn) => vi.mocked(fn).mock.calls)
      .map((args) => args.map(String).join(" "))
      .join("\n");
    expect(logged).toContain("conversation=42");
    expect(logged).not.toContain("55512345");
    expect(logged).not.toContain("الجهراء");
  });

  it("إذا الحساب ما له ملف معلومات: يحول مباشرة بدون ما ينادي Claude", async () => {
    await post({ ...fixture, account: { id: 999, name: "x" } });

    expect(generateReply).not.toHaveBeenCalled();
    expect(calls().map((c) => c.path)).toEqual([
      "999/conversations/42/messages",
      "999/conversations/42/toggle_status",
    ]);
  });

  it("يفتح المحادثة حتى لو رسالة التحويل فشلت", async () => {
    generateReply.mockResolvedValue({ action: "handoff", reason: "model_handoff" });
    fetchMock.mockImplementation(async (url: string, init: RequestInit) => {
      if (init.method === "GET") return Response.json({ payload: history });
      if (url.endsWith("/messages")) return new Response("boom", { status: 500 });
      return Response.json({});
    });

    await post(fixture);

    expect(calls().at(-1)).toEqual({
      method: "POST",
      path: "1/conversations/42/toggle_status",
      body: { status: "open" },
    });
  });
});
