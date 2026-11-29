import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  // ملفات قاعدة المعلومات تنقرأ وقت التشغيل، فلازم تنضم لحزمة الـ deploy
  outputFileTracingIncludes: {
    "/api/chatwoot": ["./knowledge/*.json"],
  },
};

export default nextConfig;
