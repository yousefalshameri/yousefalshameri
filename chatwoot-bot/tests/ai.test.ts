import { describe, expect, it } from "vitest";
import { buildSystemPrompt, toClaudeMessages } from "@/lib/ai";
import type { ChatwootMessage } from "@/lib/chatwoot";
import { loadKnowledge } from "@/lib/knowledge";

let id = 0;
const msg = (message_type: number, content: string | null, extra: Partial<ChatwootMessage> = {}) =>
  ({ id: ++id, content, message_type, private: false, created_at: 0, ...extra }) as ChatwootMessage;

describe("toClaudeMessages", () => {
  it("يحول الوارد user والصادر assistant ويدمج المتتالي", () => {
    const out = toClaudeMessages([
      msg(0, "السلام عليكم"),
      msg(0, "عندكم توصيل؟"),
      msg(1, "وعليكم السلام، اي نعم"),
      msg(0, "كم؟"),
    ]);
    expect(out).toEqual([
      { role: "user", content: "السلام عليكم\nعندكم توصيل؟" },
      { role: "assistant", content: "وعليكم السلام، اي نعم" },
      { role: "user", content: "كم؟" },
    ]);
  });

  it("يتجاهل النشاط والملاحظات الخاصة والفاضي والرد اللي بالبداية", () => {
    const out = toClaudeMessages([
      msg(1, "رسالة ترحيب"),
      msg(2, "Conversation was marked pending"),
      msg(1, "ملاحظة داخلية", { private: true }),
      msg(0, null),
      msg(0, "هلا"),
    ]);
    expect(out).toEqual([{ role: "user", content: "هلا" }]);
  });

  it("يرجع null إذا آخر رسالة مو من العميل", () => {
    expect(toClaudeMessages([msg(0, "هلا"), msg(1, "حياك")])).toBeNull();
    expect(toClaudeMessages([])).toBeNull();
  });
});

describe("buildSystemPrompt", () => {
  it("يحط معلومات المحل كلها بالبرومبت", async () => {
    const kb = (await loadKnowledge(1))!;
    const prompt = buildSystemPrompt(kb);
    expect(prompt).toContain(kb.shop_name);
    expect(prompt).toContain(kb.working_hours);
    expect(prompt).toContain(kb.delivery);
    for (const p of kb.prices) expect(prompt).toContain(`${p.item}: ${p.price}`);
    for (const i of kb.reply_instructions) expect(prompt).toContain(i);
  });
});
