import { timingSafeEqual } from "node:crypto";
import { after, NextResponse, type NextRequest } from "next/server";
import { z } from "zod";
import { generateReply } from "@/lib/bot";
import {
  getRecentMessages,
  MESSAGE_TYPE,
  sendMessage,
  setConversationStatus,
} from "@/lib/chatwoot";
import { DEFAULT_HANDOFF_MESSAGE, loadClient } from "@/lib/clients";

export const runtime = "nodejs";
export const maxDuration = 60;

// الحقول اللي نحتاجها بس من حدث message_created
const EventSchema = z.object({
  event: z.string(),
  id: z.number().int(),
  message_type: z.string().optional(),
  private: z.boolean().optional(),
  account: z.object({ id: z.number().int().positive() }),
  conversation: z.object({ id: z.number().int().positive(), status: z.string() }),
});

/** السر المشترك: بالرابط (?secret=) أو بترويسة x-webhook-secret. بدون WEBHOOK_SECRET نرفض كل شي. */
function secretOk(req: NextRequest): boolean {
  const expected = process.env.WEBHOOK_SECRET;
  if (!expected) return false;
  const given = Buffer.from(
    req.headers.get("x-webhook-secret") ?? req.nextUrl.searchParams.get("secret") ?? "",
  );
  const want = Buffer.from(expected);
  return given.length === want.length && timingSafeEqual(given, want);
}

/** للسجلات: نوع الخطأ وكود الحالة بس، بدون أي محتوى ممكن يكون فيه كلام العميل. */
function errInfo(err: unknown): string {
  if (!(err instanceof Error)) return "unknown";
  const status = (err as { status?: unknown }).status;
  return typeof status === "number" ? `${err.name} status=${status}` : err.name;
}

const ignored = (reason: string) => NextResponse.json({ status: "ignored", reason });

export async function POST(req: NextRequest) {
  if (!secretOk(req)) {
    return NextResponse.json({ error: "unauthorized" }, { status: 401 });
  }

  const parsed = EventSchema.safeParse(await req.json().catch(() => null));
  if (!parsed.success) {
    return NextResponse.json({ error: "invalid payload" }, { status: 400 });
  }
  const event = parsed.data;

  if (event.event !== "message_created") return ignored("not message_created");
  if (event.message_type !== "incoming") return ignored("not an incoming message");
  if (event.private) return ignored("private note");
  if (event.conversation.status !== "pending") return ignored("conversation not pending");

  // نرد على Chatwoot فوراً ونكمل الشغل بعد الرد، عشان الـ webhook ما ياخذ timeout
  after(() =>
    handleMessage(event.account.id, event.conversation.id, event.id).catch((err) =>
      console.error(`[chatwoot-bot] unhandled: ${errInfo(err)}`),
    ),
  );
  return NextResponse.json({ status: "accepted" });
}

export function GET() {
  return NextResponse.json({ status: "ok" });
}

async function handoff(accountId: number, conversationId: number, message: string, reason: string) {
  console.info(`[chatwoot-bot] handoff account=${accountId} conversation=${conversationId}: ${reason}`);
  // الأهم إن المحادثة توصل للموظفين حتى لو رسالة التحويل ما انرسلت
  await sendMessage(accountId, conversationId, message).catch((err) =>
    console.error(
      `[chatwoot-bot] handoff message failed account=${accountId} conversation=${conversationId}: ${errInfo(err)}`,
    ),
  );
  await setConversationStatus(accountId, conversationId, "open");
}

async function handleMessage(accountId: number, conversationId: number, messageId: number) {
  let handoffMessage = DEFAULT_HANDOFF_MESSAGE;
  try {
    const kb = await loadClient(accountId);
    if (!kb) {
      return await handoff(accountId, conversationId, handoffMessage, "no_client_file");
    }
    handoffMessage = kb.handoff_message;

    const history = await getRecentMessages(accountId, conversationId, 20);

    // إذا العميل طرش رسالة أحدث، الـ webhook مالها هو اللي بيرد (نتفادى ردين)
    const newerIncoming = history.some(
      (m) => m.id > messageId && m.message_type === MESSAGE_TYPE.incoming && !m.private,
    );
    if (newerIncoming) return;

    const decision = await generateReply(kb, history);
    if (decision.action === "reply") {
      await sendMessage(accountId, conversationId, decision.message);
    } else {
      await handoff(accountId, conversationId, handoffMessage, decision.reason);
    }
  } catch (err) {
    console.error(
      `[chatwoot-bot] error account=${accountId} conversation=${conversationId}: ${errInfo(err)}`,
    );
    // أي عطل (Claude أو Chatwoot): لا نخلي العميل معلق، نحوله لموظف
    await handoff(accountId, conversationId, handoffMessage, "internal_error").catch((e) =>
      console.error(
        `[chatwoot-bot] handoff failed account=${accountId} conversation=${conversationId}: ${errInfo(e)}`,
      ),
    );
  }
}
