#!/usr/bin/env bash
# ============================================================
# تركيب Chatwoot (النسخة المجتمعية) على سيرفر Ubuntu/Debian
# مع HTTPS تلقائي (Caddy) ونسخ احتياطي يومي لقاعدة البيانات.
#
# الاستخدام (كـ root على سيرفر جديد):
#   bash install.sh chat.example.com you@example.com
#
# قبل التشغيل: وجّه سجل A للدومين على IP السيرفر،
# وتأكد أن المنافذ 80 و 443 مفتوحة.
#
# ملف الـ compose مبني على docker-compose.production.yaml
# الرسمي من مستودع chatwoot/chatwoot، مع إضافة Caddy
# وإخفاء منافذ Postgres و Redis عن الخارج.
# ============================================================
set -euo pipefail

DOMAIN="${1:-}"
EMAIL="${2:-}"
APP_DIR="${APP_DIR:-/opt/chatwoot}"
# النسخة المجتمعية (بدون مجلد enterprise). للتثبيت على إصدار محدد:
#   CHATWOOT_IMAGE=chatwoot/chatwoot:vX.Y.Z-ce bash install.sh ...
CHATWOOT_IMAGE="${CHATWOOT_IMAGE:-chatwoot/chatwoot:latest-ce}"

say()  { printf '\n\033[1;32m==> %s\033[0m\n' "$*"; }
fail() { printf '\n\033[1;31mخطأ: %s\033[0m\n' "$*" >&2; exit 1; }

[[ -n "$DOMAIN" && -n "$EMAIL" ]] || fail "الاستخدام: bash install.sh <الدومين> <الإيميل>"
[[ "$DOMAIN" =~ ^[A-Za-z0-9.-]+\.[A-Za-z]{2,}$ ]] || fail "الدومين غير صالح: $DOMAIN"
[[ "$EMAIL" =~ ^[^@[:space:]]+@[^@[:space:]]+\.[^@[:space:]]+$ ]] || fail "الإيميل غير صالح: $EMAIL"
[[ "$(id -u)" -eq 0 ]] || fail "شغّل السكربت كـ root (أو بـ sudo)"
[[ ! -f "$APP_DIR/.env" ]] || fail "يوجد تركيب سابق في $APP_DIR. لن أكتب فوقه حتى لا تضيع كلمات السر."

command -v curl >/dev/null || { apt-get update -y && apt-get install -y curl; }
command -v openssl >/dev/null || { apt-get update -y && apt-get install -y openssl; }

# ---------- 1) Docker ----------
if ! command -v docker >/dev/null; then
  say "تركيب Docker"
  curl -fsSL https://get.docker.com | sh
fi
docker compose version >/dev/null 2>&1 || fail "إضافة docker compose غير موجودة. ركّب docker-compose-plugin."

# ---------- 2) الملفات ----------
say "تجهيز الملفات في $APP_DIR"
mkdir -p "$APP_DIR/backups"
cd "$APP_DIR"
umask 077

SECRET_KEY_BASE="$(openssl rand -hex 64)"
POSTGRES_PASSWORD="$(openssl rand -hex 24)"
REDIS_PASSWORD="$(openssl rand -hex 24)"

cat > .env <<EOF
# ---- أساسي ----
SECRET_KEY_BASE=${SECRET_KEY_BASE}
FRONTEND_URL=https://${DOMAIN}
FORCE_SSL=true
DEFAULT_LOCALE=ar
# التسجيل العام مقفل: الحسابات تنشئها أنت من لوحة الـ Super Admin
ENABLE_ACCOUNT_SIGNUP=false

RAILS_ENV=production
NODE_ENV=production
INSTALLATION_ENV=docker
RAILS_MAX_THREADS=5
RAILS_LOG_TO_STDOUT=true
LOG_LEVEL=info

# ---- قاعدة البيانات و Redis ----
POSTGRES_HOST=postgres
POSTGRES_USERNAME=postgres
POSTGRES_PASSWORD=${POSTGRES_PASSWORD}
POSTGRES_DATABASE=chatwoot
REDIS_URL=redis://redis:6379
REDIS_PASSWORD=${REDIS_PASSWORD}

# ---- التخزين ----
ACTIVE_STORAGE_SERVICE=local

# ---- الإيميل (عبّيها بعدين: دعوات الفريق واستعادة كلمة السر تعتمد عليها) ----
MAILER_SENDER_EMAIL=Support <${EMAIL}>
SMTP_DOMAIN=${DOMAIN}
SMTP_ADDRESS=
SMTP_PORT=587
SMTP_USERNAME=
SMTP_PASSWORD=
SMTP_AUTHENTICATION=login
SMTP_ENABLE_STARTTLS_AUTO=true

# ---- للـ Caddy والـ compose ----
DOMAIN=${DOMAIN}
ACME_EMAIL=${EMAIL}
CHATWOOT_IMAGE=${CHATWOOT_IMAGE}
EOF

cat > docker-compose.yaml <<'EOF'
services:
  base: &base
    image: ${CHATWOOT_IMAGE}
    env_file: .env
    volumes:
      - storage_data:/app/storage

  rails:
    <<: *base
    depends_on:
      - postgres
      - redis
    environment:
      - NODE_ENV=production
      - RAILS_ENV=production
      - INSTALLATION_ENV=docker
    entrypoint: docker/entrypoints/rails.sh
    command: ['bundle', 'exec', 'rails', 's', '-p', '3000', '-b', '0.0.0.0']
    restart: always

  sidekiq:
    <<: *base
    depends_on:
      - postgres
      - redis
    environment:
      - NODE_ENV=production
      - RAILS_ENV=production
      - INSTALLATION_ENV=docker
    command: ['bundle', 'exec', 'sidekiq', '-C', 'config/sidekiq.yml']
    restart: always

  postgres:
    image: pgvector/pgvector:pg16
    restart: always
    volumes:
      - postgres_data:/var/lib/postgresql/data
    environment:
      - POSTGRES_DB=chatwoot
      - POSTGRES_USER=postgres
      - POSTGRES_PASSWORD=${POSTGRES_PASSWORD}

  redis:
    image: redis:alpine
    restart: always
    command: ["sh", "-c", "redis-server --requirepass \"$$REDIS_PASSWORD\""]
    env_file: .env
    volumes:
      - redis_data:/data

  caddy:
    image: caddy:2
    restart: always
    depends_on:
      - rails
    ports:
      - '80:80'
      - '443:443'
    environment:
      - DOMAIN=${DOMAIN}
      - ACME_EMAIL=${ACME_EMAIL}
    volumes:
      - ./Caddyfile:/etc/caddy/Caddyfile:ro
      - caddy_data:/data
      - caddy_config:/config

volumes:
  storage_data:
  postgres_data:
  redis_data:
  caddy_data:
  caddy_config:
EOF

cat > Caddyfile <<'EOF'
{
	email {$ACME_EMAIL}
}

{$DOMAIN} {
	encode gzip
	reverse_proxy rails:3000
}
EOF
chmod 644 Caddyfile docker-compose.yaml

# ---------- 3) التشغيل ----------
say "سحب الصور (ياخذ كم دقيقة)"
if ! docker compose pull; then
  fail "فشل سحب الصور. إذا المشكلة في وسم الصورة، عدّل CHATWOOT_IMAGE في $APP_DIR/.env (مثلاً chatwoot/chatwoot:latest) ثم نفّذ: cd $APP_DIR && docker compose pull"
fi

say "تجهيز قاعدة البيانات"
docker compose run --rm rails bundle exec rails db:chatwoot_prepare

say "تشغيل الخدمات"
docker compose up -d

# ---------- 4) النسخ الاحتياطي اليومي ----------
say "إعداد النسخ الاحتياطي اليومي (3:30 الفجر، يحتفظ بآخر 7 أيام)"
cat > "$APP_DIR/backup.sh" <<EOF
#!/usr/bin/env bash
set -euo pipefail
cd "$APP_DIR"
OUT="$APP_DIR/backups/chatwoot-\$(date +%F).sql.gz"
docker compose exec -T postgres pg_dump -U postgres chatwoot | gzip > "\$OUT.tmp"
mv "\$OUT.tmp" "\$OUT"
find "$APP_DIR/backups" -name 'chatwoot-*.sql.gz' -mtime +7 -delete
EOF
chmod 700 "$APP_DIR/backup.sh"
cat > /etc/cron.d/chatwoot-backup <<EOF
30 3 * * * root $APP_DIR/backup.sh >> /var/log/chatwoot-backup.log 2>&1
EOF
chmod 644 /etc/cron.d/chatwoot-backup

# ---------- 5) النهاية ----------
cat <<EOF

============================================================
 تم التركيب.

 1) افتح:  https://${DOMAIN}
    أول زيارة تطلب منك إنشاء حساب المدير (Super Admin).
    سوّه فوراً، قبل ما يوصل الرابط لأحد غيرك.

 2) عبّي بيانات SMTP في: ${APP_DIR}/.env
    ثم:  cd ${APP_DIR} && docker compose up -d

 أوامر تحتاجها:
   الحالة:     cd ${APP_DIR} && docker compose ps
   السجلات:    cd ${APP_DIR} && docker compose logs -f rails
   التحديث:    cd ${APP_DIR} && ./backup.sh && docker compose pull \\
               && docker compose run --rm rails bundle exec rails db:chatwoot_prepare \\
               && docker compose up -d
   نسخة يدوية: ${APP_DIR}/backup.sh

 تنبيه: النسخ الاحتياطية محفوظة على نفس السيرفر.
 انسخها لمكان خارجي (S3 أو غيره) قبل ما تدخل عملاء حقيقيين.
 كلمات السر في ${APP_DIR}/.env — لا تشاركه ولا ترفعه على Git.
============================================================
EOF
