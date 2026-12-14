import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  /* Next 16's `next dev` writes an AGENTS.md of its own instructions for AI
     coding agents into this folder, and puts it back if it is deleted. The
     repo's agent instructions live in one place, CLAUDE.md at the root, so
     both of the blocks it writes are switched off (2026-12-14). */
  agentRules: false,
  experimental: { agentUpgrade: false },
};

export default nextConfig;
