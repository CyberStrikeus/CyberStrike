import {
  LayoutDashboard, MessagesSquare, Target, Radar, Network, Bug,
  Zap, Plug, Sparkles, Activity, Settings, Shield, Globe, ServerCog, FolderKanban, Bot, Workflow,
} from "lucide-react";

import { type SidebarData } from "@/components/layout/types";

// Paid SaaS tier exposes the brain UI (Workflows / Agents); community hides it.
// Inlined at build via next.config `env`. See packages/brain-ui.
const saas = process.env.NEXT_PUBLIC_CS_TIER === "saas";
const brainNav = saas
  ? [
      { title: "Workflows", url: "/cs/workflows", icon: Workflow },
      { title: "Agents", url: "/cs/agents", icon: Bot },
    ]
  : [];

// CyberStrike shell nav. "teams" is repurposed as the ENGAGEMENT switcher
// (engagement = the existing project/dir level; sessions live under it).
export const sidebarData: SidebarData = {
  user: {
    name: "operator",
    email: "operator@cyberstrike.io",
    avatar: "/avatars/ausrobdev-avatar.png",
  },
  teams: [
    { name: "Acme Corp — Web App", logo: Globe, plan: "Workspace · Active" },
    { name: "Internal Network — Q1", logo: ServerCog, plan: "Workspace · Active" },
    { name: "Darknet Monitor", logo: Shield, plan: "Workspace · Scheduled" },
  ],
  navGroups: [
    {
      // Projects + Library merged into one collapsible section: the label is a
      // dropdown that expands/collapses the cross-project (workspace-wide) views.
      title: "Library",
      collapsible: true,
      defaultOpen: true,
      items: [
        { title: "Projects", url: "/cs/projects", icon: FolderKanban },
        { title: "Findings", url: "/cs/all-findings", icon: Bug },
        { title: "Sessions", url: "/cs/all-sessions", icon: MessagesSquare },
        { title: "Vortex", url: "/cs/all-vortex", icon: Activity },
      ],
    },
    {
      title: "Active project",
      items: [
        { title: "Dashboard", url: "/cs/dashboard", icon: LayoutDashboard },
        { title: "Sessions", url: "/cs/sessions", icon: MessagesSquare },
        // Engagement-scoped Vortex (only this project); the Library "Vortex" is the cross-project view.
        { title: "Vortex", url: "/cs/project-vortex", icon: Activity },
      ],
    },
    {
      title: "Recon & Scope",
      items: [
        { title: "Targets / Scope", url: "/cs/targets", icon: Target },
        { title: "Reconnaissance", url: "/cs/recon", icon: Radar },
        { title: "Attack Surface", url: "/cs/attack-surface", icon: Network },
        { title: "Findings", url: "/cs/findings", icon: Bug },
      ],
    },
    {
      title: "Platform",
      items: [
        ...brainNav,
        { title: "Bolt", url: "/cs/bolt", icon: Zap }, // lightning: Bolt = şimşek
        { title: "MCP", url: "/cs/mcp", icon: Plug },
        { title: "Skills", url: "/cs/skills", icon: Sparkles },
        { title: "Vortex", url: "/cs/vortex", icon: Activity },
      ],
    },
    {
      title: "System",
      items: [{ title: "Settings", url: "/cs/settings", icon: Settings }],
    },
  ],
};
