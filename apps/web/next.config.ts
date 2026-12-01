import type { NextConfig } from "next";

const apiOrigin = process.env.FLOWSTATE_API_URL ?? "http://127.0.0.1:8080";

const nextConfig: NextConfig = {
  output: "standalone",
  // Match the Rust API's 16 MiB request body limit for proxied sync uploads.
  experimental: { middlewareClientMaxBodySize: 16 * 1024 * 1024 },
  async rewrites() {
    return [{ source: "/api/:path*", destination: `${apiOrigin}/api/:path*` }];
  },
};

export default nextConfig;
