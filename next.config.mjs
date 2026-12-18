/** @type {import('next').NextConfig} */
const nextConfig = {
  reactStrictMode: true,
  async rewrites() {
    // The plain address /mcp is the OAuth endpoint for AI apps (POST, or the SSE probe). Browsers still get the docs page.
    return {
      beforeFiles: [
        { source: "/mcp", has: [{ type: "header", key: "content-type", value: "application/json.*" }], destination: "/api/mcp" },
        { source: "/mcp", has: [{ type: "header", key: "accept", value: ".*text/event-stream.*" }], destination: "/api/mcp" },
        { source: "/mcp", has: [{ type: "header", key: "access-control-request-method" }], destination: "/api/mcp" },
        // The read-only connector, /mcp/read, the same way. Some apps look for the sign-in under /read/.well-known.
        { source: "/mcp/read", has: [{ type: "header", key: "content-type", value: "application/json.*" }], destination: "/api/mcp/read" },
        { source: "/mcp/read", has: [{ type: "header", key: "accept", value: ".*text/event-stream.*" }], destination: "/api/mcp/read" },
        { source: "/mcp/read", has: [{ type: "header", key: "access-control-request-method" }], destination: "/api/mcp/read" },
        { source: "/read/.well-known/oauth-authorization-server", destination: "/.well-known/oauth-authorization-server/read" },
        // claim.usebridle.xyz opens the claim page at its root; the link's key stays in the # part.
        { source: "/", has: [{ type: "host", value: "claim.usebridle.xyz" }], destination: "/claim" },
      ],
    };
  },
  async headers() {
    // Enforced Content-Security-Policy. Violations are blocked and also reported to /api/csp-report.
    // 'unsafe-inline' stays for scripts because Next.js inlines its bootstrap scripts; there is no
    // 'unsafe-eval' (the bundle does not need it). Wallets, RPCs, price feeds and Horizon are reached over
    // https/wss, and wallet popups or iframes over https. Analytics loads from /_vercel/insights in
    // production (same origin) and from va.vercel-scripts.com in development.
    const csp = [
      "default-src 'self'",
      "script-src 'self' 'unsafe-inline' https://va.vercel-scripts.com",
      "style-src 'self' 'unsafe-inline'",
      "img-src 'self' data: blob: https:",
      "font-src 'self' data:",
      "connect-src 'self' https: wss:",
      "frame-src 'self' https:",
      "worker-src 'self' blob:",
      "manifest-src 'self'",
      "media-src 'self'",
      "object-src 'none'",
      "base-uri 'self'",
      "form-action 'self'",
      "frame-ancestors 'self'",
      "upgrade-insecure-requests",
      "report-uri /api/csp-report",
    ].join("; ");
    return [
      {
        source: "/:path*",
        headers: [
          { key: "Content-Security-Policy", value: csp },
          { key: "X-Content-Type-Options", value: "nosniff" },
          { key: "Referrer-Policy", value: "strict-origin-when-cross-origin" },
          { key: "X-Frame-Options", value: "SAMEORIGIN" },
          { key: "Permissions-Policy", value: "camera=(), microphone=(), geolocation=()" },
          { key: "Strict-Transport-Security", value: "max-age=63072000; includeSubDomains" },
        ],
      },
    ];
  },
  async redirects() {
    // Pay links used to live inside the app. Keep old links working; the query string carries over.
    return [{ source: "/app/pay", destination: "/pay", permanent: false }];
  },
};

export default nextConfig;
