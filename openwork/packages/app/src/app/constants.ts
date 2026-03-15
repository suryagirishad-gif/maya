import type { ModelRef, SuggestedPlugin } from "./types";
import type { DashboardTab } from "./types";

export const MODEL_PREF_KEY = "openwork.defaultModel";
export const SESSION_MODEL_PREF_KEY = "openwork.sessionModels";
export const THINKING_PREF_KEY = "openwork.showThinking";
export const VARIANT_PREF_KEY = "openwork.modelVariant";
export const LANGUAGE_PREF_KEY = "openwork.language";
export const HIDE_TITLEBAR_PREF_KEY = "openwork.hideTitlebar";
export const AUTO_COMPACT_CONTEXT_PREF_KEY = "openwork.autoCompactContext";

export const DEFAULT_MODEL: ModelRef = {
  providerID: "opencode",
  modelID: "big-pickle",
};

export const SUGGESTED_PLUGINS: SuggestedPlugin[] = [
  {
    name: "opencode-scheduler",
    packageName: "opencode-scheduler",
    description: "Run scheduled jobs with the OpenCode scheduler plugin.",
    tags: ["automation", "jobs"],
    installMode: "simple",
  },
];

export type McpDirectoryInfo = {
  name: string;
  description: string;
  url?: string;
  type?: "remote" | "local";
  command?: string[];
  oauth: boolean;
};

export const MCP_QUICK_CONNECT: McpDirectoryInfo[] = [
  {
    name: "Notion",
    description: "Pages, databases, and project docs in sync.",
    url: "https://mcp.notion.com/mcp",
    type: "remote",
    oauth: true,
  },
  {
    name: "Linear",
    description: "Plan sprints and ship tickets faster.",
    url: "https://mcp.linear.app/mcp",
    type: "remote",
    oauth: true,
  },
  {
    name: "Sentry",
    description: "Track releases and resolve production errors.",
    url: "https://mcp.sentry.dev/mcp",
    type: "remote",
    oauth: true,
  },
  {
    name: "Stripe",
    description: "Inspect payments, invoices, and subscriptions.",
    url: "https://mcp.stripe.com",
    type: "remote",
    oauth: true,
  },
  {
    name: "Context7",
    description: "Search product docs with richer context.",
    url: "https://mcp.context7.com/mcp",
    type: "remote",
    oauth: false,
  },
  {
    name: "Control Chrome",
    description: "Drive Chrome tabs with browser automation.",
    type: "local",
    command: ["chrome-devtools-mcp"],
    oauth: false,
  },
];

/**
 * Right sidebar in session view: nav items (Automations, Skills, etc.).
 * Edit this array to match your product — add/remove/reorder sections.
 * For new items: add an entry here and map its `id` to an icon in
 * session.tsx (search for IconComponent in the right sidebar).
 */
export type RightSidebarNavItem = {
  id: string;
  label: string;
  tab: DashboardTab;
  /** When true, only shown when developer mode is on. */
  developerOnly?: boolean;
};

// Match reference: Mission Control, Soul, Automations, Skills, Extensions, Messaging, Documentation
export const RIGHT_SIDEBAR_NAV: RightSidebarNavItem[] = [
  { id: "mission-control", label: "Mission Control", tab: "mission-control" },
  { id: "soul", label: "Soul", tab: "soul" },
  { id: "automations", label: "Automations", tab: "scheduled" },
  { id: "skills", label: "Skills", tab: "skills" },
  { id: "extensions", label: "Extensions", tab: "mcp" },
  { id: "messaging", label: "Messaging", tab: "identities" },
  { id: "documentation", label: "Documentation", tab: "documents" },
  { id: "advanced", label: "Advanced", tab: "config", developerOnly: true },
];

/** Set to true to show the INBOX (file upload) panel in the right sidebar. */
export const RIGHT_SIDEBAR_SHOW_INBOX = false;
/** Set to true to show the ARTIFACTS panel in the right sidebar. */
export const RIGHT_SIDEBAR_SHOW_ARTIFACTS = false;
