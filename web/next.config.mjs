const staticReplay = process.env.NEXT_PUBLIC_REPLAY_ONLY === "1";

export default {
  output: staticReplay ? "export" : "standalone",
  basePath: process.env.NEXT_PUBLIC_BASE_PATH || "",
  trailingSlash: staticReplay,
  poweredByHeader: false,
  compress: false,
  agentRules: false,
  experimental: { agentUpgrade: false },
};
