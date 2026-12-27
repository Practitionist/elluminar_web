import { withSentryConfig } from "@sentry/nextjs";
import type { NextConfig } from "next";

import { EMBED_FRAME_SOURCES } from "./src/lib/learning/embed-hosts";
import { isoDay, istDay } from "./src/lib/ist";
import { noindexRules, vercelBuildEnv } from "./src/lib/vercel-build-env";

// Content-Security-Policy (issue old#35). External origins with a reason to exist:
// Razorpay (checkout.js script + payment iframe + telemetry), Supabase (storage,
// signed URLs), the video host (uploads from the browser, playback: src/lib/video), the sites
// a lesson may embed, Stream (chat: its API and the live connection), Sentry (error ingest). `'unsafe-inline'` in script-src is required by Next.js without
// nonce middleware — nonce hardening is a follow-up under old#35.
const VIDEO_HOST = "https://*.cloudflarestream.com https://*.videodelivery.net";

const csp = [
  "default-src 'self'",
  `script-src 'self' 'unsafe-inline' https://checkout.razorpay.com${
    process.env.NODE_ENV === "development" ? " 'unsafe-eval'" : ""
  }`,
  "style-src 'self' 'unsafe-inline'",
  "img-src 'self' data: blob: https:",
  "media-src 'self' blob: https:",
  "font-src 'self' data:",
  `frame-src 'self' https://api.razorpay.com https://checkout.razorpay.com ${EMBED_FRAME_SOURCES.join(" ")}`,
  `connect-src 'self' ${VIDEO_HOST} https://*.supabase.co wss://*.supabase.co https://api.razorpay.com https://lumberjack.razorpay.com https://checkout.razorpay.com https://*.ingest.sentry.io https://*.sentry.io https://chat.stream-io-api.com wss://chat.stream-io-api.com`,
  "worker-src 'self' blob:",
  "object-src 'none'",
  "base-uri 'self'",
  "form-action 'self'",
  "frame-ancestors 'none'",
  "upgrade-insecure-requests",
].join("; ");

const securityHeaders = [
  { key: "Content-Security-Policy", value: csp },
  {
    key: "Strict-Transport-Security",
    value: "max-age=63072000; includeSubDomains",
  },
  { key: "X-Content-Type-Options", value: "nosniff" },
  { key: "X-Frame-Options", value: "DENY" },
  { key: "Referrer-Policy", value: "strict-origin-when-cross-origin" },
  {
    key: "Permissions-Policy",
    value: "camera=(), microphone=(), geolocation=(), payment=(self)",
  },
];

const nextConfig: NextConfig = {
  // On Vercel: the environment name and this deployment's own URL. Empty anywhere else.
  // The day of the build, which decides the dated articles of the blog (src/lib/blog/articles.ts).
  env: { ...vercelBuildEnv(process.env), BLOG_AS_OF: isoDay(istDay(new Date())) },
  // The blog reads its files again when a page is made anew on the host, so they go along.
  outputFileTracingIncludes: {
    "/*": ["./content/blog/*.md"],
    "/blog/**": ["./public/blog/*"],
  },
  async headers() {
    return [
      {
        source: "/(.*)",
        headers: securityHeaders,
      },
      // Not on every page: the script that shows messages in the browser may load nothing, and a new version counts at once.
      {
        source: "/sw.js",
        headers: [
          { key: "Content-Security-Policy", value: "default-src 'none'" },
          { key: "Cache-Control", value: "no-cache" },
        ],
      },
      // Keeps previews and *.vercel.app addresses out of search engines.
      ...noindexRules(process.env),
    ];
  },
};

export default withSentryConfig(nextConfig, {
  // For all available options, see:
  // https://www.npmjs.com/package/@sentry/webpack-plugin#options

  // Build-time only: where source maps are uploaded. With either one unset the plugin warns and
  // skips the upload, and the build goes on.
  org: process.env.SENTRY_ORG,

  project: process.env.SENTRY_PROJECT,

  // Only print logs for uploading source maps in CI
  silent: !process.env.CI,

  // For all available options, see:
  // https://docs.sentry.io/platforms/javascript/guides/nextjs/manual-setup/

  // Upload a larger set of source maps for prettier stack traces (increases build time)
  widenClientFileUpload: true,

  // Uncomment to route browser requests to Sentry through a Next.js rewrite to circumvent ad-blockers.
  // This can increase your server load as well as your hosting bill.
  // Note: Check that the configured route will not match with your Next.js middleware, otherwise reporting of client-
  // side errors will fail.
  // tunnelRoute: "/monitoring",

  webpack: {
    // Enables automatic instrumentation of Vercel Cron Monitors. (Does not yet work with App Router route handlers.)
    // See the following for more information:
    // https://docs.sentry.io/product/crons/
    // https://vercel.com/docs/cron-jobs
    automaticVercelMonitors: true,

    // Tree-shaking options for reducing bundle size
    treeshake: {
      // Automatically tree-shake Sentry logger statements to reduce bundle size
      removeDebugLogging: true,
    },
  },
});
