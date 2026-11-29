# Chatwoot Bot

خدمة Agent Bot خارجية لـ Chatwoot: تستقبل `message_created` عبر webhook وترد على العميل بـ Claude من قاعدة معلومات خاصة بكل حساب، وتحول المحادثة لموظف إذا السؤال خارج المعلومات.

## التشغيل

```bash
cp .env.example .env.local   # عب CHATWOOT_URL و CHATWOOT_BOT_TOKEN و ANTHROPIC_API_KEY
npm install
npm run dev                  # http://localhost:3000/api/chatwoot
npm test
```

## الربط مع Chatwoot

1. Settings → Bots → Add Bot، وحط الـ Webhook URL:
   `https://<domain>/api/chatwoot?secret=<CHATWOOT_WEBHOOK_SECRET>`
2. انسخ Access Token مال البوت إلى `CHATWOOT_BOT_TOKEN`.
3. اربط البوت بالـ Inbox (Inbox Settings → Bot Configuration). المحادثات الجديدة تصير `pending` والبوت يرد عليها.

## إضافة عميل جديد

انسخ `knowledge/1.json` إلى `knowledge/<account_id>.json` وعدل المعلومات. الحساب اللي ما له ملف تتحول محادثاته لموظف مباشرة.

## سير العمل

| الحالة | التصرف |
|---|---|
| الحدث مو `message_created` / الرسالة مو `incoming` / المحادثة مو `pending` | تجاهل |
| الجواب موجود بقاعدة المعلومات | رد بالخليجي |
| خارج المعلومات، طلب موظف، شكوى | رسالة تحويل + الحالة `open` |
| عطل في Claude أو Chatwoot | رسالة تحويل + الحالة `open` |

المسار يرد `200` على Chatwoot فوراً ويكمل المعالجة بعد الرد (`after`)، فالاستضافة لازم تدعمه (Vercel أو `next start`).
