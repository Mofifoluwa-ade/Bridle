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
    // Safe defaults. A full Content-Security-Policy needs testing against the wallet connector, so it is not set here.
    return [
      {
        source: "/:path*",
        headers: [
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
