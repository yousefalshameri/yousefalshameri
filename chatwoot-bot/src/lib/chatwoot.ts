/** عميل بسيط لـ Chatwoot Application API باستخدام توكن الـ Agent Bot. */

export type ConversationStatus = "open" | "resolved" | "pending" | "snoozed";

/** الرسالة مثل ما ترجع من GET .../messages (message_type رقم: 0 وارد، 1 صادر، 2 نشاط، 3 قالب). */
export interface ChatwootMessage {
  id: number;
  content: string | null;
  message_type: number;
  private: boolean;
  created_at: number;
}

export const MESSAGE_TYPE = { incoming: 0, outgoing: 1, activity: 2, template: 3 } as const;

export class ChatwootError extends Error {
  constructor(
    public readonly status: number,
    message: string,
  ) {
    super(message);
    this.name = "ChatwootError";
  }
}

function config() {
  const url = process.env.CHATWOOT_URL;
  const token = process.env.CHATWOOT_BOT_TOKEN;
  if (!url || !token) {
    throw new Error("CHATWOOT_URL و CHATWOOT_BOT_TOKEN لازم ينحطون في .env");
  }
  return { baseUrl: url.replace(/\/+$/, ""), token };
}

async function request<T>(
  accountId: number,
  conversationId: number,
  path: string,
  init?: { method: "POST"; body: unknown },
): Promise<T> {
  const { baseUrl, token } = config();
  const res = await fetch(
    `${baseUrl}/api/v1/accounts/${accountId}/conversations/${conversationId}/${path}`,
    {
      method: init?.method ?? "GET",
      headers: {
        api_access_token: token,
        ...(init ? { "Content-Type": "application/json" } : {}),
      },
      body: init ? JSON.stringify(init.body) : undefined,
      signal: AbortSignal.timeout(15_000),
    },
  );
  if (!res.ok) {
    const text = await res.text().catch(() => "");
    throw new ChatwootError(res.status, `Chatwoot ${path} → ${res.status} ${text.slice(0, 200)}`);
  }
  return (await res.json()) as T;
}

/** آخر الرسائل بالمحادثة (Chatwoot يرجع آخر 20) مرتبة من الأقدم للأحدث. */
export async function getRecentMessages(
  accountId: number,
  conversationId: number,
  limit = 20,
): Promise<ChatwootMessage[]> {
  const data = await request<{ payload: ChatwootMessage[] }>(accountId, conversationId, "messages");
  return [...(data.payload ?? [])].sort((a, b) => a.id - b.id).slice(-limit);
}

export async function sendMessage(
  accountId: number,
  conversationId: number,
  content: string,
): Promise<void> {
  await request(accountId, conversationId, "messages", {
    method: "POST",
    body: { content, message_type: "outgoing", private: false },
  });
}

export async function setConversationStatus(
  accountId: number,
  conversationId: number,
  status: ConversationStatus,
): Promise<void> {
  await request(accountId, conversationId, "toggle_status", {
    method: "POST",
    body: { status },
  });
}
