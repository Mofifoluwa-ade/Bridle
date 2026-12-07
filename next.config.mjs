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
      ],
    };
  },
  async headers() {
    // Content-Security-Policy runs in report-only mode first: it logs violations (see /api/csp-report) without
    // blocking anything, so it can be checked against the wallet connector before being enforced.
    const csp = [
      "default-src 'self'",
      "script-src 'self' 'unsafe-inline'",
      "style-src 'self' 'unsafe-inline'",
      "img-src 'self' data: blob: https:",
      "font-src 'self' data:",
      "connect-src 'self' https: wss:",
      "frame-src 'self' https:",
      "object-src 'none'",
      "base-uri 'self'",
      "form-action 'self'",
      "frame-ancestors 'self'",
      "report-uri /api/csp-report",
    ].join("; ");
    return [
      {
        source: "/:path*",
        headers: [
          { key: "Content-Security-Policy-Report-Only", value: csp },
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
