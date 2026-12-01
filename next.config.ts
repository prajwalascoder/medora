import type { NextConfig } from "next";
import { railwayBackendOrigin } from "./shared/railway";

const backend = railwayBackendOrigin();

const config: NextConfig = {
  devIndicators: false,
  agentRules: false,
  distDir: process.env.NEXT_DIST_DIR || ".next",
  poweredByHeader: false,
  outputFileTracingExcludes: {
    "/*": [
      "./data/**",
      "./reports/**",
      "./previous year question paper/**",
      "./.local/**",
      "./.env*",
    ],
  },
  ...(backend && {
    async rewrites() {
      return {
        beforeFiles: [
          { source: "/api/:path*", destination: backend + "/api/:path*" },
        ],
        afterFiles: [],
        fallback: [],
      };
    },
  }),
};
export default config;
