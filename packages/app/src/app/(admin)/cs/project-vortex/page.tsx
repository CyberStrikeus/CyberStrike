import { CyberStrikeAllVortex } from "@/components/cyberstrike/all-vortex";

// Active project → engagement-scoped: only the active project's sessions (no project column).
export default function CyberStrikeProjectVortexPage() {
  return <CyberStrikeAllVortex scope="project" />;
}
