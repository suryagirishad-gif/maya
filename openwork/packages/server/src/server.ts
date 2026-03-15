import { readFile, writeFile, rm, readdir, rename, stat } from "node:fs/promises";
import { createHash, randomInt } from "node:crypto";
import { homedir, hostname } from "node:os";
import { basename, dirname, join, relative, resolve, sep } from "node:path";
import type { ApprovalRequest, Capabilities, ServerConfig, WorkspaceInfo, Actor, ReloadReason, ReloadTrigger, TokenScope } from "./types.js";
import { ApprovalService } from "./approvals.js";
import { addPlugin, listPlugins, normalizePluginSpec, removePlugin } from "./plugins.js";
import { addMcp, listMcp, removeMcp } from "./mcp.js";
import { deleteSkill, listSkills, upsertSkill } from "./skills.js";
import { installHubSkill, listHubSkills } from "./skill-hub.js";
import { importSkillsFromLink, previewSkillLink } from "./skill-link.js";
import { deleteCommand, listCommands, upsertCommand } from "./commands.js";
import { deleteScheduledJob, listScheduledJobs, resolveScheduledJob } from "./scheduler.js";
import { ApiError, formatError } from "./errors.js";
import { readJsoncFile, updateJsoncTopLevel, writeJsoncFile } from "./jsonc.js";
import { recordAudit, readAuditEntries, readLastAudit } from "./audit.js";
import { ReloadEventStore } from "./events.js";
import { parseFrontmatter } from "./frontmatter.js";
import { opencodeConfigPath, openworkConfigPath, projectCommandsDir, projectSkillsDir } from "./workspace-files.js";
import { ensureDir, exists, hashToken, shortId } from "./utils.js";
import { workspaceIdForPath } from "./workspaces.js";
import { sanitizeCommandName, validateMcpName } from "./validators.js";
import { TokenService } from "./tokens.js";
import { TOY_UI_CSS, TOY_UI_FAVICON_SVG, TOY_UI_HTML, TOY_UI_JS, cssResponse, htmlResponse, jsResponse, svgResponse } from "./toy-ui.js";
import { FileSessionStore } from "./file-sessions.js";
import pkg from "../package.json" with { type: "json" };

const SERVER_VERSION = pkg.version;

const FILE_SESSION_DEFAULT_TTL_MS = 15 * 60 * 1000;
const FILE_SESSION_MIN_TTL_MS = 30 * 1000;
const FILE_SESSION_MAX_TTL_MS = 24 * 60 * 60 * 1000;
const FILE_SESSION_MAX_BATCH_ITEMS = 64;
const FILE_SESSION_MAX_FILE_BYTES = 5_000_000;
const FILE_SESSION_CATALOG_DEFAULT_LIMIT = 2000;
const FILE_SESSION_CATALOG_MAX_LIMIT = 10000;

type LogLevel = "info" | "warn" | "error";

type LogAttributes = Record<string, unknown>;

type ServerLogger = {
  log: (level: LogLevel, message: string, attributes?: LogAttributes) => void;
};

const LOG_LEVEL_NUMBERS: Record<LogLevel, number> = {
  info: 9,
  warn: 13,
  error: 17,
};

function toUnixNano(): string {
  return (BigInt(Date.now()) * 1_000_000n).toString();
}

export function createServerLogger(config: ServerConfig): ServerLogger {
  const runId = process.env.OPENWORK_RUN_ID ?? shortId();
  const host = hostname().trim();
  const resource: Record<string, string> = {
    "service.name": "openwork-server",
    "service.version": SERVER_VERSION,
    "service.instance.id": runId,
  };
  if (host) {
    resource["host.name"] = host;
  }
  const baseAttributes: LogAttributes = {
    "run.id": runId,
    "process.pid": process.pid,
  };

  const emit = (level: LogLevel, message: string, attributes?: LogAttributes) => {
    const merged = { ...baseAttributes, ...(attributes ?? {}) };
    if (config.logFormat === "json") {
      const record = {
        timeUnixNano: toUnixNano(),
        severityText: level.toUpperCase(),
        severityNumber: LOG_LEVEL_NUMBERS[level],
        body: message,
        attributes: merged,
        resource,
      };
      process.stdout.write(`${JSON.stringify(record)}\n`);
      return;
    }
    process.stdout.write(`${message}\n`);
  };

  return { log: emit };
}

function logRequest(input: {
  logger: ServerLogger;
  request: Request;
  response: Response;
  durationMs: number;
  authMode: AuthMode;
  proxyService?: "opencode" | "opencode-router";
  proxyBaseUrl?: string;
  error?: string;
}) {
  const { logger, request, response, durationMs, authMode, proxyService, proxyBaseUrl, error } = input;
  const status = response.status;
  const level: LogLevel = status >= 500 ? "error" : status >= 400 ? "warn" : "info";
  const url = new URL(request.url);
  const method = request.method.toUpperCase();
  const proxyLabel = proxyBaseUrl ? ` (${proxyService ?? "proxy"})` : "";
  const message = `${method} ${url.pathname} ${status} ${durationMs}ms${proxyLabel}`;
  const attributes: LogAttributes = {
    method,
    path: url.pathname,
    status,
    durationMs,
    auth: authMode,
  };
  if (proxyBaseUrl) {
    attributes["proxy.base_url"] = proxyBaseUrl;
    if (proxyService) attributes["proxy.service"] = proxyService;
  }
  if (error) {
    attributes.error = error;
  }
  logger.log(level, message, attributes);
}

type AuthMode = "none" | "client" | "host";

function normalizeOpenCodeRouterProxyPath(pathname: string): string {
  const trimmed = pathname.trim();
  if (!trimmed) return "/opencode-router";
  if (trimmed === "/opencode-router/") return "/opencode-router";
  return trimmed.endsWith("/") ? trimmed.slice(0, -1) : trimmed;
}

function resolveOpenCodeRouterProxyPolicy(
  method: string,
  pathname: string,
): { auth: AuthMode; requiredScope?: TokenScope } {
  const normalized = normalizeOpenCodeRouterProxyPath(pathname);
  const upper = method.trim().toUpperCase();

  if (upper === "GET") {
    if (normalized === "/opencode-router" || normalized === "/opencode-router/health") {
      return { auth: "client" };
    }
    if (normalized === "/opencode-router/bindings") {
      return { auth: "client", requiredScope: "collaborator" };
    }
    if (
      normalized === "/opencode-router/identities/telegram" ||
      normalized === "/opencode-router/identities/whatsapp" ||
      normalized === "/opencode-router/identities/discord" ||
      normalized === "/opencode-router/identities/matrix" ||
      normalized === "/opencode-router/identities/email" ||
      normalized === "/opencode-router/identities/webhooks" ||
      normalized === "/opencode-router/identities/signal" ||
      normalized === "/opencode-router/identities/teams" ||
      normalized === "/opencode-router/identities/mattermost" ||
      normalized === "/opencode-router/identities/googlechat" ||
      normalized === "/opencode-router/identities/webex" ||
      normalized === "/opencode-router/identities/feishu" ||
      normalized === "/opencode-router/identities/zulip" ||
      normalized === "/opencode-router/identities/line" ||
      normalized === "/opencode-router/identities/viber" ||
      normalized === "/opencode-router/identities/facebook" ||
      normalized === "/opencode-router/identities/mastodon" ||
      normalized === "/opencode-router/identities/bluesky" ||
      normalized === "/opencode-router/identities/reddit" ||
      normalized === "/opencode-router/identities/linkedin" ||
      normalized === "/opencode-router/identities/twitch" ||
      normalized === "/opencode-router/identities/irc" ||
      normalized === "/opencode-router/identities/xmpp" ||
      normalized === "/opencode-router/identities/guilded" ||
      normalized === "/opencode-router/identities/revolt" ||
      normalized === "/opencode-router/identities/keybase" ||
      normalized === "/opencode-router/identities/discourse" ||
      normalized === "/opencode-router/identities/gitter" ||
      normalized === "/opencode-router/identities/threema" ||
      normalized === "/opencode-router/identities/nostr" ||
      normalized === "/opencode-router/identities/mumble" ||
      normalized === "/opencode-router/identities/nextcloudtalk" ||
      normalized === "/opencode-router/identities/rocketchat" ||
      normalized === "/opencode-router/identities/ntfy" ||
      normalized === "/opencode-router/identities/gotify" ||
      normalized === "/opencode-router/identities/pumble" ||
      normalized === "/opencode-router/identities/flock" ||
      normalized === "/opencode-router/identities/twist" ||
      normalized === "/opencode-router/identities/dingtalk" ||
      normalized === "/opencode-router/identities/zalo" ||
      normalized === "/opencode-router/identities/slack"
    ) {
      return { auth: "client", requiredScope: "collaborator" };
    }
  }

  return { auth: "host" };
}

function parseWorkspaceMount(pathname: string): { workspaceId: string; restPath: string } | null {
  if (!pathname.startsWith("/w/")) return null;
  const remainder = pathname.slice(3);
  if (!remainder) return null;
  const slash = remainder.indexOf("/");
  if (slash === -1) {
    return { workspaceId: decodeURIComponent(remainder), restPath: "/" };
  }
  const workspaceId = remainder.slice(0, slash);
  const restPath = remainder.slice(slash) || "/";
  if (!workspaceId.trim()) return null;
  return { workspaceId: decodeURIComponent(workspaceId), restPath };
}

function normalizeOpencodeProxyPath(proxyPath: string): string {
  const raw = (proxyPath ?? "").trim() || "/";
  const withoutPrefix = raw.startsWith("/opencode") ? raw.slice("/opencode".length) : raw;
  const normalized = (withoutPrefix || "/").replace(/\/+$/, "");
  return normalized || "/";
}

function assertOpencodeProxyAllowed(actor: Actor, method: string, proxyPath: string) {
  const m = method.toUpperCase();
  const scope = actor.scope ?? "viewer";

  if (scope === "viewer" && m !== "GET" && m !== "HEAD") {
    throw new ApiError(403, "forbidden", "Viewer tokens are read-only");
  }

  // Collaborator tokens are allowed to answer OpenCode permission prompts.
  // Viewer tokens remain read-only via the guard above.
}

interface Route {
  method: string;
  regex: RegExp;
  keys: string[];
  auth: AuthMode;
  handler: (ctx: RequestContext) => Promise<Response>;
}

interface RequestContext {
  request: Request;
  url: URL;
  params: Record<string, string>;
  config: ServerConfig;
  approvals: ApprovalService;
  reloadEvents: ReloadEventStore;
  tokens: TokenService;
  actor?: Actor;
}

type AgentLabSchedule =
  | { kind: "interval"; seconds: number }
  | { kind: "daily"; hour: number; minute: number }
  | { kind: "weekly"; weekday: number; hour: number; minute: number };

type AgentLabAutomation = {
  id: string;
  name: string;
  enabled: boolean;
  schedule: AgentLabSchedule;
  prompt: string;
  createdAt: number;
  updatedAt?: number;
  lastRunAt?: number;
  lastRunSessionId?: string;
};

type AgentLabAutomationStore = {
  schemaVersion: number;
  updatedAt: number;
  items: AgentLabAutomation[];
};

type CampaignStatus = "draft" | "active" | "paused" | "completed" | "failed";

type CampaignOutcome = "success" | "failed" | "mixed";

type CampaignGuardrails = {
  maxBudget: number;
  maxDailySpend?: number;
  targetCpl?: number;
  minRoiPct?: number;
};

type CampaignMetrics = {
  spend?: number;
  leads?: number;
  revenue?: number;
  roiPct?: number;
};

type CampaignChannelRunStatus = "pending" | "running" | "succeeded" | "failed";

type CampaignChannelRun = {
  channel: string;
  status: CampaignChannelRunStatus;
  attempts: number;
  maxRetries: number;
  startedAt?: number;
  finishedAt?: number;
  sessionId?: string;
  error?: string;
};

type CampaignFeedback = {
  id: string;
  outcome: CampaignOutcome;
  notes?: string;
  metrics?: CampaignMetrics;
  createdAt: number;
};

type AgentLabCampaign = {
  id: string;
  name: string;
  product: string;
  offer: string;
  goal: string;
  budget: number;
  audience?: string;
  locations: string[];
  channels: string[];
  status: CampaignStatus;
  simulationSummary?: string;
  executionPrompt?: string;
  guardrails: CampaignGuardrails;
  metrics?: CampaignMetrics;
  channelRuns?: CampaignChannelRun[];
  feedback: CampaignFeedback[];
  createdAt: number;
  updatedAt?: number;
  lastRunAt?: number;
  lastRunSessionId?: string;
};

type AgentLabCampaignStore = {
  schemaVersion: number;
  updatedAt: number;
  items: AgentLabCampaign[];
};

type CampaignWorkflowRunStatus = "running" | "passed" | "failed";

type WorkflowRunTimelineStep = {
  step: string;
  at: number;
  status: "pending" | "running" | "ok" | "fail";
  detail?: string;
};

type WorkflowRunFixClassification =
  | "schema_fix"
  | "connection_fix"
  | "validation_fix"
  | "retry"
  | "timeout"
  | "auth"
  | "unknown";

type AgentLabCampaignWorkflowRun = {
  id: string;
  campaignId: string;
  engine: "n8n";
  mode: "mcp-self-heal";
  dryRun: boolean;
  maxRetries: number;
  retriesUsed?: number;
  sessionId: string;
  status: CampaignWorkflowRunStatus;
  workflowId?: string;
  summary?: string;
  errors: string[];
  fixesApplied: string[];
  timeline: WorkflowRunTimelineStep[];
  fixClassification?: WorkflowRunFixClassification;
  startedAt: number;
  lastCheckedAt?: number;
  updatedAt: number;
};

type AgentLabCampaignWorkflowRunStore = {
  schemaVersion: number;
  updatedAt: number;
  items: AgentLabCampaignWorkflowRun[];
};

type MiroFishConfig = {
  enabled: boolean;
  baseUrl: string;
  healthPath: string;
  simulatePath: string;
  apiKey?: string;
  timeoutMs: number;
};

type MiroFishSimulationResult = {
  summary: string;
  confidence?: number;
  audience?: string;
  locations: string[];
  channels: string[];
  metrics?: CampaignMetrics;
  raw?: unknown;
};

export function startServer(config: ServerConfig) {
  const approvals = new ApprovalService(config.approval);
  const reloadEvents = new ReloadEventStore();
  const tokens = new TokenService(config);
  const routes = createRoutes(config, approvals, tokens);
  const logger = createServerLogger(config);

  const serverOptions: {
    hostname: string;
    port: number;
    fetch: (request: Request) => Response | Promise<Response>;
  } = {
    hostname: config.host,
    port: config.port,
    fetch: async (request: Request) => {
      const url = new URL(request.url);
      const startedAt = Date.now();
      let authMode: AuthMode = "none";
      let proxyService: "opencode" | "opencode-router" | undefined;
      let proxyBaseUrl: string | undefined;
      let errorMessage: string | undefined;

      const finalize = (response: Response) => {
        const wrapped = withCors(response, request, config);
        if (config.logRequests) {
            logRequest({
              logger,
              request,
              response: wrapped,
              durationMs: Date.now() - startedAt,
              authMode,
              proxyService,
              proxyBaseUrl,
              error: errorMessage,
            });
        }
        return wrapped;
      };

      if (request.method === "OPTIONS") {
        return finalize(new Response(null, { status: 204 }));
      }

      const mount = parseWorkspaceMount(url.pathname);
      if (mount && (mount.restPath === "/opencode" || mount.restPath.startsWith("/opencode/"))) {
        authMode = "client";
        try {
          const actor = await requireClient(request, config, tokens);
          assertOpencodeProxyAllowed(actor, request.method, mount.restPath);
          const workspace = await resolveWorkspace(config, mount.workspaceId);
          proxyService = "opencode";
          proxyBaseUrl = workspace.baseUrl?.trim() || undefined;
          const response = await proxyOpencodeRequest({ request, url, workspace, proxyPath: mount.restPath });
          return finalize(response);
        } catch (error) {
          const apiError = error instanceof ApiError
            ? error
            : new ApiError(500, "internal_error", "Unexpected server error");
          errorMessage = apiError.message;
          return finalize(jsonResponse(formatError(apiError), apiError.status));
        }
      }

      if (mount && (mount.restPath === "/opencode-router" || mount.restPath.startsWith("/opencode-router/"))) {
        const policy = resolveOpenCodeRouterProxyPolicy(request.method, mount.restPath);
        authMode = policy.auth;
        try {
          if (authMode === "host") {
            await requireHost(request, config, tokens);
          } else {
            const actor = await requireClient(request, config, tokens);
            if (policy.requiredScope && scopeRank(actor.scope ?? "viewer") < scopeRank(policy.requiredScope)) {
              throw new ApiError(403, "forbidden", "Insufficient token scope", {
                required: policy.requiredScope,
                scope: actor.scope,
              });
            }
          }
          proxyService = "opencode-router";
          proxyBaseUrl = resolveOpenCodeRouterBaseUrl();
          const proxyPath = mount.restPath === "/opencode-router/health" ? "/opencode-router" : mount.restPath;
          const response = await proxyOpenCodeRouterRequest({ request, url, proxyPath });
          return finalize(response);
        } catch (error) {
          const apiError = error instanceof ApiError
            ? error
            : new ApiError(500, "internal_error", "Unexpected server error");
          errorMessage = apiError.message;
          return finalize(jsonResponse(formatError(apiError), apiError.status));
        }
      }

      // Allow clients to use a mounted base URL (e.g. http://host:8787/w/<id>) while
      // still calling the existing /workspace/:id/* API surface.
      // Example: baseUrl + "/workspace/<id>/plugins" => "/w/<id>/workspace/<id>/plugins".
      // We strip the mount prefix and route-match on the rest path.
      //
      // Important: when using a mounted base URL, enforce that the nested /workspace/:id
      // matches the mount workspace id to preserve the "single-workspace" mental model.
      if (mount && mount.restPath.startsWith("/workspace/")) {
        const match = mount.restPath.match(/^\/workspace\/([^/]+)/);
        const nestedId = match?.[1] ? decodeURIComponent(match[1]) : null;
        if (nestedId && nestedId !== mount.workspaceId) {
          errorMessage = "not_found";
          return finalize(jsonResponse({ code: "not_found", message: "Not found" }, 404));
        }
        url.pathname = mount.restPath;
      }

      if (url.pathname === "/opencode" || url.pathname.startsWith("/opencode/")) {
        authMode = "client";
        proxyBaseUrl = config.workspaces[0]?.baseUrl?.trim() || undefined;
        try {
          const actor = await requireClient(request, config, tokens);
          assertOpencodeProxyAllowed(actor, request.method, url.pathname);
          proxyService = "opencode";
          const response = await proxyOpencodeRequest({ request, url, workspace: config.workspaces[0] });
          return finalize(response);
        } catch (error) {
          const apiError = error instanceof ApiError
            ? error
            : new ApiError(500, "internal_error", "Unexpected server error");
          errorMessage = apiError.message;
          return finalize(jsonResponse(formatError(apiError), apiError.status));
        }
      }

      if (url.pathname === "/opencode-router" || url.pathname.startsWith("/opencode-router/")) {
        const policy = resolveOpenCodeRouterProxyPolicy(request.method, url.pathname);
        authMode = policy.auth;
        try {
          if (authMode === "host") {
            await requireHost(request, config, tokens);
          } else {
            const actor = await requireClient(request, config, tokens);
            if (policy.requiredScope && scopeRank(actor.scope ?? "viewer") < scopeRank(policy.requiredScope)) {
              throw new ApiError(403, "forbidden", "Insufficient token scope", {
                required: policy.requiredScope,
                scope: actor.scope,
              });
            }
          }
          proxyService = "opencode-router";
          proxyBaseUrl = resolveOpenCodeRouterBaseUrl();
          const proxyPath = url.pathname === "/opencode-router/health" ? "/opencode-router" : undefined;
          const response = await proxyOpenCodeRouterRequest({ request, url, proxyPath });
          return finalize(response);
        } catch (error) {
          const apiError = error instanceof ApiError
            ? error
            : new ApiError(500, "internal_error", "Unexpected server error");
          errorMessage = apiError.message;
          return finalize(jsonResponse(formatError(apiError), apiError.status));
        }
      }

      const route = matchRoute(routes, request.method, url.pathname);
      if (!route) {
        errorMessage = "not_found";
        return finalize(jsonResponse({ code: "not_found", message: "Not found" }, 404));
      }

      authMode = route.auth;
      try {
        const actor = route.auth === "host"
          ? await requireHost(request, config, tokens)
          : route.auth === "client"
            ? await requireClient(request, config, tokens)
            : undefined;
        const response = await route.handler({
          request,
          url,
          params: route.params,
          config,
          approvals,
          reloadEvents,
          tokens,
          actor,
        });
        return finalize(response);
      } catch (error) {
        if (!(error instanceof ApiError)) {
          console.error("[openwork-server] Unhandled error:", error);
        }
        const apiError = error instanceof ApiError
          ? error
          : new ApiError(500, "internal_error", "Unexpected server error");
        errorMessage = apiError.message;
        return finalize(jsonResponse(formatError(apiError), apiError.status));
      }
    },
  };

  (serverOptions as { idleTimeout?: number }).idleTimeout = 120;

  const server = Bun.serve(serverOptions);

  return server;
}

function matchRoute(routes: Route[], method: string, path: string) {
  for (const route of routes) {
    if (route.method !== method) continue;
    const match = path.match(route.regex);
    if (!match) continue;
    const params: Record<string, string> = {};
    route.keys.forEach((key, index) => {
      params[key] = decodeURIComponent(match[index + 1]);
    });
    return { ...route, params };
  }
  return null;
}

function addRoute(routes: Route[], method: string, path: string, auth: AuthMode, handler: Route["handler"]) {
  const keys: string[] = [];
  const regex = pathToRegex(path, keys);
  routes.push({ method, regex, keys, auth, handler });
}

function pathToRegex(path: string, keys: string[]): RegExp {
  const pattern = path.replace(/:([A-Za-z0-9_]+)/g, (_, key) => {
    keys.push(key);
    return "([^/]+)";
  });
  return new RegExp(`^${pattern}$`);
}

function buildOpencodeProxyUrl(baseUrl: string, path: string, search: string) {
  const target = new URL(baseUrl);
  const trimmedPath = path.replace(/^\/opencode/, "");
  target.pathname = trimmedPath.startsWith("/") ? trimmedPath : `/${trimmedPath}`;
  target.search = search;
  return target.toString();
}

async function fetchOpencodeJson(workspace: WorkspaceInfo, path: string, init: { method: string; body?: unknown }) {
  const baseUrl = workspace.baseUrl?.trim() ?? "";
  if (!baseUrl) {
    throw new ApiError(400, "opencode_unconfigured", "OpenCode base URL is missing for this workspace");
  }

  const url = new URL(baseUrl);
  url.pathname = path.startsWith("/") ? path : `/${path}`;
  url.search = "";

  const headers = new Headers();
  headers.set("Content-Type", "application/json");

  const directory = resolveOpencodeDirectory(workspace);
  if (directory) {
    headers.set("x-opencode-directory", directory);
  }

  const auth = buildOpencodeAuthHeader(workspace);
  if (auth) {
    headers.set("Authorization", auth);
  }

  const response = await fetch(url.toString(), {
    method: init.method,
    headers,
    body: init.body === undefined ? undefined : JSON.stringify(init.body),
  });

  const text = await response.text();
  let json: any = null;
  try {
    json = text ? JSON.parse(text) : null;
  } catch {
    json = null;
  }
  if (!response.ok) {
    throw new ApiError(502, "opencode_request_failed", "OpenCode request failed", {
      status: response.status,
      body: json ?? text,
      path,
    });
  }
  return json;
}

function buildOpenCodeRouterProxyUrl(baseUrl: string, path: string, search: string) {
  const target = new URL(baseUrl);
  const trimmedPath = path.replace(/^\/opencode-router/, "");
  const normalized = trimmedPath.startsWith("/") ? trimmedPath : `/${trimmedPath}`;
  target.pathname = normalized === "/" ? "/" : normalized;
  target.search = search;
  return target.toString();
}

async function proxyOpencodeRequest(input: {
  request: Request;
  url: URL;
  workspace?: WorkspaceInfo;
  proxyPath?: string;
}) {
  const workspace = input.workspace;
  const baseUrl = workspace?.baseUrl?.trim() ?? "";
  if (!baseUrl) {
    throw new ApiError(400, "opencode_unconfigured", "OpenCode base URL is missing for this workspace");
  }

  const proxyPath = input.proxyPath ?? input.url.pathname;
  const targetUrl = buildOpencodeProxyUrl(baseUrl, proxyPath, input.url.search);
  const headers = new Headers(input.request.headers);
  headers.delete("authorization");
  headers.delete("x-openwork-host-token");
  headers.delete("x-openwork-client-id");
  headers.delete("host");
  headers.delete("origin");

  const directory = workspace ? resolveOpencodeDirectory(workspace) : null;
  if (directory && !headers.has("x-opencode-directory")) {
    headers.set("x-opencode-directory", directory);
  }

  const auth = workspace ? buildOpencodeAuthHeader(workspace) : null;
  if (auth) {
    headers.set("Authorization", auth);
  }

  const method = input.request.method.toUpperCase();
  const body = method === "GET" || method === "HEAD" ? undefined : input.request.body;
  const response = await fetch(targetUrl, {
    method,
    headers,
    body,
  });

  return response;
}

function resolveOpenCodeRouterBaseUrl(): string {
  const port = parseInteger(process.env.OPENCODE_ROUTER_HEALTH_PORT);
  if (!port) {
    throw new ApiError(404, "opencodeRouter_unconfigured", "OpenCodeRouter is not configured on this host");
  }
  return `http://127.0.0.1:${port}`;
}

async function proxyOpenCodeRouterRequest(input: {
  request: Request;
  url: URL;
  proxyPath?: string;
}) {
  const baseUrl = resolveOpenCodeRouterBaseUrl();
  const proxyPath = input.proxyPath ?? input.url.pathname;
  const targetUrl = buildOpenCodeRouterProxyUrl(baseUrl, proxyPath, input.url.search);
  const headers = new Headers(input.request.headers);
  headers.delete("authorization");
  headers.delete("x-openwork-host-token");
  headers.delete("x-openwork-client-id");
  headers.delete("host");
  headers.delete("origin");

  const method = input.request.method.toUpperCase();
  const body = method === "GET" || method === "HEAD" ? undefined : input.request.body;
  try {
    const response = await fetch(targetUrl, {
      method,
      headers,
      body,
    });
    return response;
  } catch (error) {
    const port = parseInteger(process.env.OPENCODE_ROUTER_HEALTH_PORT);
    throw new ApiError(503, "opencodeRouter_unreachable", "OpenCodeRouter is not reachable on this host", {
      baseUrl,
      port,
      targetUrl,
      error: error instanceof Error ? error.message : String(error),
    });
  }
}

function jsonResponse(data: unknown, status = 200) {
  return new Response(JSON.stringify(data), {
    status,
    headers: { "Content-Type": "application/json" },
  });
}

function opencodeRouterDebugEnabled(): boolean {
  return ["1", "true", "yes"].includes((process.env.OPENWORK_DEBUG_OPENCODE_ROUTER ?? "").toLowerCase());
}

function logOpenCodeRouterDebug(message: string, details?: Record<string, unknown>) {
  if (!opencodeRouterDebugEnabled()) return;
  const payload = details ? ` ${JSON.stringify(details)}` : "";
  console.log(`[opencodeRouter] ${message}${payload}`);
}

function withCors(response: Response, request: Request, config: ServerConfig) {
  const origin = request.headers.get("origin");
  const allowedOrigins = config.corsOrigins;
  let allowOrigin: string | null = null;
  if (allowedOrigins.includes("*")) {
    allowOrigin = "*";
  } else if (origin && allowedOrigins.includes(origin)) {
    allowOrigin = origin;
  }

  if (!allowOrigin) return response;
  const headers = new Headers(response.headers);
  headers.set("Access-Control-Allow-Origin", allowOrigin);
  headers.set(
    "Access-Control-Allow-Headers",
    "Authorization, Content-Type, X-OpenWork-Host-Token, X-OpenWork-Client-Id, X-OpenCode-Directory, X-Opencode-Directory, x-opencode-directory",
  );
  headers.set("Access-Control-Allow-Methods", "GET,POST,PATCH,DELETE,OPTIONS");
  headers.set("Vary", "Origin");
  return new Response(response.body, { status: response.status, headers });
}

async function requireClient(request: Request, config: ServerConfig, tokens: TokenService): Promise<Actor> {
  const header = request.headers.get("authorization") ?? "";
  const match = header.match(/^Bearer\s+(.+)$/i);
  const token = match?.[1];
  if (!token) {
    throw new ApiError(401, "unauthorized", "Invalid bearer token");
  }
  const scope = await tokens.scopeForToken(token);
  if (!scope) {
    throw new ApiError(401, "unauthorized", "Invalid bearer token");
  }
  const clientId = request.headers.get("x-openwork-client-id") ?? undefined;
  return { type: "remote", clientId, tokenHash: hashToken(token), scope };
}

async function requireHost(request: Request, config: ServerConfig, tokens: TokenService): Promise<Actor> {
  const hostToken = request.headers.get("x-openwork-host-token");
  if (hostToken && hostToken === config.hostToken) {
    return { type: "host", tokenHash: hashToken(hostToken), scope: "owner" };
  }

  const header = request.headers.get("authorization") ?? "";
  const match = header.match(/^Bearer\s+(.+)$/i);
  const bearer = match?.[1];
  if (!bearer) {
    throw new ApiError(401, "unauthorized", "Invalid host token");
  }
  const scope = await tokens.scopeForToken(bearer);
  if (scope !== "owner") {
    throw new ApiError(401, "unauthorized", "Invalid host token");
  }
  const clientId = request.headers.get("x-openwork-client-id") ?? undefined;
  return { type: "remote", clientId, tokenHash: hashToken(bearer), scope };
}

function buildCapabilities(config: ServerConfig): Capabilities {
  const writeEnabled = !config.readOnly;
  const schemaVersion = 1;
  const sandboxBackend = resolveSandboxBackend();
  const sandboxEnabled = resolveSandboxEnabled(sandboxBackend);
  const inboxEnabled = resolveInboxEnabled();
  const outboxEnabled = resolveOutboxEnabled();
  const maxBytes = resolveInboxMaxBytes();
  const toyUiEnabled = resolveToyUiEnabled();
  const browserProvider = resolveBrowserProvider();
  const opencodeRouterConfigured = Boolean(parseInteger(process.env.OPENCODE_ROUTER_HEALTH_PORT));
  const opencodeConfigured = config.workspaces.some((workspace) => Boolean(workspace.baseUrl?.trim()));
  return {
    schemaVersion,
    serverVersion: SERVER_VERSION,
    skills: { read: true, write: writeEnabled, source: "openwork" },
    hub: {
      skills: {
        read: true,
        install: writeEnabled,
        repo: { owner: "different-ai", name: "openwork-hub", ref: "main" },
      },
    },
    plugins: { read: true, write: writeEnabled },
    mcp: { read: true, write: writeEnabled },
    commands: { read: true, write: writeEnabled },
    config: { read: true, write: writeEnabled },

    approvals: { mode: config.approval.mode, timeoutMs: config.approval.timeoutMs },
    sandbox: { enabled: sandboxEnabled, backend: sandboxBackend },
    ui: { toy: toyUiEnabled },
    tokens: { scoped: true, scopes: ["owner", "collaborator", "viewer"] },
    proxy: {
      opencode: opencodeConfigured,
      opencodeRouter: opencodeRouterConfigured,
    },
    toolProviders: {
      browser: browserProvider,
      files: {
        injection: writeEnabled && inboxEnabled,
        outbox: outboxEnabled,
        inboxPath: ".opencode/openwork/inbox/",
        outboxPath: ".opencode/openwork/outbox/",
        maxBytes,
      },
    },
  };
}

function resolveSandboxBackend(): Capabilities["sandbox"]["backend"] {
  const raw = (process.env.OPENWORK_SANDBOX_BACKEND ?? "").trim().toLowerCase();
  if (raw === "docker") return "docker";
  if (raw === "container") return "container";
  return "none";
}

function resolveSandboxEnabled(backend: Capabilities["sandbox"]["backend"]): boolean {
  const raw = (process.env.OPENWORK_SANDBOX_ENABLED ?? "").trim().toLowerCase();
  if (["1", "true", "yes", "on"].includes(raw)) return true;
  if (["0", "false", "no", "off"].includes(raw)) return false;
  return backend !== "none";
}

function resolveInboxEnabled(): boolean {
  const raw = (process.env.OPENWORK_INBOX_ENABLED ?? "").trim().toLowerCase();
  if (!raw) return true;
  return ["1", "true", "yes", "on"].includes(raw);
}

function resolveOutboxEnabled(): boolean {
  const raw = (process.env.OPENWORK_OUTBOX_ENABLED ?? "").trim().toLowerCase();
  if (!raw) return true;
  return ["1", "true", "yes", "on"].includes(raw);
}

function resolveInboxMaxBytes(): number {
  const raw = (process.env.OPENWORK_INBOX_MAX_BYTES ?? "").trim();
  const parsed = raw ? Number(raw) : NaN;
  if (Number.isFinite(parsed) && parsed > 0) {
    return Math.min(Math.trunc(parsed), 250_000_000);
  }
  return 50_000_000;
}

function resolveToyUiEnabled(): boolean {
  const raw = (process.env.OPENWORK_TOY_UI ?? "").trim().toLowerCase();
  if (!raw) return true;
  return ["1", "true", "yes", "on"].includes(raw);
}

function resolveBrowserProvider(): Capabilities["toolProviders"]["browser"] {
  const raw = (process.env.OPENWORK_BROWSER_PROVIDER ?? "").trim().toLowerCase();
  if (raw === "sandbox-headless") {
    return { enabled: true, placement: "in-sandbox", mode: "headless" };
  }
  if (raw === "host-interactive") {
    return { enabled: true, placement: "host-machine", mode: "interactive" };
  }
  if (raw === "client-interactive") {
    return { enabled: true, placement: "client-machine", mode: "interactive" };
  }
  return { enabled: false, placement: "external", mode: "none" };
}

function resolveInboxDir(workspaceRoot: string): string {
  return join(workspaceRoot, ".opencode", "openwork", "inbox");
}

function resolveOutboxDir(workspaceRoot: string): string {
  return join(workspaceRoot, ".opencode", "openwork", "outbox");
}

function resolveAgentLabDir(workspaceRoot: string): string {
  return join(workspaceRoot, ".opencode", "openwork", "agentlab");
}

function resolveAgentLabAutomationsPath(workspaceRoot: string): string {
  return join(resolveAgentLabDir(workspaceRoot), "automations.json");
}

function resolveAgentLabCampaignsPath(workspaceRoot: string): string {
  return join(resolveAgentLabDir(workspaceRoot), "campaigns.json");
}

function resolveAgentLabCampaignWorkflowRunsPath(workspaceRoot: string): string {
  return join(resolveAgentLabDir(workspaceRoot), "campaign-workflow-runs.json");
}

function resolveAgentLabLogsDir(workspaceRoot: string): string {
  return join(resolveAgentLabDir(workspaceRoot), "logs");
}

function clampInt(value: unknown, options: { min: number; max: number; name: string }): number {
  const num = typeof value === "number" ? value : Number(value);
  if (!Number.isFinite(num)) {
    throw new ApiError(400, "invalid_payload", `${options.name} must be a number`);
  }
  const int = Math.trunc(num);
  if (int < options.min || int > options.max) {
    throw new ApiError(400, "invalid_payload", `${options.name} must be between ${options.min} and ${options.max}`);
  }
  return int;
}

function parseAgentLabSchedule(value: unknown): AgentLabSchedule {
  if (!value || typeof value !== "object") {
    throw new ApiError(400, "invalid_payload", "schedule is required");
  }
  const schedule = value as Record<string, unknown>;
  const kind = typeof schedule.kind === "string" ? schedule.kind.trim() : "";
  if (kind === "interval") {
    const seconds = clampInt(schedule.seconds, { min: 60, max: 7 * 24 * 60 * 60, name: "schedule.seconds" });
    return { kind: "interval", seconds };
  }
  if (kind === "daily") {
    const hour = clampInt(schedule.hour, { min: 0, max: 23, name: "schedule.hour" });
    const minute = clampInt(schedule.minute, { min: 0, max: 59, name: "schedule.minute" });
    return { kind: "daily", hour, minute };
  }
  if (kind === "weekly") {
    const weekday = clampInt(schedule.weekday, { min: 1, max: 7, name: "schedule.weekday" });
    const hour = clampInt(schedule.hour, { min: 0, max: 23, name: "schedule.hour" });
    const minute = clampInt(schedule.minute, { min: 0, max: 59, name: "schedule.minute" });
    return { kind: "weekly", weekday, hour, minute };
  }
  throw new ApiError(400, "invalid_payload", "schedule.kind must be interval, daily, or weekly");
}

function validateAgentLabAutomationId(value: unknown): string {
  const raw = typeof value === "string" ? value.trim() : "";
  if (!raw) {
    throw new ApiError(400, "invalid_payload", "automation id is required");
  }
  if (raw.length > 80) {
    throw new ApiError(400, "invalid_payload", "automation id is too long");
  }
  if (!/^[a-zA-Z0-9_-]+$/.test(raw)) {
    throw new ApiError(400, "invalid_payload", "automation id must match /^[a-zA-Z0-9_-]+$/");
  }
  return raw;
}

async function readAgentLabAutomations(workspaceRoot: string): Promise<AgentLabAutomationStore> {
  const path = resolveAgentLabAutomationsPath(workspaceRoot);
  if (!(await exists(path))) {
    return { schemaVersion: 1, updatedAt: Date.now(), items: [] };
  }
  try {
    const raw = await readFile(path, "utf8");
    const parsed = JSON.parse(raw) as Partial<AgentLabAutomationStore>;
    const items = Array.isArray(parsed.items) ? parsed.items : [];
    const normalized: AgentLabAutomation[] = [];
    for (const item of items) {
      const record = item as Partial<AgentLabAutomation>;
      const id = typeof record.id === "string" ? record.id.trim() : "";
      const name = typeof record.name === "string" ? record.name.trim() : "";
      const prompt = typeof record.prompt === "string" ? record.prompt : "";
      const enabled = typeof record.enabled === "boolean" ? record.enabled : true;
      if (!id || !name || !prompt) continue;
      let schedule: AgentLabSchedule;
      try {
        schedule = parseAgentLabSchedule(record.schedule);
      } catch {
        continue;
      }
      normalized.push({
        id,
        name,
        enabled,
        schedule,
        prompt,
        createdAt: typeof record.createdAt === "number" ? record.createdAt : Date.now(),
        updatedAt: typeof record.updatedAt === "number" ? record.updatedAt : undefined,
        lastRunAt: typeof record.lastRunAt === "number" ? record.lastRunAt : undefined,
        lastRunSessionId: typeof record.lastRunSessionId === "string" ? record.lastRunSessionId : undefined,
      });
    }
    return {
      schemaVersion: typeof parsed.schemaVersion === "number" ? parsed.schemaVersion : 1,
      updatedAt: typeof parsed.updatedAt === "number" ? parsed.updatedAt : Date.now(),
      items: normalized,
    };
  } catch {
    throw new ApiError(422, "invalid_json", "Failed to parse Agent Lab automations");
  }
}

async function writeAgentLabAutomations(workspaceRoot: string, store: AgentLabAutomationStore): Promise<void> {
  const path = resolveAgentLabAutomationsPath(workspaceRoot);
  await ensureDir(dirname(path));
  await writeFile(path, JSON.stringify({ ...store, updatedAt: Date.now() }, null, 2) + "\n", "utf8");
}

function validateCampaignWorkflowRunId(value: unknown): string {
  const raw = typeof value === "string" ? value.trim() : "";
  if (!raw) {
    throw new ApiError(400, "invalid_payload", "campaign workflow run id is required");
  }
  if (raw.length > 100) {
    throw new ApiError(400, "invalid_payload", "campaign workflow run id is too long");
  }
  if (!/^[a-zA-Z0-9_-]+$/.test(raw)) {
    throw new ApiError(400, "invalid_payload", "campaign workflow run id must match /^[a-zA-Z0-9_-]+$/");
  }
  return raw;
}

function normalizeCampaignWorkflowRunStatus(value: unknown): CampaignWorkflowRunStatus {
  const raw = typeof value === "string" ? value.trim().toLowerCase() : "";
  if (raw === "passed" || raw === "failed") return raw;
  return "running";
}

async function readAgentLabCampaignWorkflowRuns(workspaceRoot: string): Promise<AgentLabCampaignWorkflowRunStore> {
  const path = resolveAgentLabCampaignWorkflowRunsPath(workspaceRoot);
  if (!(await exists(path))) {
    return { schemaVersion: 1, updatedAt: Date.now(), items: [] };
  }
  try {
    const raw = await readFile(path, "utf8");
    const parsed = JSON.parse(raw) as Partial<AgentLabCampaignWorkflowRunStore>;
    const items = Array.isArray(parsed.items) ? parsed.items : [];
    const normalized: AgentLabCampaignWorkflowRun[] = [];
    for (const item of items) {
      if (!item || typeof item !== "object") continue;
      const record = item as Record<string, unknown>;
      const id = typeof record.id === "string" ? record.id.trim() : "";
      const campaignId = typeof record.campaignId === "string" ? record.campaignId.trim() : "";
      const sessionId = typeof record.sessionId === "string" ? record.sessionId.trim() : "";
      if (!id || !campaignId || !sessionId) continue;
      const timelineRaw = Array.isArray(record.timeline) ? record.timeline : [];
      const timeline: WorkflowRunTimelineStep[] = [];
      for (const t of timelineRaw) {
        if (!t || typeof t !== "object") continue;
        const r = t as Record<string, unknown>;
        const step = typeof r.step === "string" ? r.step.trim() : "";
        const at = typeof r.at === "number" ? r.at : Date.now();
        const st = typeof r.status === "string" ? (r.status as WorkflowRunTimelineStep["status"]) : "pending";
        if (["pending", "running", "ok", "fail"].indexOf(st) === -1) continue;
        timeline.push({
          step: step || "step",
          at,
          status: st,
          detail: typeof r.detail === "string" ? r.detail : undefined,
        });
      }
      const fixClass = typeof record.fixClassification === "string" ? record.fixClassification : undefined;
      const validFix: WorkflowRunFixClassification[] = ["schema_fix", "connection_fix", "validation_fix", "retry", "timeout", "auth", "unknown"];
      normalized.push({
        id,
        campaignId,
        engine: "n8n",
        mode: "mcp-self-heal",
        dryRun: record.dryRun !== false,
        maxRetries: clampRetryCount(record.maxRetries, 3),
        retriesUsed: typeof record.retriesUsed === "number" ? Math.max(0, Math.trunc(record.retriesUsed)) : undefined,
        sessionId,
        status: normalizeCampaignWorkflowRunStatus(record.status),
        workflowId: typeof record.workflowId === "string" ? record.workflowId : undefined,
        summary: typeof record.summary === "string" ? record.summary : undefined,
        errors: Array.isArray(record.errors) ? record.errors.filter((entry): entry is string => typeof entry === "string").slice(0, 20) : [],
        fixesApplied: Array.isArray(record.fixesApplied)
          ? record.fixesApplied.filter((entry): entry is string => typeof entry === "string").slice(0, 20)
          : [],
        timeline,
        fixClassification: fixClass && validFix.includes(fixClass as WorkflowRunFixClassification) ? (fixClass as WorkflowRunFixClassification) : undefined,
        startedAt: typeof record.startedAt === "number" ? record.startedAt : Date.now(),
        lastCheckedAt: typeof record.lastCheckedAt === "number" ? record.lastCheckedAt : undefined,
        updatedAt: typeof record.updatedAt === "number" ? record.updatedAt : Date.now(),
      });
    }
    return {
      schemaVersion: typeof parsed.schemaVersion === "number" ? parsed.schemaVersion : 1,
      updatedAt: typeof parsed.updatedAt === "number" ? parsed.updatedAt : Date.now(),
      items: normalized,
    };
  } catch {
    throw new ApiError(422, "invalid_json", "Failed to parse campaign workflow runs");
  }
}

async function writeAgentLabCampaignWorkflowRuns(
  workspaceRoot: string,
  store: AgentLabCampaignWorkflowRunStore,
): Promise<void> {
  const path = resolveAgentLabCampaignWorkflowRunsPath(workspaceRoot);
  await ensureDir(dirname(path));
  await writeFile(path, JSON.stringify({ ...store, updatedAt: Date.now() }, null, 2) + "\n", "utf8");
}

function validateCampaignId(value: unknown): string {
  const raw = typeof value === "string" ? value.trim() : "";
  if (!raw) {
    throw new ApiError(400, "invalid_payload", "campaign id is required");
  }
  if (raw.length > 80) {
    throw new ApiError(400, "invalid_payload", "campaign id is too long");
  }
  if (!/^[a-zA-Z0-9_-]+$/.test(raw)) {
    throw new ApiError(400, "invalid_payload", "campaign id must match /^[a-zA-Z0-9_-]+$/");
  }
  return raw;
}

function parseStringList(value: unknown): string[] {
  if (!Array.isArray(value)) return [];
  return value
    .map((entry) => (typeof entry === "string" ? entry.trim() : ""))
    .filter(Boolean)
    .slice(0, 32);
}

function parseCampaignStatus(value: unknown): CampaignStatus {
  const raw = typeof value === "string" ? value.trim().toLowerCase() : "";
  if (raw === "active" || raw === "paused" || raw === "completed" || raw === "failed") {
    return raw;
  }
  return "draft";
}

function parseOptionalNumber(value: unknown): number | undefined {
  if (value == null) return undefined;
  const num = typeof value === "number" ? value : Number(value);
  if (!Number.isFinite(num)) return undefined;
  return num;
}

function parseCampaignMetrics(value: unknown): CampaignMetrics | undefined {
  if (!value || typeof value !== "object") return undefined;
  const metrics = value as Record<string, unknown>;
  const spend = parseOptionalNumber(metrics.spend);
  const leads = parseOptionalNumber(metrics.leads);
  const revenue = parseOptionalNumber(metrics.revenue);
  const roiPct = parseOptionalNumber(metrics.roiPct);
  if (spend == null && leads == null && revenue == null && roiPct == null) return undefined;
  return { spend, leads, revenue, roiPct };
}

function normalizeCampaignChannelRuns(value: unknown): CampaignChannelRun[] | undefined {
  if (!Array.isArray(value)) return undefined;
  const normalized: CampaignChannelRun[] = [];
  for (const entry of value) {
    if (!entry || typeof entry !== "object") continue;
    const record = entry as Record<string, unknown>;
    const channel = typeof record.channel === "string" ? record.channel.trim() : "";
    if (!channel) continue;
    const statusRaw = typeof record.status === "string" ? record.status.trim().toLowerCase() : "";
    const status: CampaignChannelRunStatus =
      statusRaw === "running" || statusRaw === "succeeded" || statusRaw === "failed" ? statusRaw : "pending";
    const attemptsRaw = parseOptionalNumber(record.attempts);
    const maxRetriesRaw = parseOptionalNumber(record.maxRetries);
    normalized.push({
      channel,
      status,
      attempts: attemptsRaw != null ? Math.max(0, Math.trunc(attemptsRaw)) : 0,
      maxRetries: maxRetriesRaw != null ? Math.max(0, Math.trunc(maxRetriesRaw)) : 0,
      startedAt: typeof record.startedAt === "number" ? record.startedAt : undefined,
      finishedAt: typeof record.finishedAt === "number" ? record.finishedAt : undefined,
      sessionId: typeof record.sessionId === "string" ? record.sessionId : undefined,
      error: typeof record.error === "string" ? record.error : undefined,
    });
  }
  return normalized.length ? normalized : undefined;
}

function parseCampaignGuardrails(value: unknown, fallbackBudget: number): CampaignGuardrails {
  const record = value && typeof value === "object" ? (value as Record<string, unknown>) : {};
  const maxBudgetRaw = parseOptionalNumber(record.maxBudget);
  const maxBudget = maxBudgetRaw != null && maxBudgetRaw > 0 ? maxBudgetRaw : fallbackBudget;
  if (!Number.isFinite(maxBudget) || maxBudget <= 0) {
    throw new ApiError(400, "invalid_payload", "guardrails.maxBudget must be > 0");
  }
  const maxDailySpend = parseOptionalNumber(record.maxDailySpend);
  const targetCpl = parseOptionalNumber(record.targetCpl);
  const minRoiPct = parseOptionalNumber(record.minRoiPct);
  if (maxDailySpend != null && maxDailySpend <= 0) {
    throw new ApiError(400, "invalid_payload", "guardrails.maxDailySpend must be > 0");
  }
  return {
    maxBudget,
    ...(maxDailySpend != null ? { maxDailySpend } : {}),
    ...(targetCpl != null ? { targetCpl } : {}),
    ...(minRoiPct != null ? { minRoiPct } : {}),
  };
}

function normalizeCampaignFeedback(value: unknown): CampaignFeedback[] {
  if (!Array.isArray(value)) return [];
  const normalized: CampaignFeedback[] = [];
  for (const entry of value) {
    if (!entry || typeof entry !== "object") continue;
    const record = entry as Record<string, unknown>;
    const outcomeRaw = typeof record.outcome === "string" ? record.outcome.trim().toLowerCase() : "";
    if (outcomeRaw !== "success" && outcomeRaw !== "failed" && outcomeRaw !== "mixed") continue;
    const id = typeof record.id === "string" && record.id.trim() ? record.id.trim() : shortId();
    normalized.push({
      id,
      outcome: outcomeRaw,
      notes: typeof record.notes === "string" ? record.notes : undefined,
      metrics: parseCampaignMetrics(record.metrics),
      createdAt: typeof record.createdAt === "number" ? record.createdAt : Date.now(),
    });
  }
  return normalized.slice(-100);
}

function buildCampaignExecutionPrompt(campaign: AgentLabCampaign): string {
  const channels = campaign.channels.length ? campaign.channels.join(", ") : "best-fit channels";
  const locations = campaign.locations.length ? campaign.locations.join(", ") : "primary target locations";
  const guardrails = [
    `maxBudget=${campaign.guardrails.maxBudget}`,
    campaign.guardrails.maxDailySpend != null ? `maxDailySpend=${campaign.guardrails.maxDailySpend}` : null,
    campaign.guardrails.targetCpl != null ? `targetCpl=${campaign.guardrails.targetCpl}` : null,
    campaign.guardrails.minRoiPct != null ? `minRoiPct=${campaign.guardrails.minRoiPct}` : null,
  ]
    .filter(Boolean)
    .join(", ");
  const sim = campaign.simulationSummary?.trim()
    ? `Simulation summary: ${campaign.simulationSummary.trim()}`
    : "Run a quick audience simulation before execution and adapt messaging.";
  return [
    `Campaign: ${campaign.name}`,
    `Product: ${campaign.product}`,
    `Offer: ${campaign.offer}`,
    `Goal: ${campaign.goal}`,
    `Budget: ${campaign.budget}`,
    `Audience: ${campaign.audience?.trim() || "infer from product/offer/goal"}`,
    `Locations: ${locations}`,
    `Channels: ${channels}`,
    sim,
    `Guardrails: ${guardrails}`,
    "Generate and execute a channel plan, prioritize ROI, pause poor performers, and report next actions.",
  ].join("\n");
}

function buildN8nWorkflowFromCampaign(campaign: AgentLabCampaign) {
  const now = new Date().toISOString();
  const webhookPath = `campaign-${campaign.id}`;
  const channelSummary = campaign.channels.length ? campaign.channels.join(", ") : "best-fit channels";
  const locationSummary = campaign.locations.length ? campaign.locations.join(", ") : "primary locations";
  const nodes = [
    {
      id: "webhook-trigger",
      name: "Campaign Trigger",
      type: "n8n-nodes-base.webhook",
      typeVersion: 1,
      position: [200, 260],
      parameters: {
        httpMethod: "POST",
        path: webhookPath,
        responseMode: "onReceived",
      },
    },
    {
      id: "build-plan",
      name: "Build Plan",
      type: "n8n-nodes-base.set",
      typeVersion: 2,
      position: [450, 260],
      parameters: {
        mode: "manual",
        fields: {
          string: [
            { name: "campaignId", value: campaign.id },
            { name: "campaignName", value: campaign.name },
            { name: "product", value: campaign.product },
            { name: "offer", value: campaign.offer },
            { name: "goal", value: campaign.goal },
            { name: "audience", value: campaign.audience ?? "" },
            { name: "channels", value: channelSummary },
            { name: "locations", value: locationSummary },
            { name: "executionPrompt", value: campaign.executionPrompt ?? buildCampaignExecutionPrompt(campaign) },
            { name: "generatedAt", value: now },
          ],
          number: [
            { name: "budget", value: campaign.budget },
            { name: "maxBudget", value: campaign.guardrails.maxBudget },
            { name: "maxDailySpend", value: campaign.guardrails.maxDailySpend ?? 0 },
            { name: "targetCpl", value: campaign.guardrails.targetCpl ?? 0 },
            { name: "minRoiPct", value: campaign.guardrails.minRoiPct ?? 0 },
          ],
        },
      },
    },
    {
      id: "return",
      name: "Return Payload",
      type: "n8n-nodes-base.respondToWebhook",
      typeVersion: 1,
      position: [700, 260],
      parameters: {
        respondWith: "json",
        responseBody:
          "={\"ok\":true,\"campaignId\":\"{{$json.campaignId}}\",\"name\":\"{{$json.campaignName}}\",\"goal\":\"{{$json.goal}}\",\"budget\":{{$json.budget}},\"channels\":\"{{$json.channels}}\",\"locations\":\"{{$json.locations}}\",\"executionPrompt\":\"{{$json.executionPrompt}}\"}",
      },
    },
  ];

  return {
    name: `OpenWork Campaign - ${campaign.name}`,
    active: false,
    nodes,
    connections: {
      "Campaign Trigger": {
        main: [[{ node: "Build Plan", type: "main", index: 0 }]],
      },
      "Build Plan": {
        main: [[{ node: "Return Payload", type: "main", index: 0 }]],
      },
    },
    settings: {
      executionOrder: "v1",
      timezone: "UTC",
      saveDataErrorExecution: "all",
      saveDataSuccessExecution: "all",
    },
    pinData: {},
    tags: ["openwork", "campaign", "agentlab"],
  };
}

function clampRetryCount(value: unknown, fallback = 3): number {
  const raw = typeof value === "number" ? value : Number(value);
  if (!Number.isFinite(raw)) return fallback;
  const int = Math.trunc(raw);
  if (int < 1) return 1;
  if (int > 8) return 8;
  return int;
}

function buildN8nMcpSelfHealPrompt(input: {
  campaign: AgentLabCampaign;
  workflow: Record<string, unknown>;
  maxRetries: number;
  dryRun: boolean;
}): string {
  const { campaign, workflow, maxRetries, dryRun } = input;
  const workflowJson = JSON.stringify(workflow, null, 2);
  return [
    `You are an automation reliability agent for campaign "${campaign.name}" (${campaign.id}).`,
    "Goal: create an n8n workflow through MCP tools, validate it, and self-heal until it passes or retries are exhausted.",
    "",
    "Constraints:",
    `- max retries: ${maxRetries}`,
    `- mode: ${dryRun ? "dry-run (no irreversible side effects)" : "live"}`,
    "- prefer safe validation steps first, then apply minimal fixes",
    "- if a step fails, capture exact error and patch only failing parts",
    "",
    "Required loop:",
    "1) Create/import workflow in n8n MCP using the JSON payload.",
    "2) Validate schema and node connections.",
    "3) Run a smoke test.",
    "4) If test fails, debug and repair, then retest.",
    "5) Repeat until pass or retries exhausted.",
    "",
    "Output a concise structured report with:",
    "- status: passed | failed",
    "- retriesUsed",
    "- workflowId (if available)",
    "- errors",
    "- fixesApplied",
    "- nextActions",
    "",
    "n8n workflow JSON:",
    workflowJson,
  ].join("\n");
}

function collectStringsForRunParse(value: unknown, out: string[] = []): string[] {
  if (typeof value === "string") {
    const text = value.trim();
    if (text) out.push(text);
    return out;
  }
  if (Array.isArray(value)) {
    for (const item of value) collectStringsForRunParse(item, out);
    return out;
  }
  if (value && typeof value === "object") {
    for (const item of Object.values(value as Record<string, unknown>)) {
      collectStringsForRunParse(item, out);
    }
  }
  return out;
}

function detectCampaignRunResultFromSessionPayload(payload: unknown) {
  const texts = collectStringsForRunParse(payload);
  const blob = texts.join("\n");
  const lower = blob.toLowerCase();

  const passed =
    /status["'\s:=]+passed\b/i.test(blob) ||
    /smoke test pass/.test(lower) ||
    /validation pass/.test(lower) ||
    /completed successfully/.test(lower);
  const failed =
    /status["'\s:=]+failed\b/i.test(blob) ||
    /smoke test failed/.test(lower) ||
    /validation failed/.test(lower) ||
    /exception/.test(lower) ||
    /\berror\b/.test(lower);

  const retriesMatch = blob.match(/retries(?:Used| used)?["'\s:=]+(\d+)/i);
  const workflowIdMatch = blob.match(/workflow(?:Id| ID)?["'\s:=]+([A-Za-z0-9_-]+)/i);
  const roiMatch = blob.match(/roi(?:Pct| %)?["'\s:=]+(-?\d+(?:\.\d+)?)/i);
  const spendMatch = blob.match(/spend["'\s:=]+(-?\d+(?:\.\d+)?)/i);
  const leadsMatch = blob.match(/leads["'\s:=]+(-?\d+(?:\.\d+)?)/i);
  const revenueMatch = blob.match(/revenue["'\s:=]+(-?\d+(?:\.\d+)?)/i);

  const errors = texts
    .filter((line) => /\berror\b|\bfailed\b|\bexception\b/i.test(line))
    .slice(0, 8);
  const fixesApplied = texts
    .filter((line) => /\bfix(ed)?\b|\bpatched?\b|\bretry\b/i.test(line))
    .slice(0, 8);

  const timeline: WorkflowRunTimelineStep[] = [];
  const stepPatterns = [
    { name: "create", re: /create|import|workflow\s+created/i },
    { name: "validate", re: /validat(e|ion)|schema/i },
    { name: "smoke_test", re: /smoke\s*test|test\s+run/i },
    { name: "repair", re: /repair|fix|patch|retry/i },
  ];
  for (const { name, re } of stepPatterns) {
    const line = texts.find((l) => re.test(l));
    if (line) {
      const stepStatus = /\b(failed|error|exception)\b/i.test(line) ? "fail" : /\b(pass|ok|success)\b/i.test(line) ? "ok" : "running";
      timeline.push({
        step: name,
        at: Date.now(),
        status: stepStatus as WorkflowRunTimelineStep["status"],
        detail: line.length > 120 ? line.slice(0, 120) + "…" : line,
      });
    }
  }

  let fixClassification: WorkflowRunFixClassification = "unknown";
  const allFix = [...fixesApplied, ...errors].join(" ").toLowerCase();
  if (/schema|json|structure/i.test(allFix)) fixClassification = "schema_fix";
  else if (/connection|node\s*link|edge/i.test(allFix)) fixClassification = "connection_fix";
  else if (/validat|check\s*fail/i.test(allFix)) fixClassification = "validation_fix";
  else if (/retry|retries/i.test(allFix)) fixClassification = "retry";
  else if (/timeout|timed\s*out/i.test(allFix)) fixClassification = "timeout";
  else if (/auth|token|credential/i.test(allFix)) fixClassification = "auth";

  return {
    status: failed ? "failed" : passed ? "passed" : ("running" as CampaignWorkflowRunStatus),
    retriesUsed: retriesMatch ? Number.parseInt(retriesMatch[1] ?? "0", 10) : undefined,
    workflowId: workflowIdMatch?.[1] ?? undefined,
    summary: texts.find((line) => /status|summary|result|completed|failed|passed/i.test(line)) ?? undefined,
    errors,
    fixesApplied,
    timeline,
    fixClassification,
    metrics: {
      roiPct: roiMatch ? Number.parseFloat(roiMatch[1] ?? "") : undefined,
      spend: spendMatch ? Number.parseFloat(spendMatch[1] ?? "") : undefined,
      leads: leadsMatch ? Number.parseFloat(leadsMatch[1] ?? "") : undefined,
      revenue: revenueMatch ? Number.parseFloat(revenueMatch[1] ?? "") : undefined,
    },
  };
}

function clampTimeoutMs(value: unknown, fallback = 20_000): number {
  const raw = typeof value === "number" ? value : Number(value);
  if (!Number.isFinite(raw)) return fallback;
  const int = Math.trunc(raw);
  if (int < 1_000) return 1_000;
  if (int > 120_000) return 120_000;
  return int;
}

function normalizePathSegment(value: unknown, fallback: string): string {
  const raw = typeof value === "string" ? value.trim() : "";
  if (!raw) return fallback;
  return raw.startsWith("/") ? raw : `/${raw}`;
}

function parseMiroFishConfig(openworkConfig: Record<string, unknown>): MiroFishConfig | null {
  const raw = openworkConfig.mirofish;
  if (!raw || typeof raw !== "object") return null;
  const record = raw as Record<string, unknown>;
  const baseUrl = typeof record.baseUrl === "string" ? record.baseUrl.trim() : "";
  if (!baseUrl) return null;
  return {
    enabled: record.enabled !== false,
    baseUrl,
    healthPath: normalizePathSegment(record.healthPath, "/health"),
    simulatePath: normalizePathSegment(record.simulatePath, "/simulate"),
    apiKey: typeof record.apiKey === "string" && record.apiKey.trim() ? record.apiKey.trim() : undefined,
    timeoutMs: clampTimeoutMs(record.timeoutMs, 20_000),
  };
}

function extractFirstString(input: unknown): string | undefined {
  if (typeof input === "string" && input.trim()) return input.trim();
  if (Array.isArray(input)) {
    for (const item of input) {
      const nested = extractFirstString(item);
      if (nested) return nested;
    }
  }
  if (input && typeof input === "object") {
    for (const value of Object.values(input as Record<string, unknown>)) {
      const nested = extractFirstString(value);
      if (nested) return nested;
    }
  }
  return undefined;
}

function extractStringList(input: unknown): string[] {
  if (!Array.isArray(input)) return [];
  const seen = new Set<string>();
  const out: string[] = [];
  for (const value of input) {
    if (typeof value !== "string") continue;
    const trimmed = value.trim();
    if (!trimmed) continue;
    const key = trimmed.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(trimmed);
  }
  return out;
}

function extractNumber(input: unknown): number | undefined {
  const num = typeof input === "number" ? input : Number(input);
  return Number.isFinite(num) ? num : undefined;
}

function mergeDistinctStrings(a: string[], b: string[]): string[] {
  const seen = new Set<string>();
  const out: string[] = [];
  for (const value of [...a, ...b]) {
    const trimmed = value.trim();
    if (!trimmed) continue;
    const key = trimmed.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(trimmed);
  }
  return out;
}

function inferChannelSuggestions(campaign: AgentLabCampaign): string[] {
  const source = `${campaign.goal} ${campaign.product} ${campaign.offer}`.toLowerCase();
  const channels: string[] = [];
  if (/b2b|saas|founder|enterprise|linkedin/.test(source)) {
    channels.push("linkedin", "email");
  }
  if (/d2c|ecommerce|fashion|shirt|consumer|b2c/.test(source)) {
    channels.push("meta", "google", "whatsapp");
  }
  if (/real estate|property|site visit|broker/.test(source)) {
    channels.push("meta", "google", "whatsapp");
  }
  if (channels.length === 0) {
    channels.push("email", "linkedin", "whatsapp");
  }
  return mergeDistinctStrings(channels, campaign.channels);
}

function inferAudienceSuggestion(campaign: AgentLabCampaign): string {
  const source = `${campaign.goal} ${campaign.product} ${campaign.offer}`.toLowerCase();
  if (/b2b|saas|enterprise|crm|api|software|founder/.test(source)) {
    return "B2B founders, growth leads, and sales managers in SMB and mid-market companies";
  }
  if (/real estate|property|site visit|flat|villa|broker/.test(source)) {
    return "Home buyers and investors actively searching property options in target cities";
  }
  if (/fashion|shirt|clothing|apparel|d2c|consumer/.test(source)) {
    return "Style-conscious shoppers aged 18-35 interested in affordable premium fashion";
  }
  return "Decision-makers and buyers likely to respond to this offer based on intent and budget fit";
}

function inferLocationSuggestions(campaign: AgentLabCampaign): string[] {
  const source = `${campaign.goal} ${campaign.product} ${campaign.offer}`.toLowerCase();
  const cities: string[] = [];
  if (/india|delhi|mumbai|bangalore|bengaluru|hyderabad|pune|chennai|kolkata/.test(source)) {
    cities.push("Bengaluru", "Mumbai", "Delhi NCR", "Hyderabad", "Pune");
  }
  if (/real estate|property|site visit/.test(source)) {
    cities.push("Bengaluru", "Mumbai", "Pune");
  }
  if (cities.length === 0) {
    cities.push("Bengaluru", "Mumbai", "Delhi NCR");
  }
  return mergeDistinctStrings(cities, campaign.locations);
}

function applyCampaignAutoTargeting(campaign: AgentLabCampaign): AgentLabCampaign {
  const hasAudience = Boolean(campaign.audience?.trim());
  if (!hasAudience) {
    campaign.audience = inferAudienceSuggestion(campaign);
  }
  if (!campaign.locations.length) {
    campaign.locations = inferLocationSuggestions(campaign);
  }
  if (!campaign.channels.length) {
    campaign.channels = inferChannelSuggestions(campaign);
  }
  return campaign;
}

function evaluateCampaignGuardrails(campaign: AgentLabCampaign) {
  const metrics = campaign.metrics;
  const breaches: Array<{ code: "maxBudget" | "maxDailySpend" | "targetCpl" | "minRoiPct"; message: string }> = [];
  const spend = metrics?.spend;
  const leads = metrics?.leads;
  const roiPct = metrics?.roiPct;
  const cpl = spend != null && leads != null && leads > 0 ? spend / leads : undefined;

  if (spend != null && spend > campaign.guardrails.maxBudget) {
    breaches.push({
      code: "maxBudget",
      message: `Spend ${spend.toFixed(2)} exceeded max budget ${campaign.guardrails.maxBudget.toFixed(2)}.`,
    });
  }
  if (campaign.guardrails.maxDailySpend != null && spend != null && spend > campaign.guardrails.maxDailySpend) {
    breaches.push({
      code: "maxDailySpend",
      message: `Spend ${spend.toFixed(2)} exceeded daily spend limit ${campaign.guardrails.maxDailySpend.toFixed(2)}.`,
    });
  }
  if (campaign.guardrails.targetCpl != null && cpl != null && cpl > campaign.guardrails.targetCpl) {
    breaches.push({
      code: "targetCpl",
      message: `CPL ${cpl.toFixed(2)} exceeded target CPL ${campaign.guardrails.targetCpl.toFixed(2)}.`,
    });
  }
  if (campaign.guardrails.minRoiPct != null && roiPct != null && roiPct < campaign.guardrails.minRoiPct) {
    breaches.push({
      code: "minRoiPct",
      message: `ROI ${roiPct.toFixed(2)}% is below minimum ROI ${campaign.guardrails.minRoiPct.toFixed(2)}%.`,
    });
  }

  return {
    breached: breaches.length > 0,
    breaches,
    derived: {
      spend: spend ?? null,
      leads: leads ?? null,
      roiPct: roiPct ?? null,
      cpl: cpl ?? null,
    },
  };
}

function buildAgentLab24hReport(store: AgentLabCampaignStore): {
  periodHours: number;
  generatedAt: number;
  windowStart: number;
  campaigns: Array<{
    id: string;
    name: string;
    status: CampaignStatus;
    budget: number;
    lastRunAt?: number;
    spend?: number;
    leads?: number;
    roiPct?: number;
    feedbackOutcomes: { success: number; failed: number; mixed: number };
    guardrailBreached: boolean;
  }>;
  summary: {
    totalCampaigns: number;
    activeCount: number;
    pausedCount: number;
    failedCount: number;
    completedCount: number;
    runsInWindow: number;
    totalSpend: number;
    totalLeads: number;
    conversionsSuccess: number;
    conversionsFailed: number;
    conversionsMixed: number;
    recommendations: string[];
  };
} {
  const now = Date.now();
  const periodHours = 24;
  const windowStart = now - periodHours * 60 * 60 * 1000;
  const campaignsInWindow: typeof store.items = [];
  for (const c of store.items) {
    const lastRun = c.lastRunAt ?? c.updatedAt ?? c.createdAt ?? 0;
    if (lastRun >= windowStart) campaignsInWindow.push(c);
  }

  const campaignRows = campaignsInWindow.map((c) => {
    const guardrails = evaluateCampaignGuardrails(c);
    const feedbackOutcomes = { success: 0, failed: 0, mixed: 0 };
    for (const f of c.feedback) {
      if (f.outcome === "success") feedbackOutcomes.success += 1;
      else if (f.outcome === "failed") feedbackOutcomes.failed += 1;
      else feedbackOutcomes.mixed += 1;
    }
    return {
      id: c.id,
      name: c.name,
      status: c.status,
      budget: c.budget,
      lastRunAt: c.lastRunAt,
      spend: c.metrics?.spend,
      leads: c.metrics?.leads,
      roiPct: c.metrics?.roiPct,
      feedbackOutcomes,
      guardrailBreached: guardrails.breached,
    };
  });

  let totalSpend = 0;
  let totalLeads = 0;
  let conversionsSuccess = 0;
  let conversionsFailed = 0;
  let conversionsMixed = 0;
  const recommendations: string[] = [];

  for (const row of campaignRows) {
    if (row.spend != null) totalSpend += row.spend;
    if (row.leads != null) totalLeads += row.leads;
    conversionsSuccess += row.feedbackOutcomes.success;
    conversionsFailed += row.feedbackOutcomes.failed;
    conversionsMixed += row.feedbackOutcomes.mixed;

    if (row.guardrailBreached && row.status === "active") {
      recommendations.push(`Pause "${row.name}": guardrail breach.`);
    }
    if (row.roiPct != null && row.roiPct < 0 && row.status === "active") {
      recommendations.push(`Review "${row.name}": negative ROI (${row.roiPct.toFixed(1)}%).`);
    }
    if (row.feedbackOutcomes.failed > 0 && row.status !== "paused" && row.status !== "failed") {
      recommendations.push(`Review "${row.name}": has failed feedback.`);
    }
  }

  const activeCount = campaignRows.filter((r) => r.status === "active").length;
  const pausedCount = campaignRows.filter((r) => r.status === "paused").length;
  const failedCount = campaignRows.filter((r) => r.status === "failed").length;
  const completedCount = campaignRows.filter((r) => r.status === "completed").length;

  return {
    periodHours,
    generatedAt: now,
    windowStart,
    campaigns: campaignRows,
    summary: {
      totalCampaigns: campaignRows.length,
      activeCount,
      pausedCount,
      failedCount,
      completedCount,
      runsInWindow: campaignRows.length,
      totalSpend,
      totalLeads,
      conversionsSuccess,
      conversionsFailed,
      conversionsMixed,
      recommendations,
    },
  };
}

function normalizeChannelName(value: string): string {
  return value.trim().toLowerCase().replace(/\s+/g, "-");
}

function buildChannelExecutionPrompt(campaign: AgentLabCampaign, channel: string): string {
  return [
    `Execute campaign "${campaign.name}" on channel "${channel}".`,
    `Product: ${campaign.product}`,
    `Offer: ${campaign.offer}`,
    `Goal: ${campaign.goal}`,
    `Audience: ${campaign.audience ?? "auto-target"}`,
    `Locations: ${campaign.locations.join(", ") || "best-fit locations"}`,
    `Budget guardrail max: ${campaign.guardrails.maxBudget}`,
    "Return short output with: status, channel, actionsTaken, blockers.",
  ].join("\n");
}

async function executeCampaignChannelRuns(input: {
  workspace: WorkspaceInfo;
  campaign: AgentLabCampaign;
  maxRetries: number;
}): Promise<CampaignChannelRun[]> {
  const { workspace, campaign, maxRetries } = input;
  const channels = campaign.channels.length ? campaign.channels : inferChannelSuggestions(campaign);
  const runs: CampaignChannelRun[] = [];

  for (const rawChannel of channels) {
    const channel = normalizeChannelName(rawChannel);
    const run: CampaignChannelRun = {
      channel,
      status: "pending",
      attempts: 0,
      maxRetries,
    };
    runs.push(run);

    for (let attempt = 1; attempt <= maxRetries + 1; attempt += 1) {
      run.attempts = attempt;
      run.status = "running";
      if (!run.startedAt) run.startedAt = Date.now();
      try {
        const created = await fetchOpencodeJson(workspace, "/session", {
          method: "POST",
          body: { title: `Channel ${channel}: ${campaign.name}` },
        });
        const sessionId = typeof created?.id === "string" ? created.id : String(created?.id ?? "");
        if (!sessionId.trim()) {
          throw new ApiError(502, "opencode_failed", "OpenCode session did not return an id");
        }
        run.sessionId = sessionId;
        await fetchOpencodeJson(workspace, `/session/${encodeURIComponent(sessionId)}/prompt_async`, {
          method: "POST",
          body: {
            parts: [{ type: "text", text: buildChannelExecutionPrompt(campaign, channel) }],
          },
        });
        run.status = "succeeded";
        run.error = undefined;
        run.finishedAt = Date.now();
        break;
      } catch (error) {
        run.error = error instanceof Error ? error.message : String(error);
        if (attempt > maxRetries) {
          run.status = "failed";
          run.finishedAt = Date.now();
          break;
        }
      }
    }
  }

  return runs;
}

async function fetchMiroFishJson(
  mirofish: MiroFishConfig,
  path: string,
  init: { method: "GET" | "POST"; body?: unknown },
): Promise<{ ok: boolean; status: number; body: unknown; text: string }> {
  const url = new URL(mirofish.baseUrl);
  url.pathname = path.startsWith("/") ? path : `/${path}`;
  url.search = "";

  const headers = new Headers();
  if (init.method === "POST") headers.set("Content-Type", "application/json");
  if (mirofish.apiKey) headers.set("Authorization", `Bearer ${mirofish.apiKey}`);

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort("timeout"), mirofish.timeoutMs);
  try {
    const response = await fetch(url.toString(), {
      method: init.method,
      headers,
      body: init.body === undefined ? undefined : JSON.stringify(init.body),
      signal: controller.signal,
    });
    const text = await response.text();
    let body: unknown = null;
    try {
      body = text ? JSON.parse(text) : null;
    } catch {
      body = text;
    }
    return { ok: response.ok, status: response.status, body, text };
  } finally {
    clearTimeout(timer);
  }
}

function parseMiroFishSimulationPayload(payload: unknown, campaign: AgentLabCampaign): MiroFishSimulationResult {
  const record = payload && typeof payload === "object" ? (payload as Record<string, unknown>) : {};
  const data = record.data && typeof record.data === "object" ? (record.data as Record<string, unknown>) : {};
  const result = record.result && typeof record.result === "object" ? (record.result as Record<string, unknown>) : {};

  const summary =
    extractFirstString(record.summary) ??
    extractFirstString(record.report) ??
    extractFirstString(data.summary) ??
    extractFirstString(result.summary) ??
    "Simulation completed. Review report and run tests on the recommended channels.";
  const audience =
    extractFirstString(record.audience) ??
    extractFirstString(record.targetAudience) ??
    extractFirstString(data.audience) ??
    extractFirstString(result.audience);
  const locations = mergeDistinctStrings(
    extractStringList(record.locations),
    mergeDistinctStrings(extractStringList(data.locations), extractStringList(result.locations)),
  );
  const channels = mergeDistinctStrings(
    extractStringList(record.channels),
    mergeDistinctStrings(extractStringList(data.channels), extractStringList(result.channels)),
  );

  const confidence =
    extractNumber(record.confidence) ??
    extractNumber(record.confidenceScore) ??
    extractNumber(data.confidence) ??
    extractNumber(result.confidence);

  const roiPct =
    extractNumber(record.roiPct) ??
    extractNumber(data.roiPct) ??
    extractNumber(result.roiPct) ??
    extractNumber(record.roi);
  const leads = extractNumber(record.leads) ?? extractNumber(data.leads) ?? extractNumber(result.leads);
  const spend = extractNumber(record.spend) ?? extractNumber(data.spend) ?? extractNumber(result.spend);
  const revenue = extractNumber(record.revenue) ?? extractNumber(data.revenue) ?? extractNumber(result.revenue);
  const metrics =
    roiPct != null || leads != null || spend != null || revenue != null
      ? {
          ...(spend != null ? { spend } : {}),
          ...(leads != null ? { leads } : {}),
          ...(revenue != null ? { revenue } : {}),
          ...(roiPct != null ? { roiPct } : {}),
        }
      : undefined;

  return {
    summary,
    audience: audience ?? campaign.audience,
    confidence,
    locations: locations.length ? mergeDistinctStrings(campaign.locations, locations) : campaign.locations,
    channels: channels.length ? mergeDistinctStrings(campaign.channels, channels) : inferChannelSuggestions(campaign),
    metrics,
    raw: payload,
  };
}

async function simulateCampaignWithMiroFish(workspaceRoot: string, campaign: AgentLabCampaign): Promise<MiroFishSimulationResult> {
  const openworkConfig = await readOpenworkConfig(workspaceRoot);
  const mirofish = parseMiroFishConfig(openworkConfig);
  if (!mirofish || !mirofish.enabled) {
    throw new ApiError(400, "mirofish_unconfigured", "MiroFish is not configured for this workspace");
  }
  const requestBody = {
    campaign: {
      id: campaign.id,
      name: campaign.name,
      product: campaign.product,
      offer: campaign.offer,
      goal: campaign.goal,
      budget: campaign.budget,
      audience: campaign.audience ?? null,
      locations: campaign.locations,
      channels: campaign.channels,
      guardrails: campaign.guardrails,
    },
    prediction: {
      ask: "Simulate likely buyer behavior and recommend best audience, channels, and ROI strategy.",
      population: 1000,
    },
  };
  const response = await fetchMiroFishJson(mirofish, mirofish.simulatePath, { method: "POST", body: requestBody });
  if (!response.ok) {
    throw new ApiError(502, "mirofish_request_failed", "MiroFish simulation failed", {
      status: response.status,
      body: response.body,
    });
  }
  return parseMiroFishSimulationPayload(response.body, campaign);
}

async function readAgentLabCampaigns(workspaceRoot: string): Promise<AgentLabCampaignStore> {
  const path = resolveAgentLabCampaignsPath(workspaceRoot);
  if (!(await exists(path))) {
    return { schemaVersion: 1, updatedAt: Date.now(), items: [] };
  }
  try {
    const raw = await readFile(path, "utf8");
    const parsed = JSON.parse(raw) as Partial<AgentLabCampaignStore>;
    const items = Array.isArray(parsed.items) ? parsed.items : [];
    const normalized: AgentLabCampaign[] = [];
    for (const item of items) {
      if (!item || typeof item !== "object") continue;
      const record = item as Record<string, unknown>;
      const id = typeof record.id === "string" ? record.id.trim() : "";
      const name = typeof record.name === "string" ? record.name.trim() : "";
      const product = typeof record.product === "string" ? record.product.trim() : "";
      const offer = typeof record.offer === "string" ? record.offer.trim() : "";
      const goal = typeof record.goal === "string" ? record.goal.trim() : "";
      const budget = parseOptionalNumber(record.budget) ?? 0;
      if (!id || !name || !product || !offer || !goal || budget <= 0) continue;
      normalized.push({
        id,
        name,
        product,
        offer,
        goal,
        budget,
        audience: typeof record.audience === "string" ? record.audience : undefined,
        locations: parseStringList(record.locations),
        channels: parseStringList(record.channels),
        status: parseCampaignStatus(record.status),
        simulationSummary: typeof record.simulationSummary === "string" ? record.simulationSummary : undefined,
        executionPrompt: typeof record.executionPrompt === "string" ? record.executionPrompt : undefined,
        guardrails: parseCampaignGuardrails(record.guardrails, budget),
        metrics: parseCampaignMetrics(record.metrics),
        channelRuns: normalizeCampaignChannelRuns(record.channelRuns),
        feedback: normalizeCampaignFeedback(record.feedback),
        createdAt: typeof record.createdAt === "number" ? record.createdAt : Date.now(),
        updatedAt: typeof record.updatedAt === "number" ? record.updatedAt : undefined,
        lastRunAt: typeof record.lastRunAt === "number" ? record.lastRunAt : undefined,
        lastRunSessionId: typeof record.lastRunSessionId === "string" ? record.lastRunSessionId : undefined,
      });
    }
    return {
      schemaVersion: typeof parsed.schemaVersion === "number" ? parsed.schemaVersion : 1,
      updatedAt: typeof parsed.updatedAt === "number" ? parsed.updatedAt : Date.now(),
      items: normalized,
    };
  } catch {
    throw new ApiError(422, "invalid_json", "Failed to parse Agent Lab campaigns");
  }
}

async function writeAgentLabCampaigns(workspaceRoot: string, store: AgentLabCampaignStore): Promise<void> {
  const path = resolveAgentLabCampaignsPath(workspaceRoot);
  await ensureDir(dirname(path));
  await writeFile(path, JSON.stringify({ ...store, updatedAt: Date.now() }, null, 2) + "\n", "utf8");
}

export function normalizeWorkspaceRelativePath(input: string, options: { allowSubdirs: boolean }): string {
  const raw = String(input ?? "").trim();
  if (!raw) {
    throw new ApiError(400, "invalid_path", "Path is required");
  }
  if (raw.includes("\u0000")) {
    throw new ApiError(400, "invalid_path", "Path contains null byte");
  }

  // A lot of user-facing surfaces (artifacts, tool logs) reference files as
  // `workspace/<path>` or `/workspace/<path>`. The server API expects
  // workspace-relative paths, so normalize those common prefixes here.
  let normalized = raw.replace(/\\/g, "/");
  normalized = normalized.replace(/^\/+/, "");
  normalized = normalized.replace(/^\.\//, "");
  normalized = normalized.replace(/^workspace\//, "");
  normalized = normalized.replace(/^\/+/, "");

  const parts = normalized.split("/").filter(Boolean);
  if (!parts.length) {
    throw new ApiError(400, "invalid_path", "Path is required");
  }
  if (!options.allowSubdirs && parts.length > 1) {
    throw new ApiError(400, "invalid_path", "Subdirectories are not allowed");
  }
  for (const part of parts) {
    if (part === "." || part === "..") {
      throw new ApiError(400, "invalid_path", "Path traversal is not allowed");
    }
  }
  return parts.join("/");
}

function resolveSafeChildPath(root: string, child: string): string {
  const rootResolved = resolve(root);
  const candidate = resolve(rootResolved, child);
  if (candidate === rootResolved) {
    throw new ApiError(400, "invalid_path", "Path must point to a file");
  }
  if (!candidate.startsWith(rootResolved + sep)) {
    throw new ApiError(400, "invalid_path", "Path traversal is not allowed");
  }
  return candidate;
}

function encodeArtifactId(path: string): string {
  return Buffer.from(path, "utf8").toString("base64url");
}

function decodeArtifactId(id: string): string {
  const raw = (id ?? "").trim();
  if (!raw) {
    throw new ApiError(400, "invalid_artifact", "Artifact id is required");
  }
  try {
    const decoded = Buffer.from(raw, "base64url").toString("utf8");
    return normalizeWorkspaceRelativePath(decoded, { allowSubdirs: true });
  } catch {
    throw new ApiError(400, "invalid_artifact", "Artifact id is invalid");
  }
}

function encodeInboxId(path: string): string {
  return encodeArtifactId(path);
}

function decodeInboxId(id: string): string {
  try {
    return decodeArtifactId(id);
  } catch {
    throw new ApiError(400, "invalid_inbox_item", "Inbox item id is invalid");
  }
}

async function listArtifacts(outboxRoot: string): Promise<Array<{ id: string; path: string; size: number; updatedAt: number }>> {
  const rootResolved = resolve(outboxRoot);
  if (!(await exists(rootResolved))) return [];

  const items: Array<{ id: string; path: string; size: number; updatedAt: number }> = [];
  const walk = async (dir: string) => {
    const entries = await readdir(dir, { withFileTypes: true });
    for (const entry of entries) {
      const abs = join(dir, entry.name);
      if (entry.isDirectory()) {
        await walk(abs);
        continue;
      }
      if (!entry.isFile()) continue;
      const rel = normalizeWorkspaceRelativePath(relative(rootResolved, abs), { allowSubdirs: true });
      const info = await stat(abs);
      items.push({
        id: encodeArtifactId(rel),
        path: rel,
        size: info.size,
        updatedAt: info.mtimeMs,
      });
    }
  };

  try {
    await walk(rootResolved);
  } catch {
    return [];
  }

  items.sort((a, b) => b.updatedAt - a.updatedAt);
  return items;
}

async function listInbox(inboxRoot: string): Promise<Array<{ id: string; path: string; size: number; updatedAt: number; name: string }>> {
  const items = await listArtifacts(inboxRoot);
  return items.map((item) => ({
    ...item,
    id: encodeInboxId(item.path),
    name: basename(item.path),
  }));
}

type FileSessionCatalogEntry = {
  path: string;
  kind: "file" | "dir";
  size: number;
  mtimeMs: number;
  revision: string;
};

function fileRevision(info: { mtimeMs: number; size: number }): string {
  return `${Math.floor(info.mtimeMs)}:${info.size}`;
}

function parseFileSessionTtlMs(input: unknown): number {
  const raw = typeof input === "number" && Number.isFinite(input) ? input : Number.NaN;
  if (Number.isNaN(raw)) return FILE_SESSION_DEFAULT_TTL_MS;
  const ttlMs = Math.floor(raw * 1000);
  if (ttlMs < FILE_SESSION_MIN_TTL_MS) return FILE_SESSION_MIN_TTL_MS;
  if (ttlMs > FILE_SESSION_MAX_TTL_MS) return FILE_SESSION_MAX_TTL_MS;
  return ttlMs;
}

function parseCatalogLimit(input: string | null): number {
  if (!input) return FILE_SESSION_CATALOG_DEFAULT_LIMIT;
  const parsed = Number(input);
  if (!Number.isFinite(parsed) || parsed <= 0) return FILE_SESSION_CATALOG_DEFAULT_LIMIT;
  return Math.min(Math.floor(parsed), FILE_SESSION_CATALOG_MAX_LIMIT);
}

function parseSessionCursor(input: string | null): number {
  if (!input) return 0;
  const parsed = Number(input);
  if (!Number.isFinite(parsed) || parsed < 0) return 0;
  return Math.floor(parsed);
}

function parseCatalogPathFilter(input: string | null): string | null {
  if (!input) return null;
  const trimmed = input.trim();
  if (!trimmed) return null;
  return normalizeWorkspaceRelativePath(trimmed, { allowSubdirs: true });
}

function matchesCatalogFilter(path: string, filter: string | null): boolean {
  if (!filter) return true;
  return path === filter || path.startsWith(`${filter}/`);
}

function normalizeResolvedRelativePath(input: string): string {
  const normalized = input.replace(/\\/g, "/");
  const parts = normalized.split("/").filter(Boolean);
  if (!parts.length) {
    throw new ApiError(400, "invalid_path", "Path is required");
  }
  for (const part of parts) {
    if (part === "." || part === "..") {
      throw new ApiError(400, "invalid_path", "Path traversal is not allowed");
    }
  }
  return parts.join("/");
}

async function listWorkspaceCatalogEntries(workspaceRoot: string): Promise<FileSessionCatalogEntry[]> {
  const rootResolved = resolve(workspaceRoot);
  const items: FileSessionCatalogEntry[] = [];

  const walk = async (dirPath: string) => {
    const entries = await readdir(dirPath, { withFileTypes: true });
    entries.sort((a, b) => a.name.localeCompare(b.name));

    for (const entry of entries) {
      const absPath = join(dirPath, entry.name);
      const relRaw = relative(rootResolved, absPath).replace(/\\/g, "/");
      const rel = normalizeResolvedRelativePath(relRaw);

      if (entry.isDirectory()) {
        const info = await stat(absPath);
        items.push({
          path: rel,
          kind: "dir",
          size: 0,
          mtimeMs: info.mtimeMs,
          revision: fileRevision({ mtimeMs: info.mtimeMs, size: 0 }),
        });
        await walk(absPath);
        continue;
      }

      if (!entry.isFile()) continue;
      const info = await stat(absPath);
      items.push({
        path: rel,
        kind: "file",
        size: info.size,
        mtimeMs: info.mtimeMs,
        revision: fileRevision(info),
      });
    }
  };

  if (await exists(rootResolved)) {
    await walk(rootResolved);
  }

  items.sort((a, b) => a.path.localeCompare(b.path));
  return items;
}

function parseBatchPathList(input: unknown): string[] {
  if (!Array.isArray(input)) {
    throw new ApiError(400, "invalid_payload", "paths must be an array");
  }
  if (!input.length) {
    throw new ApiError(400, "invalid_payload", "paths must not be empty");
  }
  if (input.length > FILE_SESSION_MAX_BATCH_ITEMS) {
    throw new ApiError(400, "invalid_payload", `paths must include <= ${FILE_SESSION_MAX_BATCH_ITEMS} items`);
  }
  return input.map((raw) => normalizeWorkspaceRelativePath(String(raw ?? ""), { allowSubdirs: true }));
}

function parseBatchWriteList(input: unknown): Array<{ path: string; contentBase64: string; ifMatchRevision?: string; force?: boolean }> {
  if (!Array.isArray(input)) {
    throw new ApiError(400, "invalid_payload", "writes must be an array");
  }
  if (!input.length) {
    throw new ApiError(400, "invalid_payload", "writes must not be empty");
  }
  if (input.length > FILE_SESSION_MAX_BATCH_ITEMS) {
    throw new ApiError(400, "invalid_payload", `writes must include <= ${FILE_SESSION_MAX_BATCH_ITEMS} items`);
  }

  return input.map((raw) => {
    if (!raw || typeof raw !== "object") {
      throw new ApiError(400, "invalid_payload", "write entries must be objects");
    }
    const record = raw as Record<string, unknown>;
    const contentBase64 = typeof record.contentBase64 === "string" ? record.contentBase64.trim() : "";
    if (!contentBase64) {
      throw new ApiError(400, "invalid_payload", "contentBase64 is required");
    }
    const ifMatchRevision =
      typeof record.ifMatchRevision === "string" && record.ifMatchRevision.trim().length
        ? record.ifMatchRevision.trim()
        : undefined;
    return {
      path: normalizeWorkspaceRelativePath(String(record.path ?? ""), { allowSubdirs: true }),
      contentBase64,
      ...(ifMatchRevision ? { ifMatchRevision } : {}),
      ...(record.force === true ? { force: true } : {}),
    };
  });
}

function emitReloadEvent(
  reloadEvents: ReloadEventStore,
  workspace: WorkspaceInfo,
  reason: ReloadReason,
  trigger?: ReloadTrigger,
) {
  void reloadEvents;
  void workspace;
  void reason;
  void trigger;
}

function buildConfigTrigger(path: string): ReloadTrigger {
  const name = path.split(/[\\/]/).filter(Boolean).pop();
  return {
    type: "config",
    name: name || "opencode.json",
    action: "updated",
    path,
  };
}

function serializeWorkspace(workspace: ServerConfig["workspaces"][number]) {
  const { opencodeUsername, opencodePassword, ...rest } = workspace;
  const opencodeDirectory = resolveOpencodeDirectory(workspace);
  const opencode =
    workspace.baseUrl || opencodeDirectory || opencodeUsername || opencodePassword
      ? {
          baseUrl: workspace.baseUrl,
          directory: opencodeDirectory ?? undefined,
          username: opencodeUsername,
          password: opencodePassword,
        }
      : undefined;
  return {
    ...rest,
    opencode,
  };
}

const AGENTLAB_HIGH_SPEND_APPROVAL_THRESHOLD = 10_000;
const AGENTLAB_IDEMPOTENCY_TTL_MS = 24 * 60 * 60 * 1000;
const AGENTLAB_IDEMPOTENCY_MAX_ENTRIES = 200;

function createRoutes(config: ServerConfig, approvals: ApprovalService, tokens: TokenService): Route[] {
  const routes: Route[] = [];
  const fileSessions = new FileSessionStore();
  const agentLabIdempotencyStore = new Map<string, { body: unknown; at: number }>();
  const agentLabCampaignRunLocks = new Map<string, Promise<unknown>>();

  function getAgentLabIdempotencyKey(ctx: RequestContext, campaignId: string, action: string): string | undefined {
    const raw = ctx.request.headers.get("Idempotency-Key")?.trim();
    if (!raw || raw.length > 128) return undefined;
    return `${ctx.params.id ?? ""}:${campaignId}:${action}:${raw}`;
  }

  function pruneAgentLabIdempotencyStore(): void {
    if (agentLabIdempotencyStore.size <= AGENTLAB_IDEMPOTENCY_MAX_ENTRIES) return;
    const now = Date.now();
    for (const [k, v] of agentLabIdempotencyStore.entries()) {
      if (now - v.at > AGENTLAB_IDEMPOTENCY_TTL_MS) {
        agentLabIdempotencyStore.delete(k);
        break;
      }
    }
  }

  async function withCampaignRunLock<T>(workspaceId: string, campaignId: string, fn: () => Promise<T>): Promise<T> {
    const key = `${workspaceId}:${campaignId}`;
    const prior = agentLabCampaignRunLocks.get(key);
    const promise = (prior ?? Promise.resolve())
      .then(() => fn())
      .finally(() => {
        if (agentLabCampaignRunLocks.get(key) === promise) agentLabCampaignRunLocks.delete(key);
      });
    agentLabCampaignRunLocks.set(key, promise);
    return promise;
  }

  const serializeFileSession = (session: {
    id: string;
    workspaceId: string;
    createdAt: number;
    expiresAt: number;
    canWrite: boolean;
  }) => ({
    id: session.id,
    workspaceId: session.workspaceId,
    createdAt: session.createdAt,
    expiresAt: session.expiresAt,
    ttlMs: Math.max(0, session.expiresAt - Date.now()),
    canWrite: session.canWrite,
  });

  const resolveFileSession = (ctx: RequestContext, sessionId: string) => {
    const session = fileSessions.get(sessionId);
    if (!session) {
      throw new ApiError(404, "file_session_not_found", "File session not found");
    }

    if (!ctx.actor?.tokenHash || session.actorTokenHash !== ctx.actor.tokenHash) {
      throw new ApiError(403, "forbidden", "File session does not belong to this token");
    }

    const workspace = config.workspaces.find((item) => item.id === session.workspaceId);
    if (!workspace) {
      throw new ApiError(404, "workspace_not_found", "Workspace not found for this file session");
    }

    return { session, workspace };
  };

  const recordWorkspaceFileEvent = (workspaceId: string, input: { type: "write" | "delete" | "rename" | "mkdir"; path: string; toPath?: string; revision?: string }) => {
    return fileSessions.recordWorkspaceEvent({ workspaceId, ...input });
  };

  addRoute(routes, "GET", "/health", "none", async () => {
    return jsonResponse({ ok: true, version: SERVER_VERSION, uptimeMs: Date.now() - config.startedAt });
  });

  addRoute(routes, "GET", "/w/:id/health", "none", async () => {
    return jsonResponse({ ok: true, version: SERVER_VERSION, uptimeMs: Date.now() - config.startedAt });
  });

  addRoute(routes, "GET", "/ui", "none", async () => {
    if (!resolveToyUiEnabled()) {
      throw new ApiError(404, "ui_disabled", "Toy UI is disabled");
    }
    return htmlResponse(TOY_UI_HTML);
  });

  addRoute(routes, "GET", "/w/:id/ui", "none", async () => {
    if (!resolveToyUiEnabled()) {
      throw new ApiError(404, "ui_disabled", "Toy UI is disabled");
    }
    return htmlResponse(TOY_UI_HTML);
  });

  addRoute(routes, "GET", "/ui/assets/toy.css", "none", async () => {
    if (!resolveToyUiEnabled()) {
      throw new ApiError(404, "ui_disabled", "Toy UI is disabled");
    }
    return cssResponse(TOY_UI_CSS);
  });

  addRoute(routes, "GET", "/ui/assets/toy.js", "none", async () => {
    if (!resolveToyUiEnabled()) {
      throw new ApiError(404, "ui_disabled", "Toy UI is disabled");
    }
    return jsResponse(TOY_UI_JS);
  });

  addRoute(routes, "GET", "/ui/assets/openwork-mark.svg", "none", async () => {
    if (!resolveToyUiEnabled()) {
      throw new ApiError(404, "ui_disabled", "Toy UI is disabled");
    }
    return svgResponse(TOY_UI_FAVICON_SVG);
  });

  addRoute(routes, "GET", "/w/:id/status", "client", async (ctx) => {
    const workspace = await resolveWorkspace(config, ctx.params.id);
    return jsonResponse({
      ok: true,
      version: SERVER_VERSION,
      uptimeMs: Date.now() - config.startedAt,
      readOnly: config.readOnly,
      approval: config.approval,
      corsOrigins: config.corsOrigins,
      workspaceCount: 1,
      activeWorkspaceId: workspace.id,
      workspace: serializeWorkspace(workspace),
      authorizedRoots: config.authorizedRoots,
      server: {
        host: config.host,
        port: config.port,
        configPath: config.configPath ?? null,
      },
      tokenSource: {
        client: config.tokenSource,
        host: config.hostTokenSource,
      },
    });
  });

  addRoute(routes, "GET", "/w/:id/capabilities", "client", async () => {
    return jsonResponse(buildCapabilities(config));
  });

  addRoute(routes, "GET", "/w/:id/workspaces", "client", async (ctx) => {
    const workspace = await resolveWorkspace(config, ctx.params.id);
    return jsonResponse({ items: [serializeWorkspace(workspace)], activeId: workspace.id });
  });

  addRoute(routes, "GET", "/status", "client", async () => {
    const active = config.workspaces[0];
    return jsonResponse({
      ok: true,
      version: SERVER_VERSION,
      uptimeMs: Date.now() - config.startedAt,
      readOnly: config.readOnly,
      approval: config.approval,
      corsOrigins: config.corsOrigins,
      workspaceCount: config.workspaces.length,
      activeWorkspaceId: active?.id ?? null,
      workspace: active ? serializeWorkspace(active) : null,
      authorizedRoots: config.authorizedRoots,
      server: {
        host: config.host,
        port: config.port,
        configPath: config.configPath ?? null,
      },
      tokenSource: {
        client: config.tokenSource,
        host: config.hostTokenSource,
      },
    });
  });

  addRoute(routes, "GET", "/runtime/versions", "client", async () => {
    const snapshot = await fetchRuntimeControl("/runtime/versions");
    return jsonResponse(snapshot);
  });

  addRoute(routes, "POST", "/runtime/upgrade", "host", async (ctx) => {
    const body = await readJsonBody(ctx.request);
    const result = await fetchRuntimeControl("/runtime/upgrade", { method: "POST", body });
    return jsonResponse(result, 202);
  });

  addRoute(routes, "GET", "/w/:id/runtime/versions", "client", async () => {
    const snapshot = await fetchRuntimeControl("/runtime/versions");
    return jsonResponse(snapshot);
  });

  addRoute(routes, "POST", "/w/:id/runtime/upgrade", "host", async (ctx) => {
    const body = await readJsonBody(ctx.request);
    const result = await fetchRuntimeControl("/runtime/upgrade", { method: "POST", body });
    return jsonResponse(result, 202);
  });

  addRoute(routes, "GET", "/whoami", "client", async (ctx) => {
    return jsonResponse({ ok: true, actor: ctx.actor ?? null });
  });

  addRoute(routes, "GET", "/capabilities", "client", async () => {
    return jsonResponse(buildCapabilities(config));
  });

  addRoute(routes, "GET", "/workspaces", "client", async () => {
    const active = config.workspaces[0] ?? null;
    const items = config.workspaces.map(serializeWorkspace);
    return jsonResponse({ items, activeId: active?.id ?? null });
  });

  addRoute(routes, "GET", "/tokens", "host", async () => {
    const items = await tokens.list();
    return jsonResponse({ items });
  });

  addRoute(routes, "POST", "/tokens", "host", async (ctx) => {
    ensureWritable(config);
    const body = await readJsonBody(ctx.request);
    const scopeRaw = typeof body.scope === "string" ? body.scope.trim() : "";
    const scope = scopeRaw === "owner" || scopeRaw === "collaborator" || scopeRaw === "viewer" ? scopeRaw : null;
    if (!scope) {
      throw new ApiError(400, "invalid_scope", "Token scope must be owner, collaborator, or viewer");
    }
    const label = typeof body.label === "string" ? body.label.trim() : undefined;
    const issued = await tokens.create(scope, { label });
    return jsonResponse(issued, 201);
  });

  addRoute(routes, "DELETE", "/tokens/:id", "host", async (ctx) => {
    ensureWritable(config);
    const ok = await tokens.revoke(ctx.params.id);
    if (!ok) {
      throw new ApiError(404, "token_not_found", "Token not found");
    }
    return jsonResponse({ ok: true });
  });

  addRoute(routes, "POST", "/workspaces/:id/activate", "host", async (ctx) => {
    const workspace = await resolveWorkspace(config, ctx.params.id);
    config.workspaces = [
      workspace,
      ...config.workspaces.filter((entry) => entry.id !== workspace.id),
    ];
    await recordAudit(workspace.path, {
      id: shortId(),
      workspaceId: workspace.id,
      actor: ctx.actor ?? { type: "host" },
      action: "workspace.activate",
      target: "workspace",
      summary: "Switched active workspace",
      timestamp: Date.now(),
    });
    return jsonResponse({ activeId: workspace.id, workspace: serializeWorkspace(workspace) });
  });

  addRoute(routes, "DELETE", "/workspaces/:id", "host", async (ctx) => {
    ensureWritable(config);

    const workspace = await resolveWorkspace(config, ctx.params.id);

    // Attempt to persist to server.json (when present) before mutating in-memory state.
    const configPath = config.configPath?.trim() ?? "";
    const persisted = configPath
      ? await persistWorkspaceDeletion(configPath, workspace.id, workspace.path)
      : false;

    const before = config.workspaces.length;
    config.workspaces = config.workspaces.filter((entry) => entry.id !== workspace.id);
    const deleted = before !== config.workspaces.length;

    if (deleted) {
      // Only remove exact matches; authorizedRoots can contain broader entries.
      config.authorizedRoots = config.authorizedRoots.filter((root) => resolve(root) !== resolve(workspace.path));
    }

    await recordAudit(workspace.path, {
      id: shortId(),
      workspaceId: workspace.id,
      actor: ctx.actor ?? { type: "host" },
      action: "workspace.delete",
      target: "workspace",
      summary: "Deleted workspace from OpenWork server",
      timestamp: Date.now(),
    });

    const active = config.workspaces[0] ?? null;
    return jsonResponse({
      ok: true,
      deleted,
      persisted,
      activeId: active?.id ?? null,
      items: config.workspaces.map(serializeWorkspace),
    });
  });

  addRoute(routes, "GET", "/workspace/:id/config", "client", async (ctx) => {
    const workspace = await resolveWorkspace(config, ctx.params.id);
    const opencode = await readOpencodeConfig(workspace.path);
    const openwork = await readOpenworkConfig(workspace.path);
    const lastAudit = await readLastAudit(workspace.path, workspace.id);
    return jsonResponse({ opencode, openwork, updatedAt: lastAudit?.timestamp ?? null });
  });

  addRoute(routes, "GET", "/workspace/:id/audit", "client", async (ctx) => {
    const workspace = await resolveWorkspace(config, ctx.params.id);
    const limitParam = ctx.url.searchParams.get("limit");
    const parsed = limitParam ? Number(limitParam) : NaN;
    const limit = Number.isFinite(parsed) && parsed > 0 ? Math.min(parsed, 200) : 50;
    const items = await readAuditEntries(workspace.path, workspace.id, limit);
    return jsonResponse({ items });
  });

  addRoute(routes, "DELETE", "/workspace/:id/sessions/:sessionId", "client", async (ctx) => {
    ensureWritable(config);
    requireClientScope(ctx, "collaborator");

    const workspace = await resolveWorkspace(config, ctx.params.id);
    const sessionId = (ctx.params.sessionId ?? "").trim();
    if (!sessionId) {
      throw new ApiError(400, "invalid_payload", "sessionId is required");
    }

    // OpenCode session deletion via the upstream API.
    await fetchOpencodeJson(workspace, `/session/${encodeURIComponent(sessionId)}`, {
      method: "DELETE",
    });

    return jsonResponse({ ok: true });
  });

  addRoute(routes, "PATCH", "/workspace/:id/config", "client", async (ctx) => {
    ensureWritable(config);
    requireClientScope(ctx, "collaborator");
    const workspace = await resolveWorkspace(config, ctx.params.id);
    const body = await readJsonBody(ctx.request);
    const opencode = body.opencode as Record<string, unknown> | undefined;
    const openwork = body.openwork as Record<string, unknown> | undefined;

    if (!opencode && !openwork) {
      throw new ApiError(400, "invalid_payload", "opencode or openwork updates required");
    }

    await requireApproval(ctx, {
      workspaceId: workspace.id,
      action: "config.patch",
      summary: "Patch workspace config",
      paths: [opencode ? opencodeConfigPath(workspace.path) : null, openwork ? openworkConfigPath(workspace.path) : null].filter(Boolean) as string[],
    });

    if (opencode) {
      await updateJsoncTopLevel(opencodeConfigPath(workspace.path), opencode);
    }
    if (openwork) {
      await writeOpenworkConfig(workspace.path, openwork, true);
    }

    await recordAudit(workspace.path, {
      id: shortId(),
      workspaceId: workspace.id,
      actor: ctx.actor ?? { type: "remote" },
      action: "config.patch",
      target: "opencode.json",
      summary: "Patched workspace config",
      timestamp: Date.now(),
    });

    if (opencode) {
      emitReloadEvent(ctx.reloadEvents, workspace, "config", buildConfigTrigger(opencodeConfigPath(workspace.path)));
    }

    return jsonResponse({ updatedAt: Date.now() });
  });

  addRoute(routes, "POST", "/workspace/:id/opencode-router/telegram-token", "client", async (ctx) => {
    ensureWritable(config);
    requireClientScope(ctx, "collaborator");
    const workspace = await resolveWorkspace(config, ctx.params.id);
    const body = await readJsonBody(ctx.request);
    const token = typeof body.token === "string" ? body.token.trim() : "";
    const healthPort = normalizeHealthPort(body.healthPort);
    const requestHost = ctx.url.hostname;
    logOpenCodeRouterDebug("telegram-token:request", {
      workspaceId: workspace.id,
      actor: ctx.actor?.type ?? "unknown",
      hasToken: Boolean(token),
      healthPort: healthPort ?? null,
      requestHost,
    });
    if (!token) {
      throw new ApiError(400, "token_required", "Telegram token is required");
    }

    await requireApproval(ctx, {
      workspaceId: workspace.id,
      action: "opencodeRouter.telegram.set-token",
      summary: "Set Telegram bot token",
      paths: [resolveOpenCodeRouterConfigPath()],
    });

    const identityId = normalizeOpenCodeRouterIdentityId(workspace.id);
    await persistOpenCodeRouterTelegramIdentity({ id: identityId, token, enabled: true, directory: workspace.path });

    const port = healthPort ?? resolveOpenCodeRouterHealthPort();
    const apply = await tryPostOpenCodeRouterHealth(
      "/identities/telegram",
      { id: identityId, token, enabled: true, directory: workspace.path },
      { port, requestHost, timeoutMs: 3_000 },
    );

    const result: Record<string, unknown> = {
      ok: true,
      persisted: true,
      applied: apply.applied,
      telegram: { configured: true, enabled: true },
    };

    const bot = await fetchTelegramBotInfo(token);
    if (bot) {
      (result.telegram as Record<string, unknown>).bot = bot;
    }

    // Reflect opencodeRouter apply status when available.
    if (apply.body && typeof apply.body === "object") {
      const record = apply.body as Record<string, unknown>;
      if (record.telegram && typeof record.telegram === "object") {
        const telegram = record.telegram as Record<string, unknown>;
        if (typeof telegram.applied === "boolean") {
          (result.telegram as Record<string, unknown>).applied = telegram.applied;
          result.applied = telegram.applied;
        }
        if (typeof telegram.starting === "boolean") {
          (result.telegram as Record<string, unknown>).starting = telegram.starting;
        }
        if (typeof telegram.error === "string" && telegram.error.trim()) {
          (result.telegram as Record<string, unknown>).error = telegram.error;
          result.applyError = telegram.error;
        }
      }
    }

    if (!apply.applied) {
      result.applyError = (typeof result.applyError === "string" && result.applyError.trim())
        ? result.applyError
        : apply.error ?? "OpenCodeRouter did not apply the update";
      if (typeof apply.status === "number") result.applyStatus = apply.status;
    }
    logOpenCodeRouterDebug("telegram-token:updated", {
      workspaceId: workspace.id,
      applied: typeof result.applied === "boolean" ? result.applied : null,
      applyError: typeof result.applyError === "string" ? result.applyError : null,
    });

    await recordAudit(workspace.path, {
      id: shortId(),
      workspaceId: workspace.id,
      actor: ctx.actor ?? { type: "remote" },
      action: "opencodeRouter.telegram.set-token",
      target: "opencodeRouter.telegram",
      summary: "Updated Telegram bot token",
      timestamp: Date.now(),
    });

    return jsonResponse(result);
  });

  addRoute(routes, "GET", "/workspace/:id/opencode-router/telegram", "client", async (ctx) => {
    requireClientScope(ctx, "collaborator");
    await resolveWorkspace(config, ctx.params.id);
    const info = await readOpenCodeRouterTelegramInfo();
    return jsonResponse({ ok: true, ...info });
  });

  addRoute(routes, "POST", "/workspace/:id/opencode-router/telegram-enabled", "client", async (ctx) => {
    ensureWritable(config);
    requireClientScope(ctx, "collaborator");
    const workspace = await resolveWorkspace(config, ctx.params.id);
    const body = await readJsonBody(ctx.request);
    const enabled = body.enabled === true || body.enabled === "true";
    const clearToken = body.clearToken === true || body.clearToken === "true";
    const healthPort = normalizeHealthPort(body.healthPort);
    const requestHost = ctx.url.hostname;

    await requireApproval(ctx, {
      workspaceId: workspace.id,
      action: "opencodeRouter.telegram.set-enabled",
      summary: enabled ? "Enable Telegram" : "Disable Telegram",
      paths: [resolveOpenCodeRouterConfigPath()],
    });

    await persistOpenCodeRouterTelegramEnabled(enabled, { clearToken: !enabled && clearToken });

    // OpenCodeRouter no longer exposes a channel-wide enable/disable endpoint.
    // Persisting the flag gates all identities on next start.
    const response: Record<string, unknown> = {
      ok: true,
      persisted: true,
      enabled,
      applied: false,
      applyError: "Restart opencodeRouter to apply",
    };

    await recordAudit(workspace.path, {
      id: shortId(),
      workspaceId: workspace.id,
      actor: ctx.actor ?? { type: "remote" },
      action: "opencodeRouter.telegram.set-enabled",
      target: "opencodeRouter.telegram",
      summary: enabled ? "Enabled Telegram" : "Disabled Telegram",
      timestamp: Date.now(),
    });

    return jsonResponse(response);
  });

  addRoute(routes, "POST", "/workspace/:id/opencode-router/slack-tokens", "client", async (ctx) => {
    ensureWritable(config);
    requireClientScope(ctx, "collaborator");
    const workspace = await resolveWorkspace(config, ctx.params.id);
    const body = await readJsonBody(ctx.request);
    const botToken = typeof body.botToken === "string" ? body.botToken.trim() : "";
    const appToken = typeof body.appToken === "string" ? body.appToken.trim() : "";
    const healthPort = normalizeHealthPort(body.healthPort);
    const requestHost = ctx.url.hostname;
    logOpenCodeRouterDebug("slack-tokens:request", {
      workspaceId: workspace.id,
      actor: ctx.actor?.type ?? "unknown",
      hasBotToken: Boolean(botToken),
      hasAppToken: Boolean(appToken),
      healthPort: healthPort ?? null,
      requestHost,
    });
    if (!botToken || !appToken) {
      throw new ApiError(400, "token_required", "Slack botToken and appToken are required");
    }

    await requireApproval(ctx, {
      workspaceId: workspace.id,
      action: "opencodeRouter.slack.set-tokens",
      summary: "Set Slack bot tokens",
      paths: [resolveOpenCodeRouterConfigPath()],
    });

    const identityId = normalizeOpenCodeRouterIdentityId(workspace.id);
    await persistOpenCodeRouterSlackIdentity({ id: identityId, botToken, appToken, enabled: true, directory: workspace.path });

    const port = healthPort ?? resolveOpenCodeRouterHealthPort();
    const apply = await tryPostOpenCodeRouterHealth(
      "/identities/slack",
      { id: identityId, botToken, appToken, enabled: true, directory: workspace.path },
      { port, requestHost, timeoutMs: 3_000 },
    );

    const result: Record<string, unknown> = {
      ok: true,
      persisted: true,
      applied: apply.applied,
      slack: { configured: true, enabled: true },
    };

    if (apply.body && typeof apply.body === "object") {
      const record = apply.body as Record<string, unknown>;
      if (record.slack && typeof record.slack === "object") {
        const slack = record.slack as Record<string, unknown>;
        if (typeof slack.applied === "boolean") {
          (result.slack as Record<string, unknown>).applied = slack.applied;
          result.applied = slack.applied;
        }
        if (typeof slack.starting === "boolean") {
          (result.slack as Record<string, unknown>).starting = slack.starting;
        }
        if (typeof slack.error === "string" && slack.error.trim()) {
          (result.slack as Record<string, unknown>).error = slack.error;
          result.applyError = slack.error;
        }
      }
    }

    if (!apply.applied) {
      result.applyError = (typeof result.applyError === "string" && result.applyError.trim())
        ? result.applyError
        : apply.error ?? "OpenCodeRouter did not apply the update";
      if (typeof apply.status === "number") result.applyStatus = apply.status;
    }
    logOpenCodeRouterDebug("slack-tokens:updated", {
      workspaceId: workspace.id,
      applied: typeof result.applied === "boolean" ? result.applied : null,
      applyError: typeof result.applyError === "string" ? result.applyError : null,
    });

    await recordAudit(workspace.path, {
      id: shortId(),
      workspaceId: workspace.id,
      actor: ctx.actor ?? { type: "remote" },
      action: "opencodeRouter.slack.set-tokens",
      target: "opencodeRouter.slack",
      summary: "Updated Slack bot tokens",
      timestamp: Date.now(),
    });

    return jsonResponse(result);
  });

  addRoute(routes, "GET", "/workspace/:id/opencode-router/identities/telegram", "client", async (ctx) => {
    requireClientScope(ctx, "collaborator");
    const workspace = await resolveWorkspace(config, ctx.params.id);
    const workspaceIdentityId = normalizeOpenCodeRouterIdentityId(workspace.id);

    const healthPortParam = parseInteger(ctx.url.searchParams.get("healthPort") ?? undefined);
    const port = healthPortParam ?? resolveOpenCodeRouterHealthPort();
    const requestHost = ctx.url.hostname;

    const apply = await tryFetchOpenCodeRouterHealth("GET", "/identities/telegram", {
      port,
      requestHost,
      timeoutMs: 2_000,
    });

    if (apply.applied && apply.body && typeof apply.body === "object") {
      const payload = apply.body as Record<string, unknown>;
      const rawItems = (payload as any).items;
      if (Array.isArray(rawItems)) {
        const items = rawItems
          .filter(
            (entry): entry is Record<string, unknown> => Boolean(entry && typeof entry === "object" && !Array.isArray(entry)),
          )
          .map((entry) => {
            const id = normalizeOpenCodeRouterIdentityId(entry.id);
            const enabled = entry.enabled === undefined ? true : entry.enabled === true || entry.enabled === "true";
            const running = entry.running === true || entry.running === "true";
            const access = normalizeTelegramAccessMode(
              entry.access,
              entry.pairingRequired === true || entry.pairingRequired === "true" ? "private" : "public",
            );
            return { id, enabled, running, access, pairingRequired: access === "private" };
          })
          .filter((item) => item.id === workspaceIdentityId);
        return jsonResponse({ ...payload, items });
      }
      return jsonResponse(payload);
    }

    const current = await readOpenCodeRouterConfigFile(resolveOpenCodeRouterConfigPath());
    const channels = ensurePlainObject(current.channels);
    const telegram = ensurePlainObject(channels.telegram);
    const botsRaw = (telegram as any).bots;
    const bots = Array.isArray(botsRaw) ? (botsRaw as unknown[]) : [];
    const items = bots
      .filter((entry): entry is Record<string, unknown> => Boolean(entry && typeof entry === "object" && !Array.isArray(entry)))
      .map((entry) => {
        const id = normalizeOpenCodeRouterIdentityId(entry.id);
        const enabled = entry.enabled === undefined ? true : entry.enabled === true || entry.enabled === "true";
        const { access } = resolveTelegramAccessFromRecord(entry);
        return { id, enabled, running: false, access, pairingRequired: access === "private" };
      })
      .filter((item) => item.id === workspaceIdentityId);
    return jsonResponse({ ok: true, items });
  });

  addRoute(routes, "POST", "/workspace/:id/opencode-router/identities/telegram", "client", async (ctx) => {
    ensureWritable(config);
    requireClientScope(ctx, "collaborator");
    const workspace = await resolveWorkspace(config, ctx.params.id);
    const body = await readJsonBody(ctx.request);
    const token = typeof body.token === "string" ? body.token.trim() : "";
    const enabled = body.enabled === undefined ? true : body.enabled === true || body.enabled === "true";
    const access = normalizeTelegramAccessMode(body.access, "public");
    const pairingCodeInput = typeof body.pairingCode === "string" ? body.pairingCode : "";
    const normalizedPairingCodeInput = normalizeTelegramPairingCode(pairingCodeInput);
    if (
      access === "private" &&
      pairingCodeInput.trim() &&
      (normalizedPairingCodeInput.length < 6 || normalizedPairingCodeInput.length > 24)
    ) {
      throw new ApiError(
        400,
        "invalid_pairing_code",
        "Pairing code must be 6-24 letters or numbers",
      );
    }
    const pairingCode =
      access === "private"
        ? (normalizedPairingCodeInput || normalizeTelegramPairingCode(generateTelegramPairingCode()))
        : "";
    const pairingCodeHash = access === "private" ? hashTelegramPairingCode(pairingCode) : "";
    const workspaceIdentityId = normalizeOpenCodeRouterIdentityId(workspace.id);
    const requestedId = typeof body.id === "string" ? normalizeOpenCodeRouterIdentityId(body.id) : "";
    if (requestedId && requestedId !== workspaceIdentityId) {
      throw new ApiError(
        400,
        "identity_mismatch",
        `Identity id is scoped to this workspace (${workspace.id}).`,
        { expected: workspaceIdentityId, received: requestedId },
      );
    }
    const identityId = workspaceIdentityId;
    if (identityId === "env") {
      throw new ApiError(400, "invalid_identity", "Identity id 'env' is reserved");
    }
    const healthPort = normalizeHealthPort(body.healthPort);
    const requestHost = ctx.url.hostname;
    if (!token) {
      throw new ApiError(400, "token_required", "Telegram token is required");
    }

    await requireApproval(ctx, {
      workspaceId: workspace.id,
      action: "opencodeRouter.telegram.identity.upsert",
      summary: `Upsert Telegram identity (${identityId})`,
      paths: [resolveOpenCodeRouterConfigPath()],
    });

    await persistOpenCodeRouterTelegramIdentity({
      id: identityId,
      token,
      enabled,
      directory: workspace.path,
      access,
      ...(access === "private" ? { pairingCodeHash } : {}),
    });

    const port = healthPort ?? resolveOpenCodeRouterHealthPort();
    const apply = await tryPostOpenCodeRouterHealth(
      "/identities/telegram",
      {
        id: identityId,
        token,
        enabled,
        directory: workspace.path,
        access,
        ...(access === "private" ? { pairingCodeHash } : {}),
      },
      { port, requestHost, timeoutMs: 3_000 },
    );

    const response: Record<string, unknown> = {
      ok: true,
      persisted: true,
      applied: apply.applied,
      telegram: {
        id: identityId,
        enabled,
        access,
        pairingRequired: access === "private",
        ...(access === "private" ? { pairingCode } : {}),
      },
    };

    const bot = await fetchTelegramBotInfo(token);
    if (bot) {
      (response.telegram as Record<string, unknown>).bot = bot;
    }

    if (apply.body && typeof apply.body === "object") {
      const record = apply.body as Record<string, unknown>;
      if (record.telegram && typeof record.telegram === "object") {
        response.telegram = {
          ...(response.telegram as Record<string, unknown>),
          ...(record.telegram as Record<string, unknown>),
          access,
          pairingRequired: access === "private",
          ...(access === "private" ? { pairingCode } : {}),
        };
      }
    }

    if (!apply.applied) {
      response.applyError = apply.error ?? "OpenCodeRouter did not apply the update";
      if (typeof apply.status === "number") response.applyStatus = apply.status;
    }

    await recordAudit(workspace.path, {
      id: shortId(),
      workspaceId: workspace.id,
      actor: ctx.actor ?? { type: "remote" },
      action: "opencodeRouter.telegram.identity.upsert",
      target: "opencodeRouter.telegram",
      summary: `Upserted Telegram identity (${identityId})`,
      timestamp: Date.now(),
    });

    return jsonResponse(response);
  });

  addRoute(routes, "DELETE", "/workspace/:id/opencode-router/identities/telegram/:identityId", "client", async (ctx) => {
    ensureWritable(config);
    requireClientScope(ctx, "collaborator");
    const workspace = await resolveWorkspace(config, ctx.params.id);
    const workspaceIdentityId = normalizeOpenCodeRouterIdentityId(workspace.id);
    const requestedId = normalizeOpenCodeRouterIdentityId(ctx.params.identityId);
    if (requestedId && requestedId !== workspaceIdentityId) {
      throw new ApiError(
        400,
        "identity_mismatch",
        `Identity id is scoped to this workspace (${workspace.id}).`,
        { expected: workspaceIdentityId, received: requestedId },
      );
    }
    const identityId = workspaceIdentityId;
    if (identityId === "env") {
      throw new ApiError(400, "invalid_identity", "Identity id 'env' is reserved");
    }

    await requireApproval(ctx, {
      workspaceId: workspace.id,
      action: "opencodeRouter.telegram.identity.delete",
      summary: `Delete Telegram identity (${identityId})`,
      paths: [resolveOpenCodeRouterConfigPath()],
    });

    const deleted = await deleteOpenCodeRouterTelegramIdentity(identityId);
    const healthPortParam = parseInteger(ctx.url.searchParams.get("healthPort") ?? undefined);
    const port = healthPortParam ?? resolveOpenCodeRouterHealthPort();
    const requestHost = ctx.url.hostname;
    const apply = await tryFetchOpenCodeRouterHealth(
      "DELETE",
      `/identities/telegram/${encodeURIComponent(identityId)}`,
      {
        port,
        requestHost,
        timeoutMs: 3_000,
      },
    );

    const response: Record<string, unknown> = {
      ok: true,
      persisted: true,
      deleted,
      applied: apply.applied,
      telegram: { id: identityId, deleted },
    };

    if (apply.body && typeof apply.body === "object") {
      const record = apply.body as Record<string, unknown>;
      if (record.telegram && typeof record.telegram === "object") {
        response.telegram = record.telegram;
      }
    }

    if (!apply.applied) {
      response.applyError = apply.error ?? "OpenCodeRouter did not apply the update";
      if (typeof apply.status === "number") response.applyStatus = apply.status;
    }

    await recordAudit(workspace.path, {
      id: shortId(),
      workspaceId: workspace.id,
      actor: ctx.actor ?? { type: "remote" },
      action: "opencodeRouter.telegram.identity.delete",
      target: "opencodeRouter.telegram",
      summary: `Deleted Telegram identity (${identityId})`,
      timestamp: Date.now(),
    });

    return jsonResponse(response);
  });

  addRoute(routes, "GET", "/workspace/:id/opencode-router/identities/slack", "client", async (ctx) => {
    requireClientScope(ctx, "collaborator");
    const workspace = await resolveWorkspace(config, ctx.params.id);
    const workspaceIdentityId = normalizeOpenCodeRouterIdentityId(workspace.id);

    const healthPortParam = parseInteger(ctx.url.searchParams.get("healthPort") ?? undefined);
    const port = healthPortParam ?? resolveOpenCodeRouterHealthPort();
    const requestHost = ctx.url.hostname;

    const apply = await tryFetchOpenCodeRouterHealth("GET", "/identities/slack", {
      port,
      requestHost,
      timeoutMs: 2_000,
    });

    if (apply.applied && apply.body && typeof apply.body === "object") {
      const payload = apply.body as Record<string, unknown>;
      const rawItems = (payload as any).items;
      if (Array.isArray(rawItems)) {
        const items = rawItems
          .filter(
            (entry): entry is Record<string, unknown> => Boolean(entry && typeof entry === "object" && !Array.isArray(entry)),
          )
          .map((entry) => {
            const id = normalizeOpenCodeRouterIdentityId(entry.id);
            const enabled = entry.enabled === undefined ? true : entry.enabled === true || entry.enabled === "true";
            const running = entry.running === true || entry.running === "true";
            return { id, enabled, running };
          })
          .filter((item) => item.id === workspaceIdentityId);
        return jsonResponse({ ...payload, items });
      }
      return jsonResponse(payload);
    }

    const current = await readOpenCodeRouterConfigFile(resolveOpenCodeRouterConfigPath());
    const channels = ensurePlainObject(current.channels);
    const slack = ensurePlainObject(channels.slack);
    const appsRaw = (slack as any).apps;
    const apps = Array.isArray(appsRaw) ? (appsRaw as unknown[]) : [];
    const items = apps
      .filter((entry): entry is Record<string, unknown> => Boolean(entry && typeof entry === "object" && !Array.isArray(entry)))
      .map((entry) => {
        const id = normalizeOpenCodeRouterIdentityId(entry.id);
        const enabled = entry.enabled === undefined ? true : entry.enabled === true || entry.enabled === "true";
        return { id, enabled, running: false };
      })
      .filter((item) => item.id === workspaceIdentityId);
    return jsonResponse({ ok: true, items });
  });

  addRoute(routes, "POST", "/workspace/:id/opencode-router/identities/slack", "client", async (ctx) => {
    ensureWritable(config);
    requireClientScope(ctx, "collaborator");
    const workspace = await resolveWorkspace(config, ctx.params.id);
    const body = await readJsonBody(ctx.request);
    const botToken = typeof body.botToken === "string" ? body.botToken.trim() : "";
    const appToken = typeof body.appToken === "string" ? body.appToken.trim() : "";
    const enabled = body.enabled === undefined ? true : body.enabled === true || body.enabled === "true";
    const workspaceIdentityId = normalizeOpenCodeRouterIdentityId(workspace.id);
    const requestedId = typeof body.id === "string" ? normalizeOpenCodeRouterIdentityId(body.id) : "";
    if (requestedId && requestedId !== workspaceIdentityId) {
      throw new ApiError(
        400,
        "identity_mismatch",
        `Identity id is scoped to this workspace (${workspace.id}).`,
        { expected: workspaceIdentityId, received: requestedId },
      );
    }
    const identityId = workspaceIdentityId;
    if (identityId === "env") {
      throw new ApiError(400, "invalid_identity", "Identity id 'env' is reserved");
    }
    const healthPort = normalizeHealthPort(body.healthPort);
    const requestHost = ctx.url.hostname;
    if (!botToken || !appToken) {
      throw new ApiError(400, "token_required", "Slack botToken and appToken are required");
    }

    await requireApproval(ctx, {
      workspaceId: workspace.id,
      action: "opencodeRouter.slack.identity.upsert",
      summary: `Upsert Slack identity (${identityId})`,
      paths: [resolveOpenCodeRouterConfigPath()],
    });

    await persistOpenCodeRouterSlackIdentity({ id: identityId, botToken, appToken, enabled, directory: workspace.path });

    const port = healthPort ?? resolveOpenCodeRouterHealthPort();
    const apply = await tryPostOpenCodeRouterHealth(
      "/identities/slack",
      { id: identityId, botToken, appToken, enabled, directory: workspace.path },
      { port, requestHost, timeoutMs: 3_000 },
    );

    const response: Record<string, unknown> = {
      ok: true,
      persisted: true,
      applied: apply.applied,
      slack: { id: identityId, enabled },
    };

    if (apply.body && typeof apply.body === "object") {
      const record = apply.body as Record<string, unknown>;
      if (record.slack && typeof record.slack === "object") {
        response.slack = record.slack;
      }
    }

    if (!apply.applied) {
      response.applyError = apply.error ?? "OpenCodeRouter did not apply the update";
      if (typeof apply.status === "number") response.applyStatus = apply.status;
    }

    await recordAudit(workspace.path, {
      id: shortId(),
      workspaceId: workspace.id,
      actor: ctx.actor ?? { type: "remote" },
      action: "opencodeRouter.slack.identity.upsert",
      target: "opencodeRouter.slack",
      summary: `Upserted Slack identity (${identityId})`,
      timestamp: Date.now(),
    });

    return jsonResponse(response);
  });

  addRoute(routes, "DELETE", "/workspace/:id/opencode-router/identities/slack/:identityId", "client", async (ctx) => {
    ensureWritable(config);
    requireClientScope(ctx, "collaborator");
    const workspace = await resolveWorkspace(config, ctx.params.id);
    const workspaceIdentityId = normalizeOpenCodeRouterIdentityId(workspace.id);
    const requestedId = normalizeOpenCodeRouterIdentityId(ctx.params.identityId);
    if (requestedId && requestedId !== workspaceIdentityId) {
      throw new ApiError(
        400,
        "identity_mismatch",
        `Identity id is scoped to this workspace (${workspace.id}).`,
        { expected: workspaceIdentityId, received: requestedId },
      );
    }
    const identityId = workspaceIdentityId;
    if (identityId === "env") {
      throw new ApiError(400, "invalid_identity", "Identity id 'env' is reserved");
    }

    await requireApproval(ctx, {
      workspaceId: workspace.id,
      action: "opencodeRouter.slack.identity.delete",
      summary: `Delete Slack identity (${identityId})`,
      paths: [resolveOpenCodeRouterConfigPath()],
    });

    const deleted = await deleteOpenCodeRouterSlackIdentity(identityId);
    const healthPortParam = parseInteger(ctx.url.searchParams.get("healthPort") ?? undefined);
    const port = healthPortParam ?? resolveOpenCodeRouterHealthPort();
    const requestHost = ctx.url.hostname;
    const apply = await tryFetchOpenCodeRouterHealth(
      "DELETE",
      `/identities/slack/${encodeURIComponent(identityId)}`,
      {
        port,
        requestHost,
        timeoutMs: 3_000,
      },
    );

    const response: Record<string, unknown> = {
      ok: true,
      persisted: true,
      deleted,
      applied: apply.applied,
      slack: { id: identityId, deleted },
    };

    if (apply.body && typeof apply.body === "object") {
      const record = apply.body as Record<string, unknown>;
      if (record.slack && typeof record.slack === "object") {
        response.slack = record.slack;
      }
    }

    if (!apply.applied) {
      response.applyError = apply.error ?? "OpenCodeRouter did not apply the update";
      if (typeof apply.status === "number") response.applyStatus = apply.status;
    }

    await recordAudit(workspace.path, {
      id: shortId(),
      workspaceId: workspace.id,
      actor: ctx.actor ?? { type: "remote" },
      action: "opencodeRouter.slack.identity.delete",
      target: "opencodeRouter.slack",
      summary: `Deleted Slack identity (${identityId})`,
      timestamp: Date.now(),
    });

    return jsonResponse(response);
  });

  addRoute(routes, "GET", "/workspace/:id/opencode-router/identities/whatsapp", "client", async (ctx) => {
    requireClientScope(ctx, "collaborator");
    const workspace = await resolveWorkspace(config, ctx.params.id);
    const workspaceIdentityId = normalizeOpenCodeRouterIdentityId(workspace.id);

    const healthPortParam = parseInteger(ctx.url.searchParams.get("healthPort") ?? undefined);
    const port = healthPortParam ?? resolveOpenCodeRouterHealthPort();
    const requestHost = ctx.url.hostname;

    const apply = await tryFetchOpenCodeRouterHealth("GET", "/identities/whatsapp", {
      port,
      requestHost,
      timeoutMs: 2_000,
    });

    if (apply.applied && apply.body && typeof apply.body === "object") {
      const payload = apply.body as Record<string, unknown>;
      const rawItems = (payload as any).items;
      if (Array.isArray(rawItems)) {
        const items = rawItems
          .filter(
            (entry): entry is Record<string, unknown> => Boolean(entry && typeof entry === "object" && !Array.isArray(entry)),
          )
          .map((entry) => {
            const id = normalizeOpenCodeRouterIdentityId(entry.id);
            const enabled = entry.enabled === undefined ? true : entry.enabled === true || entry.enabled === "true";
            const running = entry.running === true || entry.running === "true";
            return { id, enabled, running };
          })
          .filter((item) => item.id === workspaceIdentityId);
        return jsonResponse({ ...payload, items });
      }
      return jsonResponse(payload);
    }

    const current = await readOpenCodeRouterConfigFile(resolveOpenCodeRouterConfigPath());
    const channels = ensurePlainObject(current.channels);
    const whatsapp = ensurePlainObject(channels.whatsapp);
    const accountsRaw = (whatsapp as any).accounts;
    const accounts = Array.isArray(accountsRaw) ? (accountsRaw as unknown[]) : [];
    const items = accounts
      .filter((entry): entry is Record<string, unknown> => Boolean(entry && typeof entry === "object" && !Array.isArray(entry)))
      .map((entry) => {
        const id = normalizeOpenCodeRouterIdentityId(entry.id);
        const enabled = entry.enabled === undefined ? true : entry.enabled === true || entry.enabled === "true";
        return { id, enabled, running: false };
      })
      .filter((item) => item.id === workspaceIdentityId);
    return jsonResponse({ ok: true, items });
  });

  addRoute(routes, "POST", "/workspace/:id/opencode-router/identities/whatsapp", "client", async (ctx) => {
    ensureWritable(config);
    requireClientScope(ctx, "collaborator");
    const workspace = await resolveWorkspace(config, ctx.params.id);
    const body = await readJsonBody(ctx.request);
    const enabled = body.enabled === undefined ? true : body.enabled === true || body.enabled === "true";
    const authDir = typeof body.authDir === "string" ? body.authDir.trim() : "";
    const workspaceIdentityId = normalizeOpenCodeRouterIdentityId(workspace.id);
    const requestedId = typeof body.id === "string" ? normalizeOpenCodeRouterIdentityId(body.id) : "";
    if (requestedId && requestedId !== workspaceIdentityId) {
      throw new ApiError(
        400,
        "identity_mismatch",
        `Identity id is scoped to this workspace (${workspace.id}).`,
        { expected: workspaceIdentityId, received: requestedId },
      );
    }
    const identityId = workspaceIdentityId;
    if (identityId === "env") {
      throw new ApiError(400, "invalid_identity", "Identity id 'env' is reserved");
    }
    const healthPort = normalizeHealthPort(body.healthPort);
    const requestHost = ctx.url.hostname;

    await requireApproval(ctx, {
      workspaceId: workspace.id,
      action: "opencodeRouter.whatsapp.identity.upsert",
      summary: `Upsert WhatsApp identity (${identityId})`,
      paths: [resolveOpenCodeRouterConfigPath()],
    });

    await persistOpenCodeRouterWhatsAppIdentity({
      id: identityId,
      enabled,
      directory: workspace.path,
      ...(authDir ? { authDir } : {}),
    });

    const port = healthPort ?? resolveOpenCodeRouterHealthPort();
    const apply = await tryPostOpenCodeRouterHealth(
      "/identities/whatsapp",
      { id: identityId, enabled, directory: workspace.path, ...(authDir ? { authDir } : {}) },
      { port, requestHost, timeoutMs: 3_000 },
    );

    const response: Record<string, unknown> = {
      ok: true,
      persisted: true,
      applied: apply.applied,
      whatsapp: { id: identityId, enabled },
    };

    if (apply.body && typeof apply.body === "object") {
      const record = apply.body as Record<string, unknown>;
      if (record.whatsapp && typeof record.whatsapp === "object") {
        response.whatsapp = record.whatsapp;
      }
    }

    if (!apply.applied) {
      response.applyError = apply.error ?? "OpenCodeRouter did not apply the update";
      if (typeof apply.status === "number") response.applyStatus = apply.status;
    }

    await recordAudit(workspace.path, {
      id: shortId(),
      workspaceId: workspace.id,
      actor: ctx.actor ?? { type: "remote" },
      action: "opencodeRouter.whatsapp.identity.upsert",
      target: "opencodeRouter.whatsapp",
      summary: `Upserted WhatsApp identity (${identityId})`,
      timestamp: Date.now(),
    });

    return jsonResponse(response);
  });

  addRoute(routes, "DELETE", "/workspace/:id/opencode-router/identities/whatsapp/:identityId", "client", async (ctx) => {
    ensureWritable(config);
    requireClientScope(ctx, "collaborator");
    const workspace = await resolveWorkspace(config, ctx.params.id);
    const workspaceIdentityId = normalizeOpenCodeRouterIdentityId(workspace.id);
    const requestedId = normalizeOpenCodeRouterIdentityId(ctx.params.identityId);
    if (requestedId && requestedId !== workspaceIdentityId) {
      throw new ApiError(
        400,
        "identity_mismatch",
        `Identity id is scoped to this workspace (${workspace.id}).`,
        { expected: workspaceIdentityId, received: requestedId },
      );
    }
    const identityId = workspaceIdentityId;
    if (identityId === "env") {
      throw new ApiError(400, "invalid_identity", "Identity id 'env' is reserved");
    }

    await requireApproval(ctx, {
      workspaceId: workspace.id,
      action: "opencodeRouter.whatsapp.identity.delete",
      summary: `Delete WhatsApp identity (${identityId})`,
      paths: [resolveOpenCodeRouterConfigPath()],
    });

    const deleted = await deleteOpenCodeRouterWhatsAppIdentity(identityId);
    const healthPortParam = parseInteger(ctx.url.searchParams.get("healthPort") ?? undefined);
    const port = healthPortParam ?? resolveOpenCodeRouterHealthPort();
    const requestHost = ctx.url.hostname;
    const apply = await tryFetchOpenCodeRouterHealth(
      "DELETE",
      `/identities/whatsapp/${encodeURIComponent(identityId)}`,
      {
        port,
        requestHost,
        timeoutMs: 3_000,
      },
    );

    const response: Record<string, unknown> = {
      ok: true,
      persisted: true,
      deleted,
      applied: apply.applied,
      whatsapp: { id: identityId, deleted },
    };

    if (apply.body && typeof apply.body === "object") {
      const record = apply.body as Record<string, unknown>;
      if (record.whatsapp && typeof record.whatsapp === "object") {
        response.whatsapp = record.whatsapp;
      }
    }

    if (!apply.applied) {
      response.applyError = apply.error ?? "OpenCodeRouter did not apply the update";
      if (typeof apply.status === "number") response.applyStatus = apply.status;
    }

    await recordAudit(workspace.path, {
      id: shortId(),
      workspaceId: workspace.id,
      actor: ctx.actor ?? { type: "remote" },
      action: "opencodeRouter.whatsapp.identity.delete",
      target: "opencodeRouter.whatsapp",
      summary: `Deleted WhatsApp identity (${identityId})`,
      timestamp: Date.now(),
    });

    return jsonResponse(response);
  });

  addRoute(routes, "GET", "/workspace/:id/opencode-router/identities/discord", "client", async (ctx) => {
    requireClientScope(ctx, "collaborator");
    const workspace = await resolveWorkspace(config, ctx.params.id);
    const workspaceIdentityId = normalizeOpenCodeRouterIdentityId(workspace.id);

    const healthPortParam = parseInteger(ctx.url.searchParams.get("healthPort") ?? undefined);
    const port = healthPortParam ?? resolveOpenCodeRouterHealthPort();
    const requestHost = ctx.url.hostname;

    const apply = await tryFetchOpenCodeRouterHealth("GET", "/identities/discord", {
      port,
      requestHost,
      timeoutMs: 2_000,
    });

    if (apply.applied && apply.body && typeof apply.body === "object") {
      const payload = apply.body as Record<string, unknown>;
      const rawItems = (payload as any).items;
      if (Array.isArray(rawItems)) {
        const items = rawItems
          .filter(
            (entry): entry is Record<string, unknown> => Boolean(entry && typeof entry === "object" && !Array.isArray(entry)),
          )
          .map((entry) => {
            const id = normalizeOpenCodeRouterIdentityId(entry.id);
            const enabled = entry.enabled === undefined ? true : entry.enabled === true || entry.enabled === "true";
            const running = entry.running === true || entry.running === "true";
            return { id, enabled, running };
          })
          .filter((item) => item.id === workspaceIdentityId);
        return jsonResponse({ ...payload, items });
      }
      return jsonResponse(payload);
    }

    const current = await readOpenCodeRouterConfigFile(resolveOpenCodeRouterConfigPath());
    const channels = ensurePlainObject(current.channels);
    const discord = ensurePlainObject(channels.discord);
    const botsRaw = (discord as any).bots;
    const bots = Array.isArray(botsRaw) ? (botsRaw as unknown[]) : [];
    const items = bots
      .filter((entry): entry is Record<string, unknown> => Boolean(entry && typeof entry === "object" && !Array.isArray(entry)))
      .map((entry) => {
        const id = normalizeOpenCodeRouterIdentityId(entry.id);
        const enabled = entry.enabled === undefined ? true : entry.enabled === true || entry.enabled === "true";
        return { id, enabled, running: false };
      })
      .filter((item) => item.id === workspaceIdentityId);
    return jsonResponse({ ok: true, items });
  });

  addRoute(routes, "POST", "/workspace/:id/opencode-router/identities/discord", "client", async (ctx) => {
    ensureWritable(config);
    requireClientScope(ctx, "collaborator");
    const workspace = await resolveWorkspace(config, ctx.params.id);
    const body = await readJsonBody(ctx.request);
    const token = typeof body.token === "string" ? body.token.trim() : "";
    const enabled = body.enabled === undefined ? true : body.enabled === true || body.enabled === "true";
    const workspaceIdentityId = normalizeOpenCodeRouterIdentityId(workspace.id);
    const requestedId = typeof body.id === "string" ? normalizeOpenCodeRouterIdentityId(body.id) : "";
    if (requestedId && requestedId !== workspaceIdentityId) {
      throw new ApiError(
        400,
        "identity_mismatch",
        `Identity id is scoped to this workspace (${workspace.id}).`,
        { expected: workspaceIdentityId, received: requestedId },
      );
    }
    const identityId = workspaceIdentityId;
    if (identityId === "env") {
      throw new ApiError(400, "invalid_identity", "Identity id 'env' is reserved");
    }
    const healthPort = normalizeHealthPort(body.healthPort);
    const requestHost = ctx.url.hostname;
    if (!token) {
      throw new ApiError(400, "token_required", "Discord token is required");
    }

    await requireApproval(ctx, {
      workspaceId: workspace.id,
      action: "opencodeRouter.discord.identity.upsert",
      summary: `Upsert Discord identity (${identityId})`,
      paths: [resolveOpenCodeRouterConfigPath()],
    });

    await persistOpenCodeRouterDiscordIdentity({ id: identityId, token, enabled, directory: workspace.path });

    const port = healthPort ?? resolveOpenCodeRouterHealthPort();
    const apply = await tryPostOpenCodeRouterHealth(
      "/identities/discord",
      { id: identityId, token, enabled, directory: workspace.path },
      { port, requestHost, timeoutMs: 3_000 },
    );

    const response: Record<string, unknown> = {
      ok: true,
      persisted: true,
      applied: apply.applied,
      discord: { id: identityId, enabled },
    };

    if (apply.body && typeof apply.body === "object") {
      const record = apply.body as Record<string, unknown>;
      if (record.discord && typeof record.discord === "object") {
        response.discord = record.discord;
      }
    }

    if (!apply.applied) {
      response.applyError = apply.error ?? "OpenCodeRouter did not apply the update";
      if (typeof apply.status === "number") response.applyStatus = apply.status;
    }

    await recordAudit(workspace.path, {
      id: shortId(),
      workspaceId: workspace.id,
      actor: ctx.actor ?? { type: "remote" },
      action: "opencodeRouter.discord.identity.upsert",
      target: "opencodeRouter.discord",
      summary: `Upserted Discord identity (${identityId})`,
      timestamp: Date.now(),
    });

    return jsonResponse(response);
  });

  addRoute(routes, "DELETE", "/workspace/:id/opencode-router/identities/discord/:identityId", "client", async (ctx) => {
    ensureWritable(config);
    requireClientScope(ctx, "collaborator");
    const workspace = await resolveWorkspace(config, ctx.params.id);
    const workspaceIdentityId = normalizeOpenCodeRouterIdentityId(workspace.id);
    const requestedId = normalizeOpenCodeRouterIdentityId(ctx.params.identityId);
    if (requestedId && requestedId !== workspaceIdentityId) {
      throw new ApiError(
        400,
        "identity_mismatch",
        `Identity id is scoped to this workspace (${workspace.id}).`,
        { expected: workspaceIdentityId, received: requestedId },
      );
    }
    const identityId = workspaceIdentityId;
    if (identityId === "env") {
      throw new ApiError(400, "invalid_identity", "Identity id 'env' is reserved");
    }

    await requireApproval(ctx, {
      workspaceId: workspace.id,
      action: "opencodeRouter.discord.identity.delete",
      summary: `Delete Discord identity (${identityId})`,
      paths: [resolveOpenCodeRouterConfigPath()],
    });

    const deleted = await deleteOpenCodeRouterDiscordIdentity(identityId);
    const healthPortParam = parseInteger(ctx.url.searchParams.get("healthPort") ?? undefined);
    const port = healthPortParam ?? resolveOpenCodeRouterHealthPort();
    const requestHost = ctx.url.hostname;
    const apply = await tryFetchOpenCodeRouterHealth(
      "DELETE",
      `/identities/discord/${encodeURIComponent(identityId)}`,
      {
        port,
        requestHost,
        timeoutMs: 3_000,
      },
    );

    const response: Record<string, unknown> = {
      ok: true,
      persisted: true,
      deleted,
      applied: apply.applied,
      discord: { id: identityId, deleted },
    };

    if (apply.body && typeof apply.body === "object") {
      const record = apply.body as Record<string, unknown>;
      if (record.discord && typeof record.discord === "object") {
        response.discord = record.discord;
      }
    }

    if (!apply.applied) {
      response.applyError = apply.error ?? "OpenCodeRouter did not apply the update";
      if (typeof apply.status === "number") response.applyStatus = apply.status;
    }

    await recordAudit(workspace.path, {
      id: shortId(),
      workspaceId: workspace.id,
      actor: ctx.actor ?? { type: "remote" },
      action: "opencodeRouter.discord.identity.delete",
      target: "opencodeRouter.discord",
      summary: `Deleted Discord identity (${identityId})`,
      timestamp: Date.now(),
    });

    return jsonResponse(response);
  });

  addRoute(routes, "GET", "/workspace/:id/opencode-router/identities/matrix", "client", async (ctx) => {
    requireClientScope(ctx, "collaborator");
    const workspace = await resolveWorkspace(config, ctx.params.id);
    const workspaceIdentityId = normalizeOpenCodeRouterIdentityId(workspace.id);

    const healthPortParam = parseInteger(ctx.url.searchParams.get("healthPort") ?? undefined);
    const port = healthPortParam ?? resolveOpenCodeRouterHealthPort();
    const requestHost = ctx.url.hostname;

    const apply = await tryFetchOpenCodeRouterHealth("GET", "/identities/matrix", {
      port,
      requestHost,
      timeoutMs: 2_000,
    });

    if (apply.applied && apply.body && typeof apply.body === "object") {
      const payload = apply.body as Record<string, unknown>;
      const rawItems = (payload as any).items;
      if (Array.isArray(rawItems)) {
        const items = rawItems
          .filter(
            (entry): entry is Record<string, unknown> => Boolean(entry && typeof entry === "object" && !Array.isArray(entry)),
          )
          .map((entry) => {
            const id = normalizeOpenCodeRouterIdentityId(entry.id);
            const enabled = entry.enabled === undefined ? true : entry.enabled === true || entry.enabled === "true";
            const running = entry.running === true || entry.running === "true";
            return { id, enabled, running };
          })
          .filter((item) => item.id === workspaceIdentityId);
        return jsonResponse({ ...payload, items });
      }
      return jsonResponse(payload);
    }

    const current = await readOpenCodeRouterConfigFile(resolveOpenCodeRouterConfigPath());
    const channels = ensurePlainObject(current.channels);
    const matrix = ensurePlainObject(channels.matrix);
    const accountsRaw = (matrix as any).accounts;
    const accounts = Array.isArray(accountsRaw) ? (accountsRaw as unknown[]) : [];
    const items = accounts
      .filter((entry): entry is Record<string, unknown> => Boolean(entry && typeof entry === "object" && !Array.isArray(entry)))
      .map((entry) => {
        const id = normalizeOpenCodeRouterIdentityId(entry.id);
        const enabled = entry.enabled === undefined ? true : entry.enabled === true || entry.enabled === "true";
        return { id, enabled, running: false };
      })
      .filter((item) => item.id === workspaceIdentityId);
    return jsonResponse({ ok: true, items });
  });

  addRoute(routes, "POST", "/workspace/:id/opencode-router/identities/matrix", "client", async (ctx) => {
    ensureWritable(config);
    requireClientScope(ctx, "collaborator");
    const workspace = await resolveWorkspace(config, ctx.params.id);
    const body = await readJsonBody(ctx.request);
    const homeserverUrl = typeof body.homeserverUrl === "string" ? body.homeserverUrl.trim() : "";
    const accessToken = typeof body.accessToken === "string" ? body.accessToken.trim() : "";
    const userId = typeof body.userId === "string" ? body.userId.trim() : "";
    const enabled = body.enabled === undefined ? true : body.enabled === true || body.enabled === "true";
    const workspaceIdentityId = normalizeOpenCodeRouterIdentityId(workspace.id);
    const requestedId = typeof body.id === "string" ? normalizeOpenCodeRouterIdentityId(body.id) : "";
    if (requestedId && requestedId !== workspaceIdentityId) {
      throw new ApiError(
        400,
        "identity_mismatch",
        `Identity id is scoped to this workspace (${workspace.id}).`,
        { expected: workspaceIdentityId, received: requestedId },
      );
    }
    const identityId = workspaceIdentityId;
    if (identityId === "env") {
      throw new ApiError(400, "invalid_identity", "Identity id 'env' is reserved");
    }
    const healthPort = normalizeHealthPort(body.healthPort);
    const requestHost = ctx.url.hostname;
    if (!homeserverUrl || !accessToken) {
      throw new ApiError(400, "token_required", "Matrix homeserverUrl and accessToken are required");
    }

    await requireApproval(ctx, {
      workspaceId: workspace.id,
      action: "opencodeRouter.matrix.identity.upsert",
      summary: `Upsert Matrix identity (${identityId})`,
      paths: [resolveOpenCodeRouterConfigPath()],
    });

    await persistOpenCodeRouterMatrixIdentity({
      id: identityId,
      homeserverUrl,
      accessToken,
      ...(userId ? { userId } : {}),
      enabled,
      directory: workspace.path,
    });

    const port = healthPort ?? resolveOpenCodeRouterHealthPort();
    const apply = await tryPostOpenCodeRouterHealth(
      "/identities/matrix",
      { id: identityId, homeserverUrl, accessToken, ...(userId ? { userId } : {}), enabled, directory: workspace.path },
      { port, requestHost, timeoutMs: 3_000 },
    );

    const response: Record<string, unknown> = {
      ok: true,
      persisted: true,
      applied: apply.applied,
      matrix: { id: identityId, enabled },
    };

    if (apply.body && typeof apply.body === "object") {
      const record = apply.body as Record<string, unknown>;
      if (record.matrix && typeof record.matrix === "object") {
        response.matrix = record.matrix;
      }
    }

    if (!apply.applied) {
      response.applyError = apply.error ?? "OpenCodeRouter did not apply the update";
      if (typeof apply.status === "number") response.applyStatus = apply.status;
    }

    await recordAudit(workspace.path, {
      id: shortId(),
      workspaceId: workspace.id,
      actor: ctx.actor ?? { type: "remote" },
      action: "opencodeRouter.matrix.identity.upsert",
      target: "opencodeRouter.matrix",
      summary: `Upserted Matrix identity (${identityId})`,
      timestamp: Date.now(),
    });

    return jsonResponse(response);
  });

  addRoute(routes, "DELETE", "/workspace/:id/opencode-router/identities/matrix/:identityId", "client", async (ctx) => {
    ensureWritable(config);
    requireClientScope(ctx, "collaborator");
    const workspace = await resolveWorkspace(config, ctx.params.id);
    const workspaceIdentityId = normalizeOpenCodeRouterIdentityId(workspace.id);
    const requestedId = normalizeOpenCodeRouterIdentityId(ctx.params.identityId);
    if (requestedId && requestedId !== workspaceIdentityId) {
      throw new ApiError(
        400,
        "identity_mismatch",
        `Identity id is scoped to this workspace (${workspace.id}).`,
        { expected: workspaceIdentityId, received: requestedId },
      );
    }
    const identityId = workspaceIdentityId;
    if (identityId === "env") {
      throw new ApiError(400, "invalid_identity", "Identity id 'env' is reserved");
    }

    await requireApproval(ctx, {
      workspaceId: workspace.id,
      action: "opencodeRouter.matrix.identity.delete",
      summary: `Delete Matrix identity (${identityId})`,
      paths: [resolveOpenCodeRouterConfigPath()],
    });

    const deleted = await deleteOpenCodeRouterMatrixIdentity(identityId);
    const healthPortParam = parseInteger(ctx.url.searchParams.get("healthPort") ?? undefined);
    const port = healthPortParam ?? resolveOpenCodeRouterHealthPort();
    const requestHost = ctx.url.hostname;
    const apply = await tryFetchOpenCodeRouterHealth(
      "DELETE",
      `/identities/matrix/${encodeURIComponent(identityId)}`,
      {
        port,
        requestHost,
        timeoutMs: 3_000,
      },
    );

    const response: Record<string, unknown> = {
      ok: true,
      persisted: true,
      deleted,
      applied: apply.applied,
      matrix: { id: identityId, deleted },
    };

    if (apply.body && typeof apply.body === "object") {
      const record = apply.body as Record<string, unknown>;
      if (record.matrix && typeof record.matrix === "object") {
        response.matrix = record.matrix;
      }
    }

    if (!apply.applied) {
      response.applyError = apply.error ?? "OpenCodeRouter did not apply the update";
      if (typeof apply.status === "number") response.applyStatus = apply.status;
    }

    await recordAudit(workspace.path, {
      id: shortId(),
      workspaceId: workspace.id,
      actor: ctx.actor ?? { type: "remote" },
      action: "opencodeRouter.matrix.identity.delete",
      target: "opencodeRouter.matrix",
      summary: `Deleted Matrix identity (${identityId})`,
      timestamp: Date.now(),
    });

    return jsonResponse(response);
  });

  addRoute(routes, "GET", "/workspace/:id/opencode-router/identities/email", "client", async (ctx) => {
    requireClientScope(ctx, "collaborator");
    const workspace = await resolveWorkspace(config, ctx.params.id);
    const workspaceIdentityId = normalizeOpenCodeRouterIdentityId(workspace.id);

    const healthPortParam = parseInteger(ctx.url.searchParams.get("healthPort") ?? undefined);
    const port = healthPortParam ?? resolveOpenCodeRouterHealthPort();
    const requestHost = ctx.url.hostname;

    const apply = await tryFetchOpenCodeRouterHealth("GET", "/identities/email", {
      port,
      requestHost,
      timeoutMs: 2_000,
    });

    if (apply.applied && apply.body && typeof apply.body === "object") {
      const payload = apply.body as Record<string, unknown>;
      const rawItems = (payload as any).items;
      if (Array.isArray(rawItems)) {
        const items = rawItems
          .filter(
            (entry): entry is Record<string, unknown> => Boolean(entry && typeof entry === "object" && !Array.isArray(entry)),
          )
          .map((entry) => {
            const id = normalizeOpenCodeRouterIdentityId(entry.id);
            const enabled = entry.enabled === undefined ? true : entry.enabled === true || entry.enabled === "true";
            const running = entry.running === true || entry.running === "true";
            return { id, enabled, running };
          })
          .filter((item) => item.id === workspaceIdentityId);
        return jsonResponse({ ...payload, items });
      }
      return jsonResponse(payload);
    }

    const current = await readOpenCodeRouterConfigFile(resolveOpenCodeRouterConfigPath());
    const channels = ensurePlainObject(current.channels);
    const email = ensurePlainObject(channels.email);
    const accountsRaw = (email as any).accounts;
    const accounts = Array.isArray(accountsRaw) ? (accountsRaw as unknown[]) : [];
    const items = accounts
      .filter((entry): entry is Record<string, unknown> => Boolean(entry && typeof entry === "object" && !Array.isArray(entry)))
      .map((entry) => {
        const id = normalizeOpenCodeRouterIdentityId(entry.id);
        const enabled = entry.enabled === undefined ? true : entry.enabled === true || entry.enabled === "true";
        return { id, enabled, running: false };
      })
      .filter((item) => item.id === workspaceIdentityId);
    return jsonResponse({ ok: true, items });
  });

  addRoute(routes, "POST", "/workspace/:id/opencode-router/identities/email", "client", async (ctx) => {
    ensureWritable(config);
    requireClientScope(ctx, "collaborator");
    const workspace = await resolveWorkspace(config, ctx.params.id);
    const body = await readJsonBody(ctx.request);
    const smtpHost = typeof body.smtpHost === "string" ? body.smtpHost.trim() : "";
    const smtpPort = Math.trunc(Number(body.smtpPort ?? 0));
    const smtpSecure = body.smtpSecure === true;
    const smtpUser = typeof body.smtpUser === "string" ? body.smtpUser.trim() : "";
    const smtpPass = typeof body.smtpPass === "string" ? body.smtpPass.trim() : "";
    const fromAddress = typeof body.fromAddress === "string" ? body.fromAddress.trim() : "";
    const imapHost = typeof body.imapHost === "string" ? body.imapHost.trim() : "";
    const imapPortRaw = body.imapPort === undefined ? undefined : Math.trunc(Number(body.imapPort));
    const imapPort = Number.isFinite(imapPortRaw) ? imapPortRaw : undefined;
    const imapSecure = body.imapSecure === true;
    const imapUser = typeof body.imapUser === "string" ? body.imapUser.trim() : "";
    const imapPass = typeof body.imapPass === "string" ? body.imapPass.trim() : "";
    const enabled = body.enabled === undefined ? true : body.enabled === true || body.enabled === "true";
    const workspaceIdentityId = normalizeOpenCodeRouterIdentityId(workspace.id);
    const requestedId = typeof body.id === "string" ? normalizeOpenCodeRouterIdentityId(body.id) : "";
    if (requestedId && requestedId !== workspaceIdentityId) {
      throw new ApiError(
        400,
        "identity_mismatch",
        `Identity id is scoped to this workspace (${workspace.id}).`,
        { expected: workspaceIdentityId, received: requestedId },
      );
    }
    const identityId = workspaceIdentityId;
    if (identityId === "env") {
      throw new ApiError(400, "invalid_identity", "Identity id 'env' is reserved");
    }
    const healthPort = normalizeHealthPort(body.healthPort);
    const requestHost = ctx.url.hostname;
    if (!smtpHost || !smtpPort || !smtpUser || !smtpPass || !fromAddress) {
      throw new ApiError(400, "token_required", "Email smtpHost, smtpPort, smtpUser, smtpPass and fromAddress are required");
    }

    await requireApproval(ctx, {
      workspaceId: workspace.id,
      action: "opencodeRouter.email.identity.upsert",
      summary: `Upsert Email identity (${identityId})`,
      paths: [resolveOpenCodeRouterConfigPath()],
    });

    await persistOpenCodeRouterEmailIdentity({
      id: identityId,
      smtpHost,
      smtpPort,
      smtpSecure,
      smtpUser,
      smtpPass,
      fromAddress,
      ...(imapHost ? { imapHost } : {}),
      ...(imapPort ? { imapPort } : {}),
      ...(imapHost ? { imapSecure } : {}),
      ...(imapUser ? { imapUser } : {}),
      ...(imapPass ? { imapPass } : {}),
      enabled,
      directory: workspace.path,
    });

    const port = healthPort ?? resolveOpenCodeRouterHealthPort();
    const apply = await tryPostOpenCodeRouterHealth(
      "/identities/email",
      {
        id: identityId,
        smtpHost,
        smtpPort,
        smtpSecure,
        smtpUser,
        smtpPass,
        fromAddress,
        ...(imapHost ? { imapHost } : {}),
        ...(imapPort ? { imapPort } : {}),
        ...(imapHost ? { imapSecure } : {}),
        ...(imapUser ? { imapUser } : {}),
        ...(imapPass ? { imapPass } : {}),
        enabled,
        directory: workspace.path,
      },
      { port, requestHost, timeoutMs: 3_000 },
    );

    const response: Record<string, unknown> = {
      ok: true,
      persisted: true,
      applied: apply.applied,
      email: { id: identityId, enabled },
    };

    if (apply.body && typeof apply.body === "object") {
      const record = apply.body as Record<string, unknown>;
      if (record.email && typeof record.email === "object") {
        response.email = record.email;
      }
    }

    if (!apply.applied) {
      response.applyError = apply.error ?? "OpenCodeRouter did not apply the update";
      if (typeof apply.status === "number") response.applyStatus = apply.status;
    }

    await recordAudit(workspace.path, {
      id: shortId(),
      workspaceId: workspace.id,
      actor: ctx.actor ?? { type: "remote" },
      action: "opencodeRouter.email.identity.upsert",
      target: "opencodeRouter.email",
      summary: `Upserted Email identity (${identityId})`,
      timestamp: Date.now(),
    });

    return jsonResponse(response);
  });

  addRoute(routes, "DELETE", "/workspace/:id/opencode-router/identities/email/:identityId", "client", async (ctx) => {
    ensureWritable(config);
    requireClientScope(ctx, "collaborator");
    const workspace = await resolveWorkspace(config, ctx.params.id);
    const workspaceIdentityId = normalizeOpenCodeRouterIdentityId(workspace.id);
    const requestedId = normalizeOpenCodeRouterIdentityId(ctx.params.identityId);
    if (requestedId && requestedId !== workspaceIdentityId) {
      throw new ApiError(
        400,
        "identity_mismatch",
        `Identity id is scoped to this workspace (${workspace.id}).`,
        { expected: workspaceIdentityId, received: requestedId },
      );
    }
    const identityId = workspaceIdentityId;
    if (identityId === "env") {
      throw new ApiError(400, "invalid_identity", "Identity id 'env' is reserved");
    }

    await requireApproval(ctx, {
      workspaceId: workspace.id,
      action: "opencodeRouter.email.identity.delete",
      summary: `Delete Email identity (${identityId})`,
      paths: [resolveOpenCodeRouterConfigPath()],
    });

    const deleted = await deleteOpenCodeRouterEmailIdentity(identityId);
    const healthPortParam = parseInteger(ctx.url.searchParams.get("healthPort") ?? undefined);
    const port = healthPortParam ?? resolveOpenCodeRouterHealthPort();
    const requestHost = ctx.url.hostname;
    const apply = await tryFetchOpenCodeRouterHealth(
      "DELETE",
      `/identities/email/${encodeURIComponent(identityId)}`,
      {
        port,
        requestHost,
        timeoutMs: 3_000,
      },
    );

    const response: Record<string, unknown> = {
      ok: true,
      persisted: true,
      deleted,
      applied: apply.applied,
      email: { id: identityId, deleted },
    };

    if (apply.body && typeof apply.body === "object") {
      const record = apply.body as Record<string, unknown>;
      if (record.email && typeof record.email === "object") {
        response.email = record.email;
      }
    }

    if (!apply.applied) {
      response.applyError = apply.error ?? "OpenCodeRouter did not apply the update";
      if (typeof apply.status === "number") response.applyStatus = apply.status;
    }

    await recordAudit(workspace.path, {
      id: shortId(),
      workspaceId: workspace.id,
      actor: ctx.actor ?? { type: "remote" },
      action: "opencodeRouter.email.identity.delete",
      target: "opencodeRouter.email",
      summary: `Deleted Email identity (${identityId})`,
      timestamp: Date.now(),
    });

    return jsonResponse(response);
  });

  addRoute(routes, "GET", "/workspace/:id/opencode-router/identities/webhooks", "client", async (ctx) => {
    requireClientScope(ctx, "collaborator");
    const workspace = await resolveWorkspace(config, ctx.params.id);
    const workspaceIdentityId = normalizeOpenCodeRouterIdentityId(workspace.id);

    const healthPortParam = parseInteger(ctx.url.searchParams.get("healthPort") ?? undefined);
    const port = healthPortParam ?? resolveOpenCodeRouterHealthPort();
    const requestHost = ctx.url.hostname;

    const apply = await tryFetchOpenCodeRouterHealth("GET", "/identities/webhooks", {
      port,
      requestHost,
      timeoutMs: 2_000,
    });

    if (apply.applied && apply.body && typeof apply.body === "object") {
      const payload = apply.body as Record<string, unknown>;
      const rawItems = (payload as any).items;
      if (Array.isArray(rawItems)) {
        const items = rawItems
          .filter(
            (entry): entry is Record<string, unknown> => Boolean(entry && typeof entry === "object" && !Array.isArray(entry)),
          )
          .map((entry) => {
            const id = normalizeOpenCodeRouterIdentityId(entry.id);
            const enabled = entry.enabled === undefined ? true : entry.enabled === true || entry.enabled === "true";
            const running = entry.running === true || entry.running === "true";
            return { id, enabled, running };
          })
          .filter((item) => item.id === workspaceIdentityId);
        return jsonResponse({ ...payload, items });
      }
      return jsonResponse(payload);
    }

    const current = await readOpenCodeRouterConfigFile(resolveOpenCodeRouterConfigPath());
    const channels = ensurePlainObject(current.channels);
    const webhooks = ensurePlainObject(channels.webhooks);
    const accountsRaw = (webhooks as any).accounts;
    const accounts = Array.isArray(accountsRaw) ? (accountsRaw as unknown[]) : [];
    const items = accounts
      .filter((entry): entry is Record<string, unknown> => Boolean(entry && typeof entry === "object" && !Array.isArray(entry)))
      .map((entry) => {
        const id = normalizeOpenCodeRouterIdentityId(entry.id);
        const enabled = entry.enabled === undefined ? true : entry.enabled === true || entry.enabled === "true";
        return { id, enabled, running: false };
      })
      .filter((item) => item.id === workspaceIdentityId);
    return jsonResponse({ ok: true, items });
  });

  addRoute(routes, "POST", "/workspace/:id/opencode-router/identities/webhooks", "client", async (ctx) => {
    ensureWritable(config);
    requireClientScope(ctx, "collaborator");
    const workspace = await resolveWorkspace(config, ctx.params.id);
    const body = await readJsonBody(ctx.request);
    const endpointUrl = typeof body.endpointUrl === "string" ? body.endpointUrl.trim() : "";
    const authHeader = typeof body.authHeader === "string" ? body.authHeader.trim() : "";
    const enabled = body.enabled === undefined ? true : body.enabled === true || body.enabled === "true";
    const workspaceIdentityId = normalizeOpenCodeRouterIdentityId(workspace.id);
    const requestedId = typeof body.id === "string" ? normalizeOpenCodeRouterIdentityId(body.id) : "";
    if (requestedId && requestedId !== workspaceIdentityId) {
      throw new ApiError(
        400,
        "identity_mismatch",
        `Identity id is scoped to this workspace (${workspace.id}).`,
        { expected: workspaceIdentityId, received: requestedId },
      );
    }
    const identityId = workspaceIdentityId;
    if (identityId === "env") {
      throw new ApiError(400, "invalid_identity", "Identity id 'env' is reserved");
    }
    const healthPort = normalizeHealthPort(body.healthPort);
    const requestHost = ctx.url.hostname;
    if (!endpointUrl) {
      throw new ApiError(400, "token_required", "Webhooks endpointUrl is required");
    }

    await requireApproval(ctx, {
      workspaceId: workspace.id,
      action: "opencodeRouter.webhooks.identity.upsert",
      summary: `Upsert Webhooks identity (${identityId})`,
      paths: [resolveOpenCodeRouterConfigPath()],
    });

    await persistOpenCodeRouterWebhooksIdentity({
      id: identityId,
      endpointUrl,
      ...(authHeader ? { authHeader } : {}),
      enabled,
      directory: workspace.path,
    });

    const port = healthPort ?? resolveOpenCodeRouterHealthPort();
    const apply = await tryPostOpenCodeRouterHealth(
      "/identities/webhooks",
      { id: identityId, endpointUrl, ...(authHeader ? { authHeader } : {}), enabled, directory: workspace.path },
      { port, requestHost, timeoutMs: 3_000 },
    );

    const response: Record<string, unknown> = {
      ok: true,
      persisted: true,
      applied: apply.applied,
      webhooks: { id: identityId, enabled },
    };

    if (apply.body && typeof apply.body === "object") {
      const record = apply.body as Record<string, unknown>;
      if (record.webhooks && typeof record.webhooks === "object") {
        response.webhooks = record.webhooks;
      }
    }

    if (!apply.applied) {
      response.applyError = apply.error ?? "OpenCodeRouter did not apply the update";
      if (typeof apply.status === "number") response.applyStatus = apply.status;
    }

    await recordAudit(workspace.path, {
      id: shortId(),
      workspaceId: workspace.id,
      actor: ctx.actor ?? { type: "remote" },
      action: "opencodeRouter.webhooks.identity.upsert",
      target: "opencodeRouter.webhooks",
      summary: `Upserted Webhooks identity (${identityId})`,
      timestamp: Date.now(),
    });

    return jsonResponse(response);
  });

  addRoute(routes, "DELETE", "/workspace/:id/opencode-router/identities/webhooks/:identityId", "client", async (ctx) => {
    ensureWritable(config);
    requireClientScope(ctx, "collaborator");
    const workspace = await resolveWorkspace(config, ctx.params.id);
    const workspaceIdentityId = normalizeOpenCodeRouterIdentityId(workspace.id);
    const requestedId = normalizeOpenCodeRouterIdentityId(ctx.params.identityId);
    if (requestedId && requestedId !== workspaceIdentityId) {
      throw new ApiError(
        400,
        "identity_mismatch",
        `Identity id is scoped to this workspace (${workspace.id}).`,
        { expected: workspaceIdentityId, received: requestedId },
      );
    }
    const identityId = workspaceIdentityId;
    if (identityId === "env") {
      throw new ApiError(400, "invalid_identity", "Identity id 'env' is reserved");
    }

    await requireApproval(ctx, {
      workspaceId: workspace.id,
      action: "opencodeRouter.webhooks.identity.delete",
      summary: `Delete Webhooks identity (${identityId})`,
      paths: [resolveOpenCodeRouterConfigPath()],
    });

    const deleted = await deleteOpenCodeRouterWebhooksIdentity(identityId);
    const healthPortParam = parseInteger(ctx.url.searchParams.get("healthPort") ?? undefined);
    const port = healthPortParam ?? resolveOpenCodeRouterHealthPort();
    const requestHost = ctx.url.hostname;
    const apply = await tryFetchOpenCodeRouterHealth(
      "DELETE",
      `/identities/webhooks/${encodeURIComponent(identityId)}`,
      {
        port,
        requestHost,
        timeoutMs: 3_000,
      },
    );

    const response: Record<string, unknown> = {
      ok: true,
      persisted: true,
      deleted,
      applied: apply.applied,
      webhooks: { id: identityId, deleted },
    };

    if (apply.body && typeof apply.body === "object") {
      const record = apply.body as Record<string, unknown>;
      if (record.webhooks && typeof record.webhooks === "object") {
        response.webhooks = record.webhooks;
      }
    }

    if (!apply.applied) {
      response.applyError = apply.error ?? "OpenCodeRouter did not apply the update";
      if (typeof apply.status === "number") response.applyStatus = apply.status;
    }

    await recordAudit(workspace.path, {
      id: shortId(),
      workspaceId: workspace.id,
      actor: ctx.actor ?? { type: "remote" },
      action: "opencodeRouter.webhooks.identity.delete",
      target: "opencodeRouter.webhooks",
      summary: `Deleted Webhooks identity (${identityId})`,
      timestamp: Date.now(),
    });

    return jsonResponse(response);
  });

  addRoute(routes, "GET", "/workspace/:id/opencode-router/identities/signal", "client", async (ctx) => {
    requireClientScope(ctx, "collaborator");
    const workspace = await resolveWorkspace(config, ctx.params.id);
    const workspaceIdentityId = normalizeOpenCodeRouterIdentityId(workspace.id);

    const healthPortParam = parseInteger(ctx.url.searchParams.get("healthPort") ?? undefined);
    const port = healthPortParam ?? resolveOpenCodeRouterHealthPort();
    const requestHost = ctx.url.hostname;

    const apply = await tryFetchOpenCodeRouterHealth("GET", "/identities/signal", {
      port,
      requestHost,
      timeoutMs: 2_000,
    });

    if (apply.applied && apply.body && typeof apply.body === "object") {
      const payload = apply.body as Record<string, unknown>;
      const rawItems = (payload as any).items;
      if (Array.isArray(rawItems)) {
        const items = rawItems
          .filter(
            (entry): entry is Record<string, unknown> => Boolean(entry && typeof entry === "object" && !Array.isArray(entry)),
          )
          .map((entry) => {
            const id = normalizeOpenCodeRouterIdentityId(entry.id);
            const enabled = entry.enabled === undefined ? true : entry.enabled === true || entry.enabled === "true";
            const running = entry.running === true || entry.running === "true";
            return { id, enabled, running };
          })
          .filter((item) => item.id === workspaceIdentityId);
        return jsonResponse({ ...payload, items });
      }
      return jsonResponse(payload);
    }

    const current = await readOpenCodeRouterConfigFile(resolveOpenCodeRouterConfigPath());
    const channels = ensurePlainObject(current.channels);
    const signal = ensurePlainObject(channels.signal);
    const accountsRaw = (signal as any).accounts;
    const accounts = Array.isArray(accountsRaw) ? (accountsRaw as unknown[]) : [];
    const items = accounts
      .filter((entry): entry is Record<string, unknown> => Boolean(entry && typeof entry === "object" && !Array.isArray(entry)))
      .map((entry) => {
        const id = normalizeOpenCodeRouterIdentityId(entry.id);
        const enabled = entry.enabled === undefined ? true : entry.enabled === true || entry.enabled === "true";
        return { id, enabled, running: false };
      })
      .filter((item) => item.id === workspaceIdentityId);
    return jsonResponse({ ok: true, items });
  });

  addRoute(routes, "POST", "/workspace/:id/opencode-router/identities/signal", "client", async (ctx) => {
    ensureWritable(config);
    requireClientScope(ctx, "collaborator");
    const workspace = await resolveWorkspace(config, ctx.params.id);
    const body = await readJsonBody(ctx.request);
    const endpointUrl = typeof body.endpointUrl === "string" ? body.endpointUrl.trim() : "";
    const number = typeof body.number === "string" ? body.number.trim() : "";
    const authToken = typeof body.authToken === "string" ? body.authToken.trim() : "";
    const enabled = body.enabled === undefined ? true : body.enabled === true || body.enabled === "true";
    const workspaceIdentityId = normalizeOpenCodeRouterIdentityId(workspace.id);
    const requestedId = typeof body.id === "string" ? normalizeOpenCodeRouterIdentityId(body.id) : "";
    if (requestedId && requestedId !== workspaceIdentityId) {
      throw new ApiError(
        400,
        "identity_mismatch",
        `Identity id is scoped to this workspace (${workspace.id}).`,
        { expected: workspaceIdentityId, received: requestedId },
      );
    }
    const identityId = workspaceIdentityId;
    if (identityId === "env") {
      throw new ApiError(400, "invalid_identity", "Identity id 'env' is reserved");
    }
    const healthPort = normalizeHealthPort(body.healthPort);
    const requestHost = ctx.url.hostname;
    if (!endpointUrl || !number) {
      throw new ApiError(400, "token_required", "Signal endpointUrl and number are required");
    }

    await requireApproval(ctx, {
      workspaceId: workspace.id,
      action: "opencodeRouter.signal.identity.upsert",
      summary: `Upsert Signal identity (${identityId})`,
      paths: [resolveOpenCodeRouterConfigPath()],
    });

    await persistOpenCodeRouterSignalIdentity({
      id: identityId,
      endpointUrl,
      number,
      ...(authToken ? { authToken } : {}),
      enabled,
      directory: workspace.path,
    });

    const port = healthPort ?? resolveOpenCodeRouterHealthPort();
    const apply = await tryPostOpenCodeRouterHealth(
      "/identities/signal",
      { id: identityId, endpointUrl, number, ...(authToken ? { authToken } : {}), enabled, directory: workspace.path },
      { port, requestHost, timeoutMs: 3_000 },
    );

    const response: Record<string, unknown> = {
      ok: true,
      persisted: true,
      applied: apply.applied,
      signal: { id: identityId, enabled },
    };

    if (apply.body && typeof apply.body === "object") {
      const record = apply.body as Record<string, unknown>;
      if (record.signal && typeof record.signal === "object") {
        response.signal = record.signal;
      }
    }

    if (!apply.applied) {
      response.applyError = apply.error ?? "OpenCodeRouter did not apply the update";
      if (typeof apply.status === "number") response.applyStatus = apply.status;
    }

    await recordAudit(workspace.path, {
      id: shortId(),
      workspaceId: workspace.id,
      actor: ctx.actor ?? { type: "remote" },
      action: "opencodeRouter.signal.identity.upsert",
      target: "opencodeRouter.signal",
      summary: `Upserted Signal identity (${identityId})`,
      timestamp: Date.now(),
    });

    return jsonResponse(response);
  });

  addRoute(routes, "DELETE", "/workspace/:id/opencode-router/identities/signal/:identityId", "client", async (ctx) => {
    ensureWritable(config);
    requireClientScope(ctx, "collaborator");
    const workspace = await resolveWorkspace(config, ctx.params.id);
    const workspaceIdentityId = normalizeOpenCodeRouterIdentityId(workspace.id);
    const requestedId = normalizeOpenCodeRouterIdentityId(ctx.params.identityId);
    if (requestedId && requestedId !== workspaceIdentityId) {
      throw new ApiError(
        400,
        "identity_mismatch",
        `Identity id is scoped to this workspace (${workspace.id}).`,
        { expected: workspaceIdentityId, received: requestedId },
      );
    }
    const identityId = workspaceIdentityId;
    if (identityId === "env") {
      throw new ApiError(400, "invalid_identity", "Identity id 'env' is reserved");
    }

    await requireApproval(ctx, {
      workspaceId: workspace.id,
      action: "opencodeRouter.signal.identity.delete",
      summary: `Delete Signal identity (${identityId})`,
      paths: [resolveOpenCodeRouterConfigPath()],
    });

    const deleted = await deleteOpenCodeRouterSignalIdentity(identityId);
    const healthPortParam = parseInteger(ctx.url.searchParams.get("healthPort") ?? undefined);
    const port = healthPortParam ?? resolveOpenCodeRouterHealthPort();
    const requestHost = ctx.url.hostname;
    const apply = await tryFetchOpenCodeRouterHealth(
      "DELETE",
      `/identities/signal/${encodeURIComponent(identityId)}`,
      {
        port,
        requestHost,
        timeoutMs: 3_000,
      },
    );

    const response: Record<string, unknown> = {
      ok: true,
      persisted: true,
      deleted,
      applied: apply.applied,
      signal: { id: identityId, deleted },
    };

    if (apply.body && typeof apply.body === "object") {
      const record = apply.body as Record<string, unknown>;
      if (record.signal && typeof record.signal === "object") {
        response.signal = record.signal;
      }
    }

    if (!apply.applied) {
      response.applyError = apply.error ?? "OpenCodeRouter did not apply the update";
      if (typeof apply.status === "number") response.applyStatus = apply.status;
    }

    await recordAudit(workspace.path, {
      id: shortId(),
      workspaceId: workspace.id,
      actor: ctx.actor ?? { type: "remote" },
      action: "opencodeRouter.signal.identity.delete",
      target: "opencodeRouter.signal",
      summary: `Deleted Signal identity (${identityId})`,
      timestamp: Date.now(),
    });

    return jsonResponse(response);
  });

  addRoute(routes, "GET", "/workspace/:id/opencode-router/identities/teams", "client", async (ctx) => {
    requireClientScope(ctx, "collaborator");
    const workspace = await resolveWorkspace(config, ctx.params.id);
    const workspaceIdentityId = normalizeOpenCodeRouterIdentityId(workspace.id);

    const healthPortParam = parseInteger(ctx.url.searchParams.get("healthPort") ?? undefined);
    const port = healthPortParam ?? resolveOpenCodeRouterHealthPort();
    const requestHost = ctx.url.hostname;

    const apply = await tryFetchOpenCodeRouterHealth("GET", "/identities/teams", {
      port,
      requestHost,
      timeoutMs: 2_000,
    });

    if (apply.applied && apply.body && typeof apply.body === "object") {
      const payload = apply.body as Record<string, unknown>;
      const rawItems = (payload as any).items;
      if (Array.isArray(rawItems)) {
        const items = rawItems
          .filter(
            (entry): entry is Record<string, unknown> => Boolean(entry && typeof entry === "object" && !Array.isArray(entry)),
          )
          .map((entry) => {
            const id = normalizeOpenCodeRouterIdentityId(entry.id);
            const enabled = entry.enabled === undefined ? true : entry.enabled === true || entry.enabled === "true";
            const running = entry.running === true || entry.running === "true";
            return { id, enabled, running };
          })
          .filter((item) => item.id === workspaceIdentityId);
        return jsonResponse({ ...payload, items });
      }
      return jsonResponse(payload);
    }

    const current = await readOpenCodeRouterConfigFile(resolveOpenCodeRouterConfigPath());
    const channels = ensurePlainObject(current.channels);
    const teams = ensurePlainObject(channels.teams);
    const accountsRaw = (teams as any).accounts;
    const accounts = Array.isArray(accountsRaw) ? (accountsRaw as unknown[]) : [];
    const items = accounts
      .filter((entry): entry is Record<string, unknown> => Boolean(entry && typeof entry === "object" && !Array.isArray(entry)))
      .map((entry) => {
        const id = normalizeOpenCodeRouterIdentityId(entry.id);
        const enabled = entry.enabled === undefined ? true : entry.enabled === true || entry.enabled === "true";
        return { id, enabled, running: false };
      })
      .filter((item) => item.id === workspaceIdentityId);
    return jsonResponse({ ok: true, items });
  });

  addRoute(routes, "POST", "/workspace/:id/opencode-router/identities/teams", "client", async (ctx) => {
    ensureWritable(config);
    requireClientScope(ctx, "collaborator");
    const workspace = await resolveWorkspace(config, ctx.params.id);
    const body = await readJsonBody(ctx.request);
    const webhookUrl = typeof body.webhookUrl === "string" ? body.webhookUrl.trim() : "";
    const enabled = body.enabled === undefined ? true : body.enabled === true || body.enabled === "true";
    const workspaceIdentityId = normalizeOpenCodeRouterIdentityId(workspace.id);
    const requestedId = typeof body.id === "string" ? normalizeOpenCodeRouterIdentityId(body.id) : "";
    if (requestedId && requestedId !== workspaceIdentityId) {
      throw new ApiError(
        400,
        "identity_mismatch",
        `Identity id is scoped to this workspace (${workspace.id}).`,
        { expected: workspaceIdentityId, received: requestedId },
      );
    }
    const identityId = workspaceIdentityId;
    if (identityId === "env") {
      throw new ApiError(400, "invalid_identity", "Identity id 'env' is reserved");
    }
    const healthPort = normalizeHealthPort(body.healthPort);
    const requestHost = ctx.url.hostname;
    if (!webhookUrl) {
      throw new ApiError(400, "token_required", "Teams webhookUrl is required");
    }

    await requireApproval(ctx, {
      workspaceId: workspace.id,
      action: "opencodeRouter.teams.identity.upsert",
      summary: `Upsert Teams identity (${identityId})`,
      paths: [resolveOpenCodeRouterConfigPath()],
    });

    await persistOpenCodeRouterTeamsIdentity({
      id: identityId,
      webhookUrl,
      enabled,
      directory: workspace.path,
    });

    const port = healthPort ?? resolveOpenCodeRouterHealthPort();
    const apply = await tryPostOpenCodeRouterHealth(
      "/identities/teams",
      { id: identityId, webhookUrl, enabled, directory: workspace.path },
      { port, requestHost, timeoutMs: 3_000 },
    );

    const response: Record<string, unknown> = {
      ok: true,
      persisted: true,
      applied: apply.applied,
      teams: { id: identityId, enabled },
    };

    if (apply.body && typeof apply.body === "object") {
      const record = apply.body as Record<string, unknown>;
      if (record.teams && typeof record.teams === "object") {
        response.teams = record.teams;
      }
    }

    if (!apply.applied) {
      response.applyError = apply.error ?? "OpenCodeRouter did not apply the update";
      if (typeof apply.status === "number") response.applyStatus = apply.status;
    }

    await recordAudit(workspace.path, {
      id: shortId(),
      workspaceId: workspace.id,
      actor: ctx.actor ?? { type: "remote" },
      action: "opencodeRouter.teams.identity.upsert",
      target: "opencodeRouter.teams",
      summary: `Upserted Teams identity (${identityId})`,
      timestamp: Date.now(),
    });

    return jsonResponse(response);
  });

  addRoute(routes, "DELETE", "/workspace/:id/opencode-router/identities/teams/:identityId", "client", async (ctx) => {
    ensureWritable(config);
    requireClientScope(ctx, "collaborator");
    const workspace = await resolveWorkspace(config, ctx.params.id);
    const workspaceIdentityId = normalizeOpenCodeRouterIdentityId(workspace.id);
    const requestedId = normalizeOpenCodeRouterIdentityId(ctx.params.identityId);
    if (requestedId && requestedId !== workspaceIdentityId) {
      throw new ApiError(
        400,
        "identity_mismatch",
        `Identity id is scoped to this workspace (${workspace.id}).`,
        { expected: workspaceIdentityId, received: requestedId },
      );
    }
    const identityId = workspaceIdentityId;
    if (identityId === "env") {
      throw new ApiError(400, "invalid_identity", "Identity id 'env' is reserved");
    }

    await requireApproval(ctx, {
      workspaceId: workspace.id,
      action: "opencodeRouter.teams.identity.delete",
      summary: `Delete Teams identity (${identityId})`,
      paths: [resolveOpenCodeRouterConfigPath()],
    });

    const deleted = await deleteOpenCodeRouterTeamsIdentity(identityId);
    const healthPortParam = parseInteger(ctx.url.searchParams.get("healthPort") ?? undefined);
    const port = healthPortParam ?? resolveOpenCodeRouterHealthPort();
    const requestHost = ctx.url.hostname;
    const apply = await tryFetchOpenCodeRouterHealth(
      "DELETE",
      `/identities/teams/${encodeURIComponent(identityId)}`,
      {
        port,
        requestHost,
        timeoutMs: 3_000,
      },
    );

    const response: Record<string, unknown> = {
      ok: true,
      persisted: true,
      deleted,
      applied: apply.applied,
      teams: { id: identityId, deleted },
    };

    if (apply.body && typeof apply.body === "object") {
      const record = apply.body as Record<string, unknown>;
      if (record.teams && typeof record.teams === "object") {
        response.teams = record.teams;
      }
    }

    if (!apply.applied) {
      response.applyError = apply.error ?? "OpenCodeRouter did not apply the update";
      if (typeof apply.status === "number") response.applyStatus = apply.status;
    }

    await recordAudit(workspace.path, {
      id: shortId(),
      workspaceId: workspace.id,
      actor: ctx.actor ?? { type: "remote" },
      action: "opencodeRouter.teams.identity.delete",
      target: "opencodeRouter.teams",
      summary: `Deleted Teams identity (${identityId})`,
      timestamp: Date.now(),
    });

    return jsonResponse(response);
  });

  addRoute(routes, "GET", "/workspace/:id/opencode-router/identities/mattermost", "client", async (ctx) => {
    requireClientScope(ctx, "collaborator");
    const workspace = await resolveWorkspace(config, ctx.params.id);
    const workspaceIdentityId = normalizeOpenCodeRouterIdentityId(workspace.id);

    const healthPortParam = parseInteger(ctx.url.searchParams.get("healthPort") ?? undefined);
    const port = healthPortParam ?? resolveOpenCodeRouterHealthPort();
    const requestHost = ctx.url.hostname;

    const apply = await tryFetchOpenCodeRouterHealth("GET", "/identities/mattermost", {
      port,
      requestHost,
      timeoutMs: 2_000,
    });

    if (apply.applied && apply.body && typeof apply.body === "object") {
      const payload = apply.body as Record<string, unknown>;
      const rawItems = (payload as any).items;
      if (Array.isArray(rawItems)) {
        const items = rawItems
          .filter(
            (entry): entry is Record<string, unknown> => Boolean(entry && typeof entry === "object" && !Array.isArray(entry)),
          )
          .map((entry) => {
            const id = normalizeOpenCodeRouterIdentityId(entry.id);
            const enabled = entry.enabled === undefined ? true : entry.enabled === true || entry.enabled === "true";
            const running = entry.running === true || entry.running === "true";
            return { id, enabled, running };
          })
          .filter((item) => item.id === workspaceIdentityId);
        return jsonResponse({ ...payload, items });
      }
      return jsonResponse(payload);
    }

    const current = await readOpenCodeRouterConfigFile(resolveOpenCodeRouterConfigPath());
    const channels = ensurePlainObject(current.channels);
    const mattermost = ensurePlainObject(channels.mattermost);
    const accountsRaw = (mattermost as any).accounts;
    const accounts = Array.isArray(accountsRaw) ? (accountsRaw as unknown[]) : [];
    const items = accounts
      .filter((entry): entry is Record<string, unknown> => Boolean(entry && typeof entry === "object" && !Array.isArray(entry)))
      .map((entry) => {
        const id = normalizeOpenCodeRouterIdentityId(entry.id);
        const enabled = entry.enabled === undefined ? true : entry.enabled === true || entry.enabled === "true";
        return { id, enabled, running: false };
      })
      .filter((item) => item.id === workspaceIdentityId);
    return jsonResponse({ ok: true, items });
  });

  addRoute(routes, "POST", "/workspace/:id/opencode-router/identities/mattermost", "client", async (ctx) => {
    ensureWritable(config);
    requireClientScope(ctx, "collaborator");
    const workspace = await resolveWorkspace(config, ctx.params.id);
    const body = await readJsonBody(ctx.request);
    const webhookUrl = typeof body.webhookUrl === "string" ? body.webhookUrl.trim() : "";
    const enabled = body.enabled === undefined ? true : body.enabled === true || body.enabled === "true";
    const workspaceIdentityId = normalizeOpenCodeRouterIdentityId(workspace.id);
    const requestedId = typeof body.id === "string" ? normalizeOpenCodeRouterIdentityId(body.id) : "";
    if (requestedId && requestedId !== workspaceIdentityId) {
      throw new ApiError(
        400,
        "identity_mismatch",
        `Identity id is scoped to this workspace (${workspace.id}).`,
        { expected: workspaceIdentityId, received: requestedId },
      );
    }
    const identityId = workspaceIdentityId;
    if (identityId === "env") {
      throw new ApiError(400, "invalid_identity", "Identity id 'env' is reserved");
    }
    const healthPort = normalizeHealthPort(body.healthPort);
    const requestHost = ctx.url.hostname;
    if (!webhookUrl) {
      throw new ApiError(400, "token_required", "Mattermost webhookUrl is required");
    }

    await requireApproval(ctx, {
      workspaceId: workspace.id,
      action: "opencodeRouter.mattermost.identity.upsert",
      summary: `Upsert Mattermost identity (${identityId})`,
      paths: [resolveOpenCodeRouterConfigPath()],
    });

    await persistOpenCodeRouterMattermostIdentity({
      id: identityId,
      webhookUrl,
      enabled,
      directory: workspace.path,
    });

    const port = healthPort ?? resolveOpenCodeRouterHealthPort();
    const apply = await tryPostOpenCodeRouterHealth(
      "/identities/mattermost",
      { id: identityId, webhookUrl, enabled, directory: workspace.path },
      { port, requestHost, timeoutMs: 3_000 },
    );

    const response: Record<string, unknown> = {
      ok: true,
      persisted: true,
      applied: apply.applied,
      mattermost: { id: identityId, enabled },
    };
    if (apply.body && typeof apply.body === "object") {
      const record = apply.body as Record<string, unknown>;
      if (record.mattermost && typeof record.mattermost === "object") {
        response.mattermost = record.mattermost;
      }
    }
    if (!apply.applied) {
      response.applyError = apply.error ?? "OpenCodeRouter did not apply the update";
      if (typeof apply.status === "number") response.applyStatus = apply.status;
    }
    await recordAudit(workspace.path, {
      id: shortId(),
      workspaceId: workspace.id,
      actor: ctx.actor ?? { type: "remote" },
      action: "opencodeRouter.mattermost.identity.upsert",
      target: "opencodeRouter.mattermost",
      summary: `Upserted Mattermost identity (${identityId})`,
      timestamp: Date.now(),
    });
    return jsonResponse(response);
  });

  addRoute(routes, "DELETE", "/workspace/:id/opencode-router/identities/mattermost/:identityId", "client", async (ctx) => {
    ensureWritable(config);
    requireClientScope(ctx, "collaborator");
    const workspace = await resolveWorkspace(config, ctx.params.id);
    const workspaceIdentityId = normalizeOpenCodeRouterIdentityId(workspace.id);
    const requestedId = normalizeOpenCodeRouterIdentityId(ctx.params.identityId);
    if (requestedId && requestedId !== workspaceIdentityId) {
      throw new ApiError(
        400,
        "identity_mismatch",
        `Identity id is scoped to this workspace (${workspace.id}).`,
        { expected: workspaceIdentityId, received: requestedId },
      );
    }
    const identityId = workspaceIdentityId;
    if (identityId === "env") {
      throw new ApiError(400, "invalid_identity", "Identity id 'env' is reserved");
    }
    await requireApproval(ctx, {
      workspaceId: workspace.id,
      action: "opencodeRouter.mattermost.identity.delete",
      summary: `Delete Mattermost identity (${identityId})`,
      paths: [resolveOpenCodeRouterConfigPath()],
    });

    const deleted = await deleteOpenCodeRouterMattermostIdentity(identityId);
    const healthPortParam = parseInteger(ctx.url.searchParams.get("healthPort") ?? undefined);
    const port = healthPortParam ?? resolveOpenCodeRouterHealthPort();
    const requestHost = ctx.url.hostname;
    const apply = await tryFetchOpenCodeRouterHealth(
      "DELETE",
      `/identities/mattermost/${encodeURIComponent(identityId)}`,
      { port, requestHost, timeoutMs: 3_000 },
    );
    const response: Record<string, unknown> = {
      ok: true,
      persisted: true,
      deleted,
      applied: apply.applied,
      mattermost: { id: identityId, deleted },
    };
    if (apply.body && typeof apply.body === "object") {
      const record = apply.body as Record<string, unknown>;
      if (record.mattermost && typeof record.mattermost === "object") {
        response.mattermost = record.mattermost;
      }
    }
    if (!apply.applied) {
      response.applyError = apply.error ?? "OpenCodeRouter did not apply the update";
      if (typeof apply.status === "number") response.applyStatus = apply.status;
    }
    await recordAudit(workspace.path, {
      id: shortId(),
      workspaceId: workspace.id,
      actor: ctx.actor ?? { type: "remote" },
      action: "opencodeRouter.mattermost.identity.delete",
      target: "opencodeRouter.mattermost",
      summary: `Deleted Mattermost identity (${identityId})`,
      timestamp: Date.now(),
    });
    return jsonResponse(response);
  });

  addRoute(routes, "GET", "/workspace/:id/opencode-router/identities/googlechat", "client", async (ctx) => {
    requireClientScope(ctx, "collaborator");
    const workspace = await resolveWorkspace(config, ctx.params.id);
    const workspaceIdentityId = normalizeOpenCodeRouterIdentityId(workspace.id);
    const healthPortParam = parseInteger(ctx.url.searchParams.get("healthPort") ?? undefined);
    const port = healthPortParam ?? resolveOpenCodeRouterHealthPort();
    const requestHost = ctx.url.hostname;
    const apply = await tryFetchOpenCodeRouterHealth("GET", "/identities/googlechat", { port, requestHost, timeoutMs: 2_000 });
    if (apply.applied && apply.body && typeof apply.body === "object") {
      const payload = apply.body as Record<string, unknown>;
      const rawItems = (payload as any).items;
      if (Array.isArray(rawItems)) {
        const items = rawItems
          .filter((entry): entry is Record<string, unknown> => Boolean(entry && typeof entry === "object" && !Array.isArray(entry)))
          .map((entry) => ({
            id: normalizeOpenCodeRouterIdentityId(entry.id),
            enabled: entry.enabled === undefined ? true : entry.enabled === true || entry.enabled === "true",
            running: entry.running === true || entry.running === "true",
          }))
          .filter((item) => item.id === workspaceIdentityId);
        return jsonResponse({ ...payload, items });
      }
      return jsonResponse(payload);
    }
    const current = await readOpenCodeRouterConfigFile(resolveOpenCodeRouterConfigPath());
    const channels = ensurePlainObject(current.channels);
    const googlechat = ensurePlainObject(channels.googlechat);
    const accountsRaw = (googlechat as any).accounts;
    const accounts = Array.isArray(accountsRaw) ? (accountsRaw as unknown[]) : [];
    const items = accounts
      .filter((entry): entry is Record<string, unknown> => Boolean(entry && typeof entry === "object" && !Array.isArray(entry)))
      .map((entry) => ({
        id: normalizeOpenCodeRouterIdentityId(entry.id),
        enabled: entry.enabled === undefined ? true : entry.enabled === true || entry.enabled === "true",
        running: false,
      }))
      .filter((item) => item.id === workspaceIdentityId);
    return jsonResponse({ ok: true, items });
  });

  addRoute(routes, "POST", "/workspace/:id/opencode-router/identities/googlechat", "client", async (ctx) => {
    ensureWritable(config);
    requireClientScope(ctx, "collaborator");
    const workspace = await resolveWorkspace(config, ctx.params.id);
    const body = await readJsonBody(ctx.request);
    const webhookUrl = typeof body.webhookUrl === "string" ? body.webhookUrl.trim() : "";
    const enabled = body.enabled === undefined ? true : body.enabled === true || body.enabled === "true";
    const workspaceIdentityId = normalizeOpenCodeRouterIdentityId(workspace.id);
    const requestedId = typeof body.id === "string" ? normalizeOpenCodeRouterIdentityId(body.id) : "";
    if (requestedId && requestedId !== workspaceIdentityId) {
      throw new ApiError(400, "identity_mismatch", `Identity id is scoped to this workspace (${workspace.id}).`, {
        expected: workspaceIdentityId,
        received: requestedId,
      });
    }
    const identityId = workspaceIdentityId;
    if (identityId === "env") throw new ApiError(400, "invalid_identity", "Identity id 'env' is reserved");
    const healthPort = normalizeHealthPort(body.healthPort);
    const requestHost = ctx.url.hostname;
    if (!webhookUrl) throw new ApiError(400, "token_required", "Google Chat webhookUrl is required");
    await requireApproval(ctx, {
      workspaceId: workspace.id,
      action: "opencodeRouter.googlechat.identity.upsert",
      summary: `Upsert Google Chat identity (${identityId})`,
      paths: [resolveOpenCodeRouterConfigPath()],
    });
    await persistOpenCodeRouterGoogleChatIdentity({ id: identityId, webhookUrl, enabled, directory: workspace.path });
    const port = healthPort ?? resolveOpenCodeRouterHealthPort();
    const apply = await tryPostOpenCodeRouterHealth(
      "/identities/googlechat",
      { id: identityId, webhookUrl, enabled, directory: workspace.path },
      { port, requestHost, timeoutMs: 3_000 },
    );
    const response: Record<string, unknown> = { ok: true, persisted: true, applied: apply.applied, googlechat: { id: identityId, enabled } };
    if (apply.body && typeof apply.body === "object") {
      const record = apply.body as Record<string, unknown>;
      if (record.googlechat && typeof record.googlechat === "object") response.googlechat = record.googlechat;
    }
    if (!apply.applied) {
      response.applyError = apply.error ?? "OpenCodeRouter did not apply the update";
      if (typeof apply.status === "number") response.applyStatus = apply.status;
    }
    await recordAudit(workspace.path, {
      id: shortId(),
      workspaceId: workspace.id,
      actor: ctx.actor ?? { type: "remote" },
      action: "opencodeRouter.googlechat.identity.upsert",
      target: "opencodeRouter.googlechat",
      summary: `Upserted Google Chat identity (${identityId})`,
      timestamp: Date.now(),
    });
    return jsonResponse(response);
  });

  addRoute(routes, "DELETE", "/workspace/:id/opencode-router/identities/googlechat/:identityId", "client", async (ctx) => {
    ensureWritable(config);
    requireClientScope(ctx, "collaborator");
    const workspace = await resolveWorkspace(config, ctx.params.id);
    const workspaceIdentityId = normalizeOpenCodeRouterIdentityId(workspace.id);
    const requestedId = normalizeOpenCodeRouterIdentityId(ctx.params.identityId);
    if (requestedId && requestedId !== workspaceIdentityId) {
      throw new ApiError(400, "identity_mismatch", `Identity id is scoped to this workspace (${workspace.id}).`, {
        expected: workspaceIdentityId,
        received: requestedId,
      });
    }
    const identityId = workspaceIdentityId;
    if (identityId === "env") throw new ApiError(400, "invalid_identity", "Identity id 'env' is reserved");
    await requireApproval(ctx, {
      workspaceId: workspace.id,
      action: "opencodeRouter.googlechat.identity.delete",
      summary: `Delete Google Chat identity (${identityId})`,
      paths: [resolveOpenCodeRouterConfigPath()],
    });
    const deleted = await deleteOpenCodeRouterGoogleChatIdentity(identityId);
    const healthPortParam = parseInteger(ctx.url.searchParams.get("healthPort") ?? undefined);
    const port = healthPortParam ?? resolveOpenCodeRouterHealthPort();
    const requestHost = ctx.url.hostname;
    const apply = await tryFetchOpenCodeRouterHealth("DELETE", `/identities/googlechat/${encodeURIComponent(identityId)}`, {
      port,
      requestHost,
      timeoutMs: 3_000,
    });
    const response: Record<string, unknown> = { ok: true, persisted: true, deleted, applied: apply.applied, googlechat: { id: identityId, deleted } };
    if (apply.body && typeof apply.body === "object") {
      const record = apply.body as Record<string, unknown>;
      if (record.googlechat && typeof record.googlechat === "object") response.googlechat = record.googlechat;
    }
    if (!apply.applied) {
      response.applyError = apply.error ?? "OpenCodeRouter did not apply the update";
      if (typeof apply.status === "number") response.applyStatus = apply.status;
    }
    await recordAudit(workspace.path, {
      id: shortId(),
      workspaceId: workspace.id,
      actor: ctx.actor ?? { type: "remote" },
      action: "opencodeRouter.googlechat.identity.delete",
      target: "opencodeRouter.googlechat",
      summary: `Deleted Google Chat identity (${identityId})`,
      timestamp: Date.now(),
    });
    return jsonResponse(response);
  });

  addRoute(routes, "GET", "/workspace/:id/opencode-router/identities/webex", "client", async (ctx) => {
    requireClientScope(ctx, "collaborator");
    const workspace = await resolveWorkspace(config, ctx.params.id);
    const workspaceIdentityId = normalizeOpenCodeRouterIdentityId(workspace.id);
    const healthPortParam = parseInteger(ctx.url.searchParams.get("healthPort") ?? undefined);
    const port = healthPortParam ?? resolveOpenCodeRouterHealthPort();
    const requestHost = ctx.url.hostname;
    const apply = await tryFetchOpenCodeRouterHealth("GET", "/identities/webex", { port, requestHost, timeoutMs: 2_000 });
    if (apply.applied && apply.body && typeof apply.body === "object") {
      const payload = apply.body as Record<string, unknown>;
      const rawItems = (payload as any).items;
      if (Array.isArray(rawItems)) {
        const items = rawItems
          .filter((entry): entry is Record<string, unknown> => Boolean(entry && typeof entry === "object" && !Array.isArray(entry)))
          .map((entry) => ({
            id: normalizeOpenCodeRouterIdentityId(entry.id),
            enabled: entry.enabled === undefined ? true : entry.enabled === true || entry.enabled === "true",
            running: entry.running === true || entry.running === "true",
          }))
          .filter((item) => item.id === workspaceIdentityId);
        return jsonResponse({ ...payload, items });
      }
      return jsonResponse(payload);
    }
    const current = await readOpenCodeRouterConfigFile(resolveOpenCodeRouterConfigPath());
    const channels = ensurePlainObject(current.channels);
    const webex = ensurePlainObject(channels.webex);
    const accountsRaw = (webex as any).accounts;
    const accounts = Array.isArray(accountsRaw) ? (accountsRaw as unknown[]) : [];
    const items = accounts
      .filter((entry): entry is Record<string, unknown> => Boolean(entry && typeof entry === "object" && !Array.isArray(entry)))
      .map((entry) => ({
        id: normalizeOpenCodeRouterIdentityId(entry.id),
        enabled: entry.enabled === undefined ? true : entry.enabled === true || entry.enabled === "true",
        running: false,
      }))
      .filter((item) => item.id === workspaceIdentityId);
    return jsonResponse({ ok: true, items });
  });

  addRoute(routes, "POST", "/workspace/:id/opencode-router/identities/webex", "client", async (ctx) => {
    ensureWritable(config);
    requireClientScope(ctx, "collaborator");
    const workspace = await resolveWorkspace(config, ctx.params.id);
    const body = await readJsonBody(ctx.request);
    const webhookUrl = typeof body.webhookUrl === "string" ? body.webhookUrl.trim() : "";
    const enabled = body.enabled === undefined ? true : body.enabled === true || body.enabled === "true";
    const workspaceIdentityId = normalizeOpenCodeRouterIdentityId(workspace.id);
    const requestedId = typeof body.id === "string" ? normalizeOpenCodeRouterIdentityId(body.id) : "";
    if (requestedId && requestedId !== workspaceIdentityId) {
      throw new ApiError(400, "identity_mismatch", `Identity id is scoped to this workspace (${workspace.id}).`, {
        expected: workspaceIdentityId,
        received: requestedId,
      });
    }
    const identityId = workspaceIdentityId;
    if (identityId === "env") throw new ApiError(400, "invalid_identity", "Identity id 'env' is reserved");
    const healthPort = normalizeHealthPort(body.healthPort);
    const requestHost = ctx.url.hostname;
    if (!webhookUrl) throw new ApiError(400, "token_required", "Webex webhookUrl is required");
    await requireApproval(ctx, {
      workspaceId: workspace.id,
      action: "opencodeRouter.webex.identity.upsert",
      summary: `Upsert Webex identity (${identityId})`,
      paths: [resolveOpenCodeRouterConfigPath()],
    });
    await persistOpenCodeRouterWebexIdentity({ id: identityId, webhookUrl, enabled, directory: workspace.path });
    const port = healthPort ?? resolveOpenCodeRouterHealthPort();
    const apply = await tryPostOpenCodeRouterHealth(
      "/identities/webex",
      { id: identityId, webhookUrl, enabled, directory: workspace.path },
      { port, requestHost, timeoutMs: 3_000 },
    );
    const response: Record<string, unknown> = { ok: true, persisted: true, applied: apply.applied, webex: { id: identityId, enabled } };
    if (apply.body && typeof apply.body === "object") {
      const record = apply.body as Record<string, unknown>;
      if (record.webex && typeof record.webex === "object") response.webex = record.webex;
    }
    if (!apply.applied) {
      response.applyError = apply.error ?? "OpenCodeRouter did not apply the update";
      if (typeof apply.status === "number") response.applyStatus = apply.status;
    }
    await recordAudit(workspace.path, {
      id: shortId(),
      workspaceId: workspace.id,
      actor: ctx.actor ?? { type: "remote" },
      action: "opencodeRouter.webex.identity.upsert",
      target: "opencodeRouter.webex",
      summary: `Upserted Webex identity (${identityId})`,
      timestamp: Date.now(),
    });
    return jsonResponse(response);
  });

  addRoute(routes, "DELETE", "/workspace/:id/opencode-router/identities/webex/:identityId", "client", async (ctx) => {
    ensureWritable(config);
    requireClientScope(ctx, "collaborator");
    const workspace = await resolveWorkspace(config, ctx.params.id);
    const workspaceIdentityId = normalizeOpenCodeRouterIdentityId(workspace.id);
    const requestedId = normalizeOpenCodeRouterIdentityId(ctx.params.identityId);
    if (requestedId && requestedId !== workspaceIdentityId) {
      throw new ApiError(400, "identity_mismatch", `Identity id is scoped to this workspace (${workspace.id}).`, {
        expected: workspaceIdentityId,
        received: requestedId,
      });
    }
    const identityId = workspaceIdentityId;
    if (identityId === "env") throw new ApiError(400, "invalid_identity", "Identity id 'env' is reserved");
    await requireApproval(ctx, {
      workspaceId: workspace.id,
      action: "opencodeRouter.webex.identity.delete",
      summary: `Delete Webex identity (${identityId})`,
      paths: [resolveOpenCodeRouterConfigPath()],
    });
    const deleted = await deleteOpenCodeRouterWebexIdentity(identityId);
    const healthPortParam = parseInteger(ctx.url.searchParams.get("healthPort") ?? undefined);
    const port = healthPortParam ?? resolveOpenCodeRouterHealthPort();
    const requestHost = ctx.url.hostname;
    const apply = await tryFetchOpenCodeRouterHealth("DELETE", `/identities/webex/${encodeURIComponent(identityId)}`, {
      port,
      requestHost,
      timeoutMs: 3_000,
    });
    const response: Record<string, unknown> = { ok: true, persisted: true, deleted, applied: apply.applied, webex: { id: identityId, deleted } };
    if (apply.body && typeof apply.body === "object") {
      const record = apply.body as Record<string, unknown>;
      if (record.webex && typeof record.webex === "object") response.webex = record.webex;
    }
    if (!apply.applied) {
      response.applyError = apply.error ?? "OpenCodeRouter did not apply the update";
      if (typeof apply.status === "number") response.applyStatus = apply.status;
    }
    await recordAudit(workspace.path, {
      id: shortId(),
      workspaceId: workspace.id,
      actor: ctx.actor ?? { type: "remote" },
      action: "opencodeRouter.webex.identity.delete",
      target: "opencodeRouter.webex",
      summary: `Deleted Webex identity (${identityId})`,
      timestamp: Date.now(),
    });
    return jsonResponse(response);
  });

  addRoute(routes, "GET", "/workspace/:id/opencode-router/identities/feishu", "client", async (ctx) => {
    requireClientScope(ctx, "collaborator");
    const workspace = await resolveWorkspace(config, ctx.params.id);
    const workspaceIdentityId = normalizeOpenCodeRouterIdentityId(workspace.id);
    const healthPortParam = parseInteger(ctx.url.searchParams.get("healthPort") ?? undefined);
    const port = healthPortParam ?? resolveOpenCodeRouterHealthPort();
    const requestHost = ctx.url.hostname;
    const apply = await tryFetchOpenCodeRouterHealth("GET", "/identities/feishu", { port, requestHost, timeoutMs: 2_000 });
    if (apply.applied && apply.body && typeof apply.body === "object") {
      const payload = apply.body as Record<string, unknown>;
      const rawItems = (payload as any).items;
      if (Array.isArray(rawItems)) {
        const items = rawItems
          .filter((entry): entry is Record<string, unknown> => Boolean(entry && typeof entry === "object" && !Array.isArray(entry)))
          .map((entry) => ({
            id: normalizeOpenCodeRouterIdentityId(entry.id),
            enabled: entry.enabled === undefined ? true : entry.enabled === true || entry.enabled === "true",
            running: entry.running === true || entry.running === "true",
          }))
          .filter((item) => item.id === workspaceIdentityId);
        return jsonResponse({ ...payload, items });
      }
      return jsonResponse(payload);
    }
    const current = await readOpenCodeRouterConfigFile(resolveOpenCodeRouterConfigPath());
    const channels = ensurePlainObject(current.channels);
    const feishu = ensurePlainObject(channels.feishu);
    const accountsRaw = (feishu as any).accounts;
    const accounts = Array.isArray(accountsRaw) ? (accountsRaw as unknown[]) : [];
    const items = accounts
      .filter((entry): entry is Record<string, unknown> => Boolean(entry && typeof entry === "object" && !Array.isArray(entry)))
      .map((entry) => ({
        id: normalizeOpenCodeRouterIdentityId(entry.id),
        enabled: entry.enabled === undefined ? true : entry.enabled === true || entry.enabled === "true",
        running: false,
      }))
      .filter((item) => item.id === workspaceIdentityId);
    return jsonResponse({ ok: true, items });
  });

  addRoute(routes, "POST", "/workspace/:id/opencode-router/identities/feishu", "client", async (ctx) => {
    ensureWritable(config);
    requireClientScope(ctx, "collaborator");
    const workspace = await resolveWorkspace(config, ctx.params.id);
    const body = await readJsonBody(ctx.request);
    const webhookUrl = typeof body.webhookUrl === "string" ? body.webhookUrl.trim() : "";
    const enabled = body.enabled === undefined ? true : body.enabled === true || body.enabled === "true";
    const workspaceIdentityId = normalizeOpenCodeRouterIdentityId(workspace.id);
    const requestedId = typeof body.id === "string" ? normalizeOpenCodeRouterIdentityId(body.id) : "";
    if (requestedId && requestedId !== workspaceIdentityId) {
      throw new ApiError(400, "identity_mismatch", `Identity id is scoped to this workspace (${workspace.id}).`, {
        expected: workspaceIdentityId,
        received: requestedId,
      });
    }
    const identityId = workspaceIdentityId;
    if (identityId === "env") throw new ApiError(400, "invalid_identity", "Identity id 'env' is reserved");
    const healthPort = normalizeHealthPort(body.healthPort);
    const requestHost = ctx.url.hostname;
    if (!webhookUrl) throw new ApiError(400, "token_required", "Feishu webhookUrl is required");
    await requireApproval(ctx, {
      workspaceId: workspace.id,
      action: "opencodeRouter.feishu.identity.upsert",
      summary: `Upsert Feishu identity (${identityId})`,
      paths: [resolveOpenCodeRouterConfigPath()],
    });
    await persistOpenCodeRouterFeishuIdentity({ id: identityId, webhookUrl, enabled, directory: workspace.path });
    const port = healthPort ?? resolveOpenCodeRouterHealthPort();
    const apply = await tryPostOpenCodeRouterHealth(
      "/identities/feishu",
      { id: identityId, webhookUrl, enabled, directory: workspace.path },
      { port, requestHost, timeoutMs: 3_000 },
    );
    const response: Record<string, unknown> = { ok: true, persisted: true, applied: apply.applied, feishu: { id: identityId, enabled } };
    if (apply.body && typeof apply.body === "object") {
      const record = apply.body as Record<string, unknown>;
      if (record.feishu && typeof record.feishu === "object") response.feishu = record.feishu;
    }
    if (!apply.applied) {
      response.applyError = apply.error ?? "OpenCodeRouter did not apply the update";
      if (typeof apply.status === "number") response.applyStatus = apply.status;
    }
    await recordAudit(workspace.path, {
      id: shortId(),
      workspaceId: workspace.id,
      actor: ctx.actor ?? { type: "remote" },
      action: "opencodeRouter.feishu.identity.upsert",
      target: "opencodeRouter.feishu",
      summary: `Upserted Feishu identity (${identityId})`,
      timestamp: Date.now(),
    });
    return jsonResponse(response);
  });

  addRoute(routes, "DELETE", "/workspace/:id/opencode-router/identities/feishu/:identityId", "client", async (ctx) => {
    ensureWritable(config);
    requireClientScope(ctx, "collaborator");
    const workspace = await resolveWorkspace(config, ctx.params.id);
    const workspaceIdentityId = normalizeOpenCodeRouterIdentityId(workspace.id);
    const requestedId = normalizeOpenCodeRouterIdentityId(ctx.params.identityId);
    if (requestedId && requestedId !== workspaceIdentityId) {
      throw new ApiError(400, "identity_mismatch", `Identity id is scoped to this workspace (${workspace.id}).`, {
        expected: workspaceIdentityId,
        received: requestedId,
      });
    }
    const identityId = workspaceIdentityId;
    if (identityId === "env") throw new ApiError(400, "invalid_identity", "Identity id 'env' is reserved");
    await requireApproval(ctx, {
      workspaceId: workspace.id,
      action: "opencodeRouter.feishu.identity.delete",
      summary: `Delete Feishu identity (${identityId})`,
      paths: [resolveOpenCodeRouterConfigPath()],
    });
    const deleted = await deleteOpenCodeRouterFeishuIdentity(identityId);
    const healthPortParam = parseInteger(ctx.url.searchParams.get("healthPort") ?? undefined);
    const port = healthPortParam ?? resolveOpenCodeRouterHealthPort();
    const requestHost = ctx.url.hostname;
    const apply = await tryFetchOpenCodeRouterHealth("DELETE", `/identities/feishu/${encodeURIComponent(identityId)}`, {
      port,
      requestHost,
      timeoutMs: 3_000,
    });
    const response: Record<string, unknown> = { ok: true, persisted: true, deleted, applied: apply.applied, feishu: { id: identityId, deleted } };
    if (apply.body && typeof apply.body === "object") {
      const record = apply.body as Record<string, unknown>;
      if (record.feishu && typeof record.feishu === "object") response.feishu = record.feishu;
    }
    if (!apply.applied) {
      response.applyError = apply.error ?? "OpenCodeRouter did not apply the update";
      if (typeof apply.status === "number") response.applyStatus = apply.status;
    }
    await recordAudit(workspace.path, {
      id: shortId(),
      workspaceId: workspace.id,
      actor: ctx.actor ?? { type: "remote" },
      action: "opencodeRouter.feishu.identity.delete",
      target: "opencodeRouter.feishu",
      summary: `Deleted Feishu identity (${identityId})`,
      timestamp: Date.now(),
    });
    return jsonResponse(response);
  });

  addRoute(routes, "GET", "/workspace/:id/opencode-router/identities/zulip", "client", async (ctx) => {
    requireClientScope(ctx, "collaborator");
    const workspace = await resolveWorkspace(config, ctx.params.id);
    const workspaceIdentityId = normalizeOpenCodeRouterIdentityId(workspace.id);
    const healthPortParam = parseInteger(ctx.url.searchParams.get("healthPort") ?? undefined);
    const port = healthPortParam ?? resolveOpenCodeRouterHealthPort();
    const requestHost = ctx.url.hostname;
    const apply = await tryFetchOpenCodeRouterHealth("GET", "/identities/zulip", { port, requestHost, timeoutMs: 2_000 });
    if (apply.applied && apply.body && typeof apply.body === "object") {
      const payload = apply.body as Record<string, unknown>;
      const rawItems = (payload as any).items;
      if (Array.isArray(rawItems)) {
        const items = rawItems
          .filter((entry): entry is Record<string, unknown> => Boolean(entry && typeof entry === "object" && !Array.isArray(entry)))
          .map((entry) => ({
            id: normalizeOpenCodeRouterIdentityId(entry.id),
            enabled: entry.enabled === undefined ? true : entry.enabled === true || entry.enabled === "true",
            running: entry.running === true || entry.running === "true",
          }))
          .filter((item) => item.id === workspaceIdentityId);
        return jsonResponse({ ...payload, items });
      }
      return jsonResponse(payload);
    }
    const current = await readOpenCodeRouterConfigFile(resolveOpenCodeRouterConfigPath());
    const channels = ensurePlainObject(current.channels);
    const zulip = ensurePlainObject(channels.zulip);
    const accountsRaw = (zulip as any).accounts;
    const accounts = Array.isArray(accountsRaw) ? (accountsRaw as unknown[]) : [];
    const items = accounts
      .filter((entry): entry is Record<string, unknown> => Boolean(entry && typeof entry === "object" && !Array.isArray(entry)))
      .map((entry) => ({
        id: normalizeOpenCodeRouterIdentityId(entry.id),
        enabled: entry.enabled === undefined ? true : entry.enabled === true || entry.enabled === "true",
        running: false,
      }))
      .filter((item) => item.id === workspaceIdentityId);
    return jsonResponse({ ok: true, items });
  });

  addRoute(routes, "POST", "/workspace/:id/opencode-router/identities/zulip", "client", async (ctx) => {
    ensureWritable(config);
    requireClientScope(ctx, "collaborator");
    const workspace = await resolveWorkspace(config, ctx.params.id);
    const body = await readJsonBody(ctx.request);
    const webhookUrl = typeof body.webhookUrl === "string" ? body.webhookUrl.trim() : "";
    const enabled = body.enabled === undefined ? true : body.enabled === true || body.enabled === "true";
    const workspaceIdentityId = normalizeOpenCodeRouterIdentityId(workspace.id);
    const requestedId = typeof body.id === "string" ? normalizeOpenCodeRouterIdentityId(body.id) : "";
    if (requestedId && requestedId !== workspaceIdentityId) {
      throw new ApiError(400, "identity_mismatch", `Identity id is scoped to this workspace (${workspace.id}).`, {
        expected: workspaceIdentityId,
        received: requestedId,
      });
    }
    const identityId = workspaceIdentityId;
    if (identityId === "env") throw new ApiError(400, "invalid_identity", "Identity id 'env' is reserved");
    const healthPort = normalizeHealthPort(body.healthPort);
    const requestHost = ctx.url.hostname;
    if (!webhookUrl) throw new ApiError(400, "token_required", "Zulip webhookUrl is required");
    await requireApproval(ctx, {
      workspaceId: workspace.id,
      action: "opencodeRouter.zulip.identity.upsert",
      summary: `Upsert Zulip identity (${identityId})`,
      paths: [resolveOpenCodeRouterConfigPath()],
    });
    await persistOpenCodeRouterZulipIdentity({ id: identityId, webhookUrl, enabled, directory: workspace.path });
    const port = healthPort ?? resolveOpenCodeRouterHealthPort();
    const apply = await tryPostOpenCodeRouterHealth(
      "/identities/zulip",
      { id: identityId, webhookUrl, enabled, directory: workspace.path },
      { port, requestHost, timeoutMs: 3_000 },
    );
    const response: Record<string, unknown> = { ok: true, persisted: true, applied: apply.applied, zulip: { id: identityId, enabled } };
    if (apply.body && typeof apply.body === "object") {
      const record = apply.body as Record<string, unknown>;
      if (record.zulip && typeof record.zulip === "object") response.zulip = record.zulip;
    }
    if (!apply.applied) {
      response.applyError = apply.error ?? "OpenCodeRouter did not apply the update";
      if (typeof apply.status === "number") response.applyStatus = apply.status;
    }
    await recordAudit(workspace.path, {
      id: shortId(),
      workspaceId: workspace.id,
      actor: ctx.actor ?? { type: "remote" },
      action: "opencodeRouter.zulip.identity.upsert",
      target: "opencodeRouter.zulip",
      summary: `Upserted Zulip identity (${identityId})`,
      timestamp: Date.now(),
    });
    return jsonResponse(response);
  });

  addRoute(routes, "DELETE", "/workspace/:id/opencode-router/identities/zulip/:identityId", "client", async (ctx) => {
    ensureWritable(config);
    requireClientScope(ctx, "collaborator");
    const workspace = await resolveWorkspace(config, ctx.params.id);
    const workspaceIdentityId = normalizeOpenCodeRouterIdentityId(workspace.id);
    const requestedId = normalizeOpenCodeRouterIdentityId(ctx.params.identityId);
    if (requestedId && requestedId !== workspaceIdentityId) {
      throw new ApiError(400, "identity_mismatch", `Identity id is scoped to this workspace (${workspace.id}).`, {
        expected: workspaceIdentityId,
        received: requestedId,
      });
    }
    const identityId = workspaceIdentityId;
    if (identityId === "env") throw new ApiError(400, "invalid_identity", "Identity id 'env' is reserved");
    await requireApproval(ctx, {
      workspaceId: workspace.id,
      action: "opencodeRouter.zulip.identity.delete",
      summary: `Delete Zulip identity (${identityId})`,
      paths: [resolveOpenCodeRouterConfigPath()],
    });
    const deleted = await deleteOpenCodeRouterZulipIdentity(identityId);
    const healthPortParam = parseInteger(ctx.url.searchParams.get("healthPort") ?? undefined);
    const port = healthPortParam ?? resolveOpenCodeRouterHealthPort();
    const requestHost = ctx.url.hostname;
    const apply = await tryFetchOpenCodeRouterHealth("DELETE", `/identities/zulip/${encodeURIComponent(identityId)}`, {
      port,
      requestHost,
      timeoutMs: 3_000,
    });
    const response: Record<string, unknown> = { ok: true, persisted: true, deleted, applied: apply.applied, zulip: { id: identityId, deleted } };
    if (apply.body && typeof apply.body === "object") {
      const record = apply.body as Record<string, unknown>;
      if (record.zulip && typeof record.zulip === "object") response.zulip = record.zulip;
    }
    if (!apply.applied) {
      response.applyError = apply.error ?? "OpenCodeRouter did not apply the update";
      if (typeof apply.status === "number") response.applyStatus = apply.status;
    }
    await recordAudit(workspace.path, {
      id: shortId(),
      workspaceId: workspace.id,
      actor: ctx.actor ?? { type: "remote" },
      action: "opencodeRouter.zulip.identity.delete",
      target: "opencodeRouter.zulip",
      summary: `Deleted Zulip identity (${identityId})`,
      timestamp: Date.now(),
    });
    return jsonResponse(response);
  });

  addRoute(routes, "GET", "/workspace/:id/opencode-router/identities/line", "client", async (ctx) => {
    requireClientScope(ctx, "collaborator");
    const workspace = await resolveWorkspace(config, ctx.params.id);
    const workspaceIdentityId = normalizeOpenCodeRouterIdentityId(workspace.id);
    const healthPortParam = parseInteger(ctx.url.searchParams.get("healthPort") ?? undefined);
    const port = healthPortParam ?? resolveOpenCodeRouterHealthPort();
    const requestHost = ctx.url.hostname;
    const apply = await tryFetchOpenCodeRouterHealth("GET", "/identities/line", { port, requestHost, timeoutMs: 2_000 });
    if (apply.applied && apply.body && typeof apply.body === "object") {
      const payload = apply.body as Record<string, unknown>;
      const rawItems = (payload as any).items;
      if (Array.isArray(rawItems)) {
        const items = rawItems
          .filter((entry): entry is Record<string, unknown> => Boolean(entry && typeof entry === "object" && !Array.isArray(entry)))
          .map((entry) => ({
            id: normalizeOpenCodeRouterIdentityId(entry.id),
            enabled: entry.enabled === undefined ? true : entry.enabled === true || entry.enabled === "true",
            running: entry.running === true || entry.running === "true",
          }))
          .filter((item) => item.id === workspaceIdentityId);
        return jsonResponse({ ...payload, items });
      }
      return jsonResponse(payload);
    }
    const current = await readOpenCodeRouterConfigFile(resolveOpenCodeRouterConfigPath());
    const channels = ensurePlainObject(current.channels);
    const line = ensurePlainObject(channels.line);
    const accountsRaw = (line as any).accounts;
    const accounts = Array.isArray(accountsRaw) ? (accountsRaw as unknown[]) : [];
    const items = accounts
      .filter((entry): entry is Record<string, unknown> => Boolean(entry && typeof entry === "object" && !Array.isArray(entry)))
      .map((entry) => ({
        id: normalizeOpenCodeRouterIdentityId(entry.id),
        enabled: entry.enabled === undefined ? true : entry.enabled === true || entry.enabled === "true",
        running: false,
      }))
      .filter((item) => item.id === workspaceIdentityId);
    return jsonResponse({ ok: true, items });
  });

  addRoute(routes, "POST", "/workspace/:id/opencode-router/identities/line", "client", async (ctx) => {
    ensureWritable(config);
    requireClientScope(ctx, "collaborator");
    const workspace = await resolveWorkspace(config, ctx.params.id);
    const body = await readJsonBody(ctx.request);
    const webhookUrl = typeof body.webhookUrl === "string" ? body.webhookUrl.trim() : "";
    const enabled = body.enabled === undefined ? true : body.enabled === true || body.enabled === "true";
    const workspaceIdentityId = normalizeOpenCodeRouterIdentityId(workspace.id);
    const requestedId = typeof body.id === "string" ? normalizeOpenCodeRouterIdentityId(body.id) : "";
    if (requestedId && requestedId !== workspaceIdentityId) {
      throw new ApiError(400, "identity_mismatch", `Identity id is scoped to this workspace (${workspace.id}).`, {
        expected: workspaceIdentityId,
        received: requestedId,
      });
    }
    const identityId = workspaceIdentityId;
    if (identityId === "env") throw new ApiError(400, "invalid_identity", "Identity id 'env' is reserved");
    const healthPort = normalizeHealthPort(body.healthPort);
    const requestHost = ctx.url.hostname;
    if (!webhookUrl) throw new ApiError(400, "token_required", "LINE webhookUrl is required");
    await requireApproval(ctx, {
      workspaceId: workspace.id,
      action: "opencodeRouter.line.identity.upsert",
      summary: `Upsert LINE identity (${identityId})`,
      paths: [resolveOpenCodeRouterConfigPath()],
    });
    await persistOpenCodeRouterLineIdentity({ id: identityId, webhookUrl, enabled, directory: workspace.path });
    const port = healthPort ?? resolveOpenCodeRouterHealthPort();
    const apply = await tryPostOpenCodeRouterHealth(
      "/identities/line",
      { id: identityId, webhookUrl, enabled, directory: workspace.path },
      { port, requestHost, timeoutMs: 3_000 },
    );
    const response: Record<string, unknown> = { ok: true, persisted: true, applied: apply.applied, line: { id: identityId, enabled } };
    if (apply.body && typeof apply.body === "object") {
      const record = apply.body as Record<string, unknown>;
      if (record.line && typeof record.line === "object") response.line = record.line;
    }
    if (!apply.applied) {
      response.applyError = apply.error ?? "OpenCodeRouter did not apply the update";
      if (typeof apply.status === "number") response.applyStatus = apply.status;
    }
    await recordAudit(workspace.path, {
      id: shortId(),
      workspaceId: workspace.id,
      actor: ctx.actor ?? { type: "remote" },
      action: "opencodeRouter.line.identity.upsert",
      target: "opencodeRouter.line",
      summary: `Upserted LINE identity (${identityId})`,
      timestamp: Date.now(),
    });
    return jsonResponse(response);
  });

  addRoute(routes, "DELETE", "/workspace/:id/opencode-router/identities/line/:identityId", "client", async (ctx) => {
    ensureWritable(config);
    requireClientScope(ctx, "collaborator");
    const workspace = await resolveWorkspace(config, ctx.params.id);
    const workspaceIdentityId = normalizeOpenCodeRouterIdentityId(workspace.id);
    const requestedId = normalizeOpenCodeRouterIdentityId(ctx.params.identityId);
    if (requestedId && requestedId !== workspaceIdentityId) {
      throw new ApiError(400, "identity_mismatch", `Identity id is scoped to this workspace (${workspace.id}).`, {
        expected: workspaceIdentityId,
        received: requestedId,
      });
    }
    const identityId = workspaceIdentityId;
    if (identityId === "env") throw new ApiError(400, "invalid_identity", "Identity id 'env' is reserved");
    await requireApproval(ctx, {
      workspaceId: workspace.id,
      action: "opencodeRouter.line.identity.delete",
      summary: `Delete LINE identity (${identityId})`,
      paths: [resolveOpenCodeRouterConfigPath()],
    });
    const deleted = await deleteOpenCodeRouterLineIdentity(identityId);
    const healthPortParam = parseInteger(ctx.url.searchParams.get("healthPort") ?? undefined);
    const port = healthPortParam ?? resolveOpenCodeRouterHealthPort();
    const requestHost = ctx.url.hostname;
    const apply = await tryFetchOpenCodeRouterHealth("DELETE", `/identities/line/${encodeURIComponent(identityId)}`, {
      port,
      requestHost,
      timeoutMs: 3_000,
    });
    const response: Record<string, unknown> = { ok: true, persisted: true, deleted, applied: apply.applied, line: { id: identityId, deleted } };
    if (apply.body && typeof apply.body === "object") {
      const record = apply.body as Record<string, unknown>;
      if (record.line && typeof record.line === "object") response.line = record.line;
    }
    if (!apply.applied) {
      response.applyError = apply.error ?? "OpenCodeRouter did not apply the update";
      if (typeof apply.status === "number") response.applyStatus = apply.status;
    }
    await recordAudit(workspace.path, {
      id: shortId(),
      workspaceId: workspace.id,
      actor: ctx.actor ?? { type: "remote" },
      action: "opencodeRouter.line.identity.delete",
      target: "opencodeRouter.line",
      summary: `Deleted LINE identity (${identityId})`,
      timestamp: Date.now(),
    });
    return jsonResponse(response);
  });

  addRoute(routes, "GET", "/workspace/:id/opencode-router/identities/viber", "client", async (ctx) => {
    requireClientScope(ctx, "collaborator");
    const workspace = await resolveWorkspace(config, ctx.params.id);
    const workspaceIdentityId = normalizeOpenCodeRouterIdentityId(workspace.id);
    const healthPortParam = parseInteger(ctx.url.searchParams.get("healthPort") ?? undefined);
    const port = healthPortParam ?? resolveOpenCodeRouterHealthPort();
    const requestHost = ctx.url.hostname;
    const apply = await tryFetchOpenCodeRouterHealth("GET", "/identities/viber", { port, requestHost, timeoutMs: 2_000 });
    if (apply.applied && apply.body && typeof apply.body === "object") {
      const payload = apply.body as Record<string, unknown>;
      const rawItems = (payload as any).items;
      if (Array.isArray(rawItems)) {
        const items = rawItems
          .filter((entry): entry is Record<string, unknown> => Boolean(entry && typeof entry === "object" && !Array.isArray(entry)))
          .map((entry) => ({
            id: normalizeOpenCodeRouterIdentityId(entry.id),
            enabled: entry.enabled === undefined ? true : entry.enabled === true || entry.enabled === "true",
            running: entry.running === true || entry.running === "true",
          }))
          .filter((item) => item.id === workspaceIdentityId);
        return jsonResponse({ ...payload, items });
      }
      return jsonResponse(payload);
    }
    const current = await readOpenCodeRouterConfigFile(resolveOpenCodeRouterConfigPath());
    const channels = ensurePlainObject(current.channels);
    const viber = ensurePlainObject(channels.viber);
    const accountsRaw = (viber as any).accounts;
    const accounts = Array.isArray(accountsRaw) ? (accountsRaw as unknown[]) : [];
    const items = accounts
      .filter((entry): entry is Record<string, unknown> => Boolean(entry && typeof entry === "object" && !Array.isArray(entry)))
      .map((entry) => ({
        id: normalizeOpenCodeRouterIdentityId(entry.id),
        enabled: entry.enabled === undefined ? true : entry.enabled === true || entry.enabled === "true",
        running: false,
      }))
      .filter((item) => item.id === workspaceIdentityId);
    return jsonResponse({ ok: true, items });
  });

  addRoute(routes, "POST", "/workspace/:id/opencode-router/identities/viber", "client", async (ctx) => {
    ensureWritable(config);
    requireClientScope(ctx, "collaborator");
    const workspace = await resolveWorkspace(config, ctx.params.id);
    const body = await readJsonBody(ctx.request);
    const webhookUrl = typeof body.webhookUrl === "string" ? body.webhookUrl.trim() : "";
    const enabled = body.enabled === undefined ? true : body.enabled === true || body.enabled === "true";
    const workspaceIdentityId = normalizeOpenCodeRouterIdentityId(workspace.id);
    const requestedId = typeof body.id === "string" ? normalizeOpenCodeRouterIdentityId(body.id) : "";
    if (requestedId && requestedId !== workspaceIdentityId) {
      throw new ApiError(400, "identity_mismatch", `Identity id is scoped to this workspace (${workspace.id}).`, {
        expected: workspaceIdentityId,
        received: requestedId,
      });
    }
    const identityId = workspaceIdentityId;
    if (identityId === "env") throw new ApiError(400, "invalid_identity", "Identity id 'env' is reserved");
    const healthPort = normalizeHealthPort(body.healthPort);
    const requestHost = ctx.url.hostname;
    if (!webhookUrl) throw new ApiError(400, "token_required", "Viber webhookUrl is required");
    await requireApproval(ctx, {
      workspaceId: workspace.id,
      action: "opencodeRouter.viber.identity.upsert",
      summary: `Upsert Viber identity (${identityId})`,
      paths: [resolveOpenCodeRouterConfigPath()],
    });
    await persistOpenCodeRouterViberIdentity({ id: identityId, webhookUrl, enabled, directory: workspace.path });
    const port = healthPort ?? resolveOpenCodeRouterHealthPort();
    const apply = await tryPostOpenCodeRouterHealth(
      "/identities/viber",
      { id: identityId, webhookUrl, enabled, directory: workspace.path },
      { port, requestHost, timeoutMs: 3_000 },
    );
    const response: Record<string, unknown> = { ok: true, persisted: true, applied: apply.applied, viber: { id: identityId, enabled } };
    if (apply.body && typeof apply.body === "object") {
      const record = apply.body as Record<string, unknown>;
      if (record.viber && typeof record.viber === "object") response.viber = record.viber;
    }
    if (!apply.applied) {
      response.applyError = apply.error ?? "OpenCodeRouter did not apply the update";
      if (typeof apply.status === "number") response.applyStatus = apply.status;
    }
    await recordAudit(workspace.path, {
      id: shortId(),
      workspaceId: workspace.id,
      actor: ctx.actor ?? { type: "remote" },
      action: "opencodeRouter.viber.identity.upsert",
      target: "opencodeRouter.viber",
      summary: `Upserted Viber identity (${identityId})`,
      timestamp: Date.now(),
    });
    return jsonResponse(response);
  });

  addRoute(routes, "DELETE", "/workspace/:id/opencode-router/identities/viber/:identityId", "client", async (ctx) => {
    ensureWritable(config);
    requireClientScope(ctx, "collaborator");
    const workspace = await resolveWorkspace(config, ctx.params.id);
    const workspaceIdentityId = normalizeOpenCodeRouterIdentityId(workspace.id);
    const requestedId = normalizeOpenCodeRouterIdentityId(ctx.params.identityId);
    if (requestedId && requestedId !== workspaceIdentityId) {
      throw new ApiError(400, "identity_mismatch", `Identity id is scoped to this workspace (${workspace.id}).`, {
        expected: workspaceIdentityId,
        received: requestedId,
      });
    }
    const identityId = workspaceIdentityId;
    if (identityId === "env") throw new ApiError(400, "invalid_identity", "Identity id 'env' is reserved");
    await requireApproval(ctx, {
      workspaceId: workspace.id,
      action: "opencodeRouter.viber.identity.delete",
      summary: `Delete Viber identity (${identityId})`,
      paths: [resolveOpenCodeRouterConfigPath()],
    });
    const deleted = await deleteOpenCodeRouterViberIdentity(identityId);
    const healthPortParam = parseInteger(ctx.url.searchParams.get("healthPort") ?? undefined);
    const port = healthPortParam ?? resolveOpenCodeRouterHealthPort();
    const requestHost = ctx.url.hostname;
    const apply = await tryFetchOpenCodeRouterHealth("DELETE", `/identities/viber/${encodeURIComponent(identityId)}`, {
      port,
      requestHost,
      timeoutMs: 3_000,
    });
    const response: Record<string, unknown> = { ok: true, persisted: true, deleted, applied: apply.applied, viber: { id: identityId, deleted } };
    if (apply.body && typeof apply.body === "object") {
      const record = apply.body as Record<string, unknown>;
      if (record.viber && typeof record.viber === "object") response.viber = record.viber;
    }
    if (!apply.applied) {
      response.applyError = apply.error ?? "OpenCodeRouter did not apply the update";
      if (typeof apply.status === "number") response.applyStatus = apply.status;
    }
    await recordAudit(workspace.path, {
      id: shortId(),
      workspaceId: workspace.id,
      actor: ctx.actor ?? { type: "remote" },
      action: "opencodeRouter.viber.identity.delete",
      target: "opencodeRouter.viber",
      summary: `Deleted Viber identity (${identityId})`,
      timestamp: Date.now(),
    });
    return jsonResponse(response);
  });

  addRoute(routes, "GET", "/workspace/:id/opencode-router/identities/facebook", "client", async (ctx) => {
    requireClientScope(ctx, "collaborator");
    const workspace = await resolveWorkspace(config, ctx.params.id);
    const workspaceIdentityId = normalizeOpenCodeRouterIdentityId(workspace.id);
    const healthPortParam = parseInteger(ctx.url.searchParams.get("healthPort") ?? undefined);
    const port = healthPortParam ?? resolveOpenCodeRouterHealthPort();
    const requestHost = ctx.url.hostname;
    const apply = await tryFetchOpenCodeRouterHealth("GET", "/identities/facebook", { port, requestHost, timeoutMs: 2_000 });
    if (apply.applied && apply.body && typeof apply.body === "object") {
      const payload = apply.body as Record<string, unknown>;
      const rawItems = (payload as any).items;
      if (Array.isArray(rawItems)) {
        const items = rawItems
          .filter((entry): entry is Record<string, unknown> => Boolean(entry && typeof entry === "object" && !Array.isArray(entry)))
          .map((entry) => ({
            id: normalizeOpenCodeRouterIdentityId(entry.id),
            enabled: entry.enabled === undefined ? true : entry.enabled === true || entry.enabled === "true",
            running: entry.running === true || entry.running === "true",
          }))
          .filter((item) => item.id === workspaceIdentityId);
        return jsonResponse({ ...payload, items });
      }
      return jsonResponse(payload);
    }
    const current = await readOpenCodeRouterConfigFile(resolveOpenCodeRouterConfigPath());
    const channels = ensurePlainObject(current.channels);
    const facebook = ensurePlainObject(channels.facebook);
    const accountsRaw = (facebook as any).accounts;
    const accounts = Array.isArray(accountsRaw) ? (accountsRaw as unknown[]) : [];
    const items = accounts
      .filter((entry): entry is Record<string, unknown> => Boolean(entry && typeof entry === "object" && !Array.isArray(entry)))
      .map((entry) => ({
        id: normalizeOpenCodeRouterIdentityId(entry.id),
        enabled: entry.enabled === undefined ? true : entry.enabled === true || entry.enabled === "true",
        running: false,
      }))
      .filter((item) => item.id === workspaceIdentityId);
    return jsonResponse({ ok: true, items });
  });

  addRoute(routes, "POST", "/workspace/:id/opencode-router/identities/facebook", "client", async (ctx) => {
    ensureWritable(config);
    requireClientScope(ctx, "collaborator");
    const workspace = await resolveWorkspace(config, ctx.params.id);
    const body = await readJsonBody(ctx.request);
    const webhookUrl = typeof body.webhookUrl === "string" ? body.webhookUrl.trim() : "";
    const enabled = body.enabled === undefined ? true : body.enabled === true || body.enabled === "true";
    const workspaceIdentityId = normalizeOpenCodeRouterIdentityId(workspace.id);
    const requestedId = typeof body.id === "string" ? normalizeOpenCodeRouterIdentityId(body.id) : "";
    if (requestedId && requestedId !== workspaceIdentityId) {
      throw new ApiError(400, "identity_mismatch", `Identity id is scoped to this workspace (${workspace.id}).`, {
        expected: workspaceIdentityId,
        received: requestedId,
      });
    }
    const identityId = workspaceIdentityId;
    if (identityId === "env") throw new ApiError(400, "invalid_identity", "Identity id 'env' is reserved");
    const healthPort = normalizeHealthPort(body.healthPort);
    const requestHost = ctx.url.hostname;
    if (!webhookUrl) throw new ApiError(400, "token_required", "Facebook webhookUrl is required");
    await requireApproval(ctx, {
      workspaceId: workspace.id,
      action: "opencodeRouter.facebook.identity.upsert",
      summary: `Upsert Facebook identity (${identityId})`,
      paths: [resolveOpenCodeRouterConfigPath()],
    });
    await persistOpenCodeRouterFacebookIdentity({ id: identityId, webhookUrl, enabled, directory: workspace.path });
    const port = healthPort ?? resolveOpenCodeRouterHealthPort();
    const apply = await tryPostOpenCodeRouterHealth(
      "/identities/facebook",
      { id: identityId, webhookUrl, enabled, directory: workspace.path },
      { port, requestHost, timeoutMs: 3_000 },
    );
    const response: Record<string, unknown> = { ok: true, persisted: true, applied: apply.applied, facebook: { id: identityId, enabled } };
    if (apply.body && typeof apply.body === "object") {
      const record = apply.body as Record<string, unknown>;
      if (record.facebook && typeof record.facebook === "object") response.facebook = record.facebook;
    }
    if (!apply.applied) {
      response.applyError = apply.error ?? "OpenCodeRouter did not apply the update";
      if (typeof apply.status === "number") response.applyStatus = apply.status;
    }
    await recordAudit(workspace.path, {
      id: shortId(),
      workspaceId: workspace.id,
      actor: ctx.actor ?? { type: "remote" },
      action: "opencodeRouter.facebook.identity.upsert",
      target: "opencodeRouter.facebook",
      summary: `Upserted Facebook identity (${identityId})`,
      timestamp: Date.now(),
    });
    return jsonResponse(response);
  });

  addRoute(routes, "DELETE", "/workspace/:id/opencode-router/identities/facebook/:identityId", "client", async (ctx) => {
    ensureWritable(config);
    requireClientScope(ctx, "collaborator");
    const workspace = await resolveWorkspace(config, ctx.params.id);
    const workspaceIdentityId = normalizeOpenCodeRouterIdentityId(workspace.id);
    const requestedId = normalizeOpenCodeRouterIdentityId(ctx.params.identityId);
    if (requestedId && requestedId !== workspaceIdentityId) {
      throw new ApiError(400, "identity_mismatch", `Identity id is scoped to this workspace (${workspace.id}).`, {
        expected: workspaceIdentityId,
        received: requestedId,
      });
    }
    const identityId = workspaceIdentityId;
    if (identityId === "env") throw new ApiError(400, "invalid_identity", "Identity id 'env' is reserved");
    await requireApproval(ctx, {
      workspaceId: workspace.id,
      action: "opencodeRouter.facebook.identity.delete",
      summary: `Delete Facebook identity (${identityId})`,
      paths: [resolveOpenCodeRouterConfigPath()],
    });
    const deleted = await deleteOpenCodeRouterFacebookIdentity(identityId);
    const healthPortParam = parseInteger(ctx.url.searchParams.get("healthPort") ?? undefined);
    const port = healthPortParam ?? resolveOpenCodeRouterHealthPort();
    const requestHost = ctx.url.hostname;
    const apply = await tryFetchOpenCodeRouterHealth("DELETE", `/identities/facebook/${encodeURIComponent(identityId)}`, {
      port,
      requestHost,
      timeoutMs: 3_000,
    });
    const response: Record<string, unknown> = { ok: true, persisted: true, deleted, applied: apply.applied, facebook: { id: identityId, deleted } };
    if (apply.body && typeof apply.body === "object") {
      const record = apply.body as Record<string, unknown>;
      if (record.facebook && typeof record.facebook === "object") response.facebook = record.facebook;
    }
    if (!apply.applied) {
      response.applyError = apply.error ?? "OpenCodeRouter did not apply the update";
      if (typeof apply.status === "number") response.applyStatus = apply.status;
    }
    await recordAudit(workspace.path, {
      id: shortId(),
      workspaceId: workspace.id,
      actor: ctx.actor ?? { type: "remote" },
      action: "opencodeRouter.facebook.identity.delete",
      target: "opencodeRouter.facebook",
      summary: `Deleted Facebook identity (${identityId})`,
      timestamp: Date.now(),
    });
    return jsonResponse(response);
  });

  addRoute(routes, "GET", "/workspace/:id/opencode-router/identities/mastodon", "client", async (ctx) => {
    requireClientScope(ctx, "collaborator");
    const workspace = await resolveWorkspace(config, ctx.params.id);
    const workspaceIdentityId = normalizeOpenCodeRouterIdentityId(workspace.id);
    const healthPortParam = parseInteger(ctx.url.searchParams.get("healthPort") ?? undefined);
    const port = healthPortParam ?? resolveOpenCodeRouterHealthPort();
    const requestHost = ctx.url.hostname;
    const apply = await tryFetchOpenCodeRouterHealth("GET", "/identities/mastodon", { port, requestHost, timeoutMs: 2_000 });
    if (apply.applied && apply.body && typeof apply.body === "object") {
      const payload = apply.body as Record<string, unknown>;
      const rawItems = (payload as any).items;
      if (Array.isArray(rawItems)) {
        const items = rawItems
          .filter((entry): entry is Record<string, unknown> => Boolean(entry && typeof entry === "object" && !Array.isArray(entry)))
          .map((entry) => ({
            id: normalizeOpenCodeRouterIdentityId(entry.id),
            enabled: entry.enabled === undefined ? true : entry.enabled === true || entry.enabled === "true",
            running: entry.running === true || entry.running === "true",
          }))
          .filter((item) => item.id === workspaceIdentityId);
        return jsonResponse({ ...payload, items });
      }
      return jsonResponse(payload);
    }
    const current = await readOpenCodeRouterConfigFile(resolveOpenCodeRouterConfigPath());
    const channels = ensurePlainObject(current.channels);
    const mastodon = ensurePlainObject(channels.mastodon);
    const accountsRaw = (mastodon as any).accounts;
    const accounts = Array.isArray(accountsRaw) ? (accountsRaw as unknown[]) : [];
    const items = accounts
      .filter((entry): entry is Record<string, unknown> => Boolean(entry && typeof entry === "object" && !Array.isArray(entry)))
      .map((entry) => ({
        id: normalizeOpenCodeRouterIdentityId(entry.id),
        enabled: entry.enabled === undefined ? true : entry.enabled === true || entry.enabled === "true",
        running: false,
      }))
      .filter((item) => item.id === workspaceIdentityId);
    return jsonResponse({ ok: true, items });
  });

  addRoute(routes, "POST", "/workspace/:id/opencode-router/identities/mastodon", "client", async (ctx) => {
    ensureWritable(config);
    requireClientScope(ctx, "collaborator");
    const workspace = await resolveWorkspace(config, ctx.params.id);
    const body = await readJsonBody(ctx.request);
    const webhookUrl = typeof body.webhookUrl === "string" ? body.webhookUrl.trim() : "";
    const enabled = body.enabled === undefined ? true : body.enabled === true || body.enabled === "true";
    const workspaceIdentityId = normalizeOpenCodeRouterIdentityId(workspace.id);
    const requestedId = typeof body.id === "string" ? normalizeOpenCodeRouterIdentityId(body.id) : "";
    if (requestedId && requestedId !== workspaceIdentityId) {
      throw new ApiError(400, "identity_mismatch", `Identity id is scoped to this workspace (${workspace.id}).`, {
        expected: workspaceIdentityId,
        received: requestedId,
      });
    }
    const identityId = workspaceIdentityId;
    if (identityId === "env") throw new ApiError(400, "invalid_identity", "Identity id 'env' is reserved");
    const healthPort = normalizeHealthPort(body.healthPort);
    const requestHost = ctx.url.hostname;
    if (!webhookUrl) throw new ApiError(400, "token_required", "Mastodon webhookUrl is required");
    await requireApproval(ctx, {
      workspaceId: workspace.id,
      action: "opencodeRouter.mastodon.identity.upsert",
      summary: `Upsert Mastodon identity (${identityId})`,
      paths: [resolveOpenCodeRouterConfigPath()],
    });
    await persistOpenCodeRouterMastodonIdentity({ id: identityId, webhookUrl, enabled, directory: workspace.path });
    const port = healthPort ?? resolveOpenCodeRouterHealthPort();
    const apply = await tryPostOpenCodeRouterHealth(
      "/identities/mastodon",
      { id: identityId, webhookUrl, enabled, directory: workspace.path },
      { port, requestHost, timeoutMs: 3_000 },
    );
    const response: Record<string, unknown> = { ok: true, persisted: true, applied: apply.applied, mastodon: { id: identityId, enabled } };
    if (apply.body && typeof apply.body === "object") {
      const record = apply.body as Record<string, unknown>;
      if (record.mastodon && typeof record.mastodon === "object") response.mastodon = record.mastodon;
    }
    if (!apply.applied) {
      response.applyError = apply.error ?? "OpenCodeRouter did not apply the update";
      if (typeof apply.status === "number") response.applyStatus = apply.status;
    }
    await recordAudit(workspace.path, {
      id: shortId(),
      workspaceId: workspace.id,
      actor: ctx.actor ?? { type: "remote" },
      action: "opencodeRouter.mastodon.identity.upsert",
      target: "opencodeRouter.mastodon",
      summary: `Upserted Mastodon identity (${identityId})`,
      timestamp: Date.now(),
    });
    return jsonResponse(response);
  });

  addRoute(routes, "DELETE", "/workspace/:id/opencode-router/identities/mastodon/:identityId", "client", async (ctx) => {
    ensureWritable(config);
    requireClientScope(ctx, "collaborator");
    const workspace = await resolveWorkspace(config, ctx.params.id);
    const workspaceIdentityId = normalizeOpenCodeRouterIdentityId(workspace.id);
    const requestedId = normalizeOpenCodeRouterIdentityId(ctx.params.identityId);
    if (requestedId && requestedId !== workspaceIdentityId) {
      throw new ApiError(400, "identity_mismatch", `Identity id is scoped to this workspace (${workspace.id}).`, {
        expected: workspaceIdentityId,
        received: requestedId,
      });
    }
    const identityId = workspaceIdentityId;
    if (identityId === "env") throw new ApiError(400, "invalid_identity", "Identity id 'env' is reserved");
    await requireApproval(ctx, {
      workspaceId: workspace.id,
      action: "opencodeRouter.mastodon.identity.delete",
      summary: `Delete Mastodon identity (${identityId})`,
      paths: [resolveOpenCodeRouterConfigPath()],
    });
    const deleted = await deleteOpenCodeRouterMastodonIdentity(identityId);
    const healthPortParam = parseInteger(ctx.url.searchParams.get("healthPort") ?? undefined);
    const port = healthPortParam ?? resolveOpenCodeRouterHealthPort();
    const requestHost = ctx.url.hostname;
    const apply = await tryFetchOpenCodeRouterHealth("DELETE", `/identities/mastodon/${encodeURIComponent(identityId)}`, {
      port,
      requestHost,
      timeoutMs: 3_000,
    });
    const response: Record<string, unknown> = { ok: true, persisted: true, deleted, applied: apply.applied, mastodon: { id: identityId, deleted } };
    if (apply.body && typeof apply.body === "object") {
      const record = apply.body as Record<string, unknown>;
      if (record.mastodon && typeof record.mastodon === "object") response.mastodon = record.mastodon;
    }
    if (!apply.applied) {
      response.applyError = apply.error ?? "OpenCodeRouter did not apply the update";
      if (typeof apply.status === "number") response.applyStatus = apply.status;
    }
    await recordAudit(workspace.path, {
      id: shortId(),
      workspaceId: workspace.id,
      actor: ctx.actor ?? { type: "remote" },
      action: "opencodeRouter.mastodon.identity.delete",
      target: "opencodeRouter.mastodon",
      summary: `Deleted Mastodon identity (${identityId})`,
      timestamp: Date.now(),
    });
    return jsonResponse(response);
  });

  addRoute(routes, "GET", "/workspace/:id/opencode-router/identities/bluesky", "client", async (ctx) => {
    requireClientScope(ctx, "collaborator");
    const workspace = await resolveWorkspace(config, ctx.params.id);
    const workspaceIdentityId = normalizeOpenCodeRouterIdentityId(workspace.id);
    const healthPortParam = parseInteger(ctx.url.searchParams.get("healthPort") ?? undefined);
    const port = healthPortParam ?? resolveOpenCodeRouterHealthPort();
    const requestHost = ctx.url.hostname;
    const apply = await tryFetchOpenCodeRouterHealth("GET", "/identities/bluesky", { port, requestHost, timeoutMs: 2_000 });
    if (apply.applied && apply.body && typeof apply.body === "object") {
      const payload = apply.body as Record<string, unknown>;
      const rawItems = (payload as any).items;
      if (Array.isArray(rawItems)) {
        const items = rawItems
          .filter((entry): entry is Record<string, unknown> => Boolean(entry && typeof entry === "object" && !Array.isArray(entry)))
          .map((entry) => ({
            id: normalizeOpenCodeRouterIdentityId(entry.id),
            enabled: entry.enabled === undefined ? true : entry.enabled === true || entry.enabled === "true",
            running: entry.running === true || entry.running === "true",
          }))
          .filter((item) => item.id === workspaceIdentityId);
        return jsonResponse({ ...payload, items });
      }
      return jsonResponse(payload);
    }
    const current = await readOpenCodeRouterConfigFile(resolveOpenCodeRouterConfigPath());
    const channels = ensurePlainObject(current.channels);
    const bluesky = ensurePlainObject(channels.bluesky);
    const accountsRaw = (bluesky as any).accounts;
    const accounts = Array.isArray(accountsRaw) ? (accountsRaw as unknown[]) : [];
    const items = accounts
      .filter((entry): entry is Record<string, unknown> => Boolean(entry && typeof entry === "object" && !Array.isArray(entry)))
      .map((entry) => ({
        id: normalizeOpenCodeRouterIdentityId(entry.id),
        enabled: entry.enabled === undefined ? true : entry.enabled === true || entry.enabled === "true",
        running: false,
      }))
      .filter((item) => item.id === workspaceIdentityId);
    return jsonResponse({ ok: true, items });
  });

  addRoute(routes, "POST", "/workspace/:id/opencode-router/identities/bluesky", "client", async (ctx) => {
    ensureWritable(config);
    requireClientScope(ctx, "collaborator");
    const workspace = await resolveWorkspace(config, ctx.params.id);
    const body = await readJsonBody(ctx.request);
    const webhookUrl = typeof body.webhookUrl === "string" ? body.webhookUrl.trim() : "";
    const enabled = body.enabled === undefined ? true : body.enabled === true || body.enabled === "true";
    const workspaceIdentityId = normalizeOpenCodeRouterIdentityId(workspace.id);
    const requestedId = typeof body.id === "string" ? normalizeOpenCodeRouterIdentityId(body.id) : "";
    if (requestedId && requestedId !== workspaceIdentityId) {
      throw new ApiError(400, "identity_mismatch", `Identity id is scoped to this workspace (${workspace.id}).`, {
        expected: workspaceIdentityId,
        received: requestedId,
      });
    }
    const identityId = workspaceIdentityId;
    if (identityId === "env") throw new ApiError(400, "invalid_identity", "Identity id 'env' is reserved");
    const healthPort = normalizeHealthPort(body.healthPort);
    const requestHost = ctx.url.hostname;
    if (!webhookUrl) throw new ApiError(400, "token_required", "Bluesky webhookUrl is required");
    await requireApproval(ctx, {
      workspaceId: workspace.id,
      action: "opencodeRouter.bluesky.identity.upsert",
      summary: `Upsert Bluesky identity (${identityId})`,
      paths: [resolveOpenCodeRouterConfigPath()],
    });
    await persistOpenCodeRouterBlueskyIdentity({ id: identityId, webhookUrl, enabled, directory: workspace.path });
    const port = healthPort ?? resolveOpenCodeRouterHealthPort();
    const apply = await tryPostOpenCodeRouterHealth(
      "/identities/bluesky",
      { id: identityId, webhookUrl, enabled, directory: workspace.path },
      { port, requestHost, timeoutMs: 3_000 },
    );
    const response: Record<string, unknown> = { ok: true, persisted: true, applied: apply.applied, bluesky: { id: identityId, enabled } };
    if (apply.body && typeof apply.body === "object") {
      const record = apply.body as Record<string, unknown>;
      if (record.bluesky && typeof record.bluesky === "object") response.bluesky = record.bluesky;
    }
    if (!apply.applied) {
      response.applyError = apply.error ?? "OpenCodeRouter did not apply the update";
      if (typeof apply.status === "number") response.applyStatus = apply.status;
    }
    await recordAudit(workspace.path, {
      id: shortId(),
      workspaceId: workspace.id,
      actor: ctx.actor ?? { type: "remote" },
      action: "opencodeRouter.bluesky.identity.upsert",
      target: "opencodeRouter.bluesky",
      summary: `Upserted Bluesky identity (${identityId})`,
      timestamp: Date.now(),
    });
    return jsonResponse(response);
  });

  addRoute(routes, "DELETE", "/workspace/:id/opencode-router/identities/bluesky/:identityId", "client", async (ctx) => {
    ensureWritable(config);
    requireClientScope(ctx, "collaborator");
    const workspace = await resolveWorkspace(config, ctx.params.id);
    const workspaceIdentityId = normalizeOpenCodeRouterIdentityId(workspace.id);
    const requestedId = normalizeOpenCodeRouterIdentityId(ctx.params.identityId);
    if (requestedId && requestedId !== workspaceIdentityId) {
      throw new ApiError(400, "identity_mismatch", `Identity id is scoped to this workspace (${workspace.id}).`, {
        expected: workspaceIdentityId,
        received: requestedId,
      });
    }
    const identityId = workspaceIdentityId;
    if (identityId === "env") throw new ApiError(400, "invalid_identity", "Identity id 'env' is reserved");
    await requireApproval(ctx, {
      workspaceId: workspace.id,
      action: "opencodeRouter.bluesky.identity.delete",
      summary: `Delete Bluesky identity (${identityId})`,
      paths: [resolveOpenCodeRouterConfigPath()],
    });
    const deleted = await deleteOpenCodeRouterBlueskyIdentity(identityId);
    const healthPortParam = parseInteger(ctx.url.searchParams.get("healthPort") ?? undefined);
    const port = healthPortParam ?? resolveOpenCodeRouterHealthPort();
    const requestHost = ctx.url.hostname;
    const apply = await tryFetchOpenCodeRouterHealth("DELETE", `/identities/bluesky/${encodeURIComponent(identityId)}`, {
      port,
      requestHost,
      timeoutMs: 3_000,
    });
    const response: Record<string, unknown> = { ok: true, persisted: true, deleted, applied: apply.applied, bluesky: { id: identityId, deleted } };
    if (apply.body && typeof apply.body === "object") {
      const record = apply.body as Record<string, unknown>;
      if (record.bluesky && typeof record.bluesky === "object") response.bluesky = record.bluesky;
    }
    if (!apply.applied) {
      response.applyError = apply.error ?? "OpenCodeRouter did not apply the update";
      if (typeof apply.status === "number") response.applyStatus = apply.status;
    }
    await recordAudit(workspace.path, {
      id: shortId(),
      workspaceId: workspace.id,
      actor: ctx.actor ?? { type: "remote" },
      action: "opencodeRouter.bluesky.identity.delete",
      target: "opencodeRouter.bluesky",
      summary: `Deleted Bluesky identity (${identityId})`,
      timestamp: Date.now(),
    });
    return jsonResponse(response);
  });

  addRoute(routes, "GET", "/workspace/:id/opencode-router/identities/reddit", "client", async (ctx) => {
    requireClientScope(ctx, "collaborator");
    const workspace = await resolveWorkspace(config, ctx.params.id);
    const workspaceIdentityId = normalizeOpenCodeRouterIdentityId(workspace.id);
    const healthPortParam = parseInteger(ctx.url.searchParams.get("healthPort") ?? undefined);
    const port = healthPortParam ?? resolveOpenCodeRouterHealthPort();
    const requestHost = ctx.url.hostname;
    const apply = await tryFetchOpenCodeRouterHealth("GET", "/identities/reddit", { port, requestHost, timeoutMs: 2_000 });
    if (apply.applied && apply.body && typeof apply.body === "object") {
      const payload = apply.body as Record<string, unknown>;
      const rawItems = (payload as any).items;
      if (Array.isArray(rawItems)) {
        const items = rawItems
          .filter((entry): entry is Record<string, unknown> => Boolean(entry && typeof entry === "object" && !Array.isArray(entry)))
          .map((entry) => ({
            id: normalizeOpenCodeRouterIdentityId(entry.id),
            enabled: entry.enabled === undefined ? true : entry.enabled === true || entry.enabled === "true",
            running: entry.running === true || entry.running === "true",
          }))
          .filter((item) => item.id === workspaceIdentityId);
        return jsonResponse({ ...payload, items });
      }
      return jsonResponse(payload);
    }
    const current = await readOpenCodeRouterConfigFile(resolveOpenCodeRouterConfigPath());
    const channels = ensurePlainObject(current.channels);
    const reddit = ensurePlainObject(channels.reddit);
    const accountsRaw = (reddit as any).accounts;
    const accounts = Array.isArray(accountsRaw) ? (accountsRaw as unknown[]) : [];
    const items = accounts
      .filter((entry): entry is Record<string, unknown> => Boolean(entry && typeof entry === "object" && !Array.isArray(entry)))
      .map((entry) => ({
        id: normalizeOpenCodeRouterIdentityId(entry.id),
        enabled: entry.enabled === undefined ? true : entry.enabled === true || entry.enabled === "true",
        running: false,
      }))
      .filter((item) => item.id === workspaceIdentityId);
    return jsonResponse({ ok: true, items });
  });

  addRoute(routes, "POST", "/workspace/:id/opencode-router/identities/reddit", "client", async (ctx) => {
    ensureWritable(config);
    requireClientScope(ctx, "collaborator");
    const workspace = await resolveWorkspace(config, ctx.params.id);
    const body = await readJsonBody(ctx.request);
    const webhookUrl = typeof body.webhookUrl === "string" ? body.webhookUrl.trim() : "";
    const enabled = body.enabled === undefined ? true : body.enabled === true || body.enabled === "true";
    const workspaceIdentityId = normalizeOpenCodeRouterIdentityId(workspace.id);
    const requestedId = typeof body.id === "string" ? normalizeOpenCodeRouterIdentityId(body.id) : "";
    if (requestedId && requestedId !== workspaceIdentityId) {
      throw new ApiError(400, "identity_mismatch", `Identity id is scoped to this workspace (${workspace.id}).`, {
        expected: workspaceIdentityId,
        received: requestedId,
      });
    }
    const identityId = workspaceIdentityId;
    if (identityId === "env") throw new ApiError(400, "invalid_identity", "Identity id 'env' is reserved");
    const healthPort = normalizeHealthPort(body.healthPort);
    const requestHost = ctx.url.hostname;
    if (!webhookUrl) throw new ApiError(400, "token_required", "Reddit webhookUrl is required");
    await requireApproval(ctx, {
      workspaceId: workspace.id,
      action: "opencodeRouter.reddit.identity.upsert",
      summary: `Upsert Reddit identity (${identityId})`,
      paths: [resolveOpenCodeRouterConfigPath()],
    });
    await persistOpenCodeRouterRedditIdentity({ id: identityId, webhookUrl, enabled, directory: workspace.path });
    const port = healthPort ?? resolveOpenCodeRouterHealthPort();
    const apply = await tryPostOpenCodeRouterHealth(
      "/identities/reddit",
      { id: identityId, webhookUrl, enabled, directory: workspace.path },
      { port, requestHost, timeoutMs: 3_000 },
    );
    const response: Record<string, unknown> = { ok: true, persisted: true, applied: apply.applied, reddit: { id: identityId, enabled } };
    if (apply.body && typeof apply.body === "object") {
      const record = apply.body as Record<string, unknown>;
      if (record.reddit && typeof record.reddit === "object") response.reddit = record.reddit;
    }
    if (!apply.applied) {
      response.applyError = apply.error ?? "OpenCodeRouter did not apply the update";
      if (typeof apply.status === "number") response.applyStatus = apply.status;
    }
    await recordAudit(workspace.path, {
      id: shortId(),
      workspaceId: workspace.id,
      actor: ctx.actor ?? { type: "remote" },
      action: "opencodeRouter.reddit.identity.upsert",
      target: "opencodeRouter.reddit",
      summary: `Upserted Reddit identity (${identityId})`,
      timestamp: Date.now(),
    });
    return jsonResponse(response);
  });

  addRoute(routes, "DELETE", "/workspace/:id/opencode-router/identities/reddit/:identityId", "client", async (ctx) => {
    ensureWritable(config);
    requireClientScope(ctx, "collaborator");
    const workspace = await resolveWorkspace(config, ctx.params.id);
    const workspaceIdentityId = normalizeOpenCodeRouterIdentityId(workspace.id);
    const requestedId = normalizeOpenCodeRouterIdentityId(ctx.params.identityId);
    if (requestedId && requestedId !== workspaceIdentityId) {
      throw new ApiError(400, "identity_mismatch", `Identity id is scoped to this workspace (${workspace.id}).`, {
        expected: workspaceIdentityId,
        received: requestedId,
      });
    }
    const identityId = workspaceIdentityId;
    if (identityId === "env") throw new ApiError(400, "invalid_identity", "Identity id 'env' is reserved");
    await requireApproval(ctx, {
      workspaceId: workspace.id,
      action: "opencodeRouter.reddit.identity.delete",
      summary: `Delete Reddit identity (${identityId})`,
      paths: [resolveOpenCodeRouterConfigPath()],
    });
    const deleted = await deleteOpenCodeRouterRedditIdentity(identityId);
    const healthPortParam = parseInteger(ctx.url.searchParams.get("healthPort") ?? undefined);
    const port = healthPortParam ?? resolveOpenCodeRouterHealthPort();
    const requestHost = ctx.url.hostname;
    const apply = await tryFetchOpenCodeRouterHealth("DELETE", `/identities/reddit/${encodeURIComponent(identityId)}`, {
      port,
      requestHost,
      timeoutMs: 3_000,
    });
    const response: Record<string, unknown> = { ok: true, persisted: true, deleted, applied: apply.applied, reddit: { id: identityId, deleted } };
    if (apply.body && typeof apply.body === "object") {
      const record = apply.body as Record<string, unknown>;
      if (record.reddit && typeof record.reddit === "object") response.reddit = record.reddit;
    }
    if (!apply.applied) {
      response.applyError = apply.error ?? "OpenCodeRouter did not apply the update";
      if (typeof apply.status === "number") response.applyStatus = apply.status;
    }
    await recordAudit(workspace.path, {
      id: shortId(),
      workspaceId: workspace.id,
      actor: ctx.actor ?? { type: "remote" },
      action: "opencodeRouter.reddit.identity.delete",
      target: "opencodeRouter.reddit",
      summary: `Deleted Reddit identity (${identityId})`,
      timestamp: Date.now(),
    });
    return jsonResponse(response);
  });

  addRoute(routes, "GET", "/workspace/:id/opencode-router/identities/linkedin", "client", async (ctx) => {
    requireClientScope(ctx, "collaborator");
    const workspace = await resolveWorkspace(config, ctx.params.id);
    const workspaceIdentityId = normalizeOpenCodeRouterIdentityId(workspace.id);
    const healthPortParam = parseInteger(ctx.url.searchParams.get("healthPort") ?? undefined);
    const port = healthPortParam ?? resolveOpenCodeRouterHealthPort();
    const requestHost = ctx.url.hostname;
    const apply = await tryFetchOpenCodeRouterHealth("GET", "/identities/linkedin", { port, requestHost, timeoutMs: 2_000 });
    if (apply.applied && apply.body && typeof apply.body === "object") {
      const payload = apply.body as Record<string, unknown>;
      const rawItems = (payload as any).items;
      if (Array.isArray(rawItems)) {
        const items = rawItems
          .filter((entry): entry is Record<string, unknown> => Boolean(entry && typeof entry === "object" && !Array.isArray(entry)))
          .map((entry) => ({
            id: normalizeOpenCodeRouterIdentityId(entry.id),
            enabled: entry.enabled === undefined ? true : entry.enabled === true || entry.enabled === "true",
            running: entry.running === true || entry.running === "true",
          }))
          .filter((item) => item.id === workspaceIdentityId);
        return jsonResponse({ ...payload, items });
      }
      return jsonResponse(payload);
    }
    const current = await readOpenCodeRouterConfigFile(resolveOpenCodeRouterConfigPath());
    const channels = ensurePlainObject(current.channels);
    const linkedin = ensurePlainObject(channels.linkedin);
    const accountsRaw = (linkedin as any).accounts;
    const accounts = Array.isArray(accountsRaw) ? (accountsRaw as unknown[]) : [];
    const items = accounts
      .filter((entry): entry is Record<string, unknown> => Boolean(entry && typeof entry === "object" && !Array.isArray(entry)))
      .map((entry) => ({
        id: normalizeOpenCodeRouterIdentityId(entry.id),
        enabled: entry.enabled === undefined ? true : entry.enabled === true || entry.enabled === "true",
        running: false,
      }))
      .filter((item) => item.id === workspaceIdentityId);
    return jsonResponse({ ok: true, items });
  });

  addRoute(routes, "POST", "/workspace/:id/opencode-router/identities/linkedin", "client", async (ctx) => {
    ensureWritable(config);
    requireClientScope(ctx, "collaborator");
    const workspace = await resolveWorkspace(config, ctx.params.id);
    const body = await readJsonBody(ctx.request);
    const webhookUrl = typeof body.webhookUrl === "string" ? body.webhookUrl.trim() : "";
    const enabled = body.enabled === undefined ? true : body.enabled === true || body.enabled === "true";
    const workspaceIdentityId = normalizeOpenCodeRouterIdentityId(workspace.id);
    const requestedId = typeof body.id === "string" ? normalizeOpenCodeRouterIdentityId(body.id) : "";
    if (requestedId && requestedId !== workspaceIdentityId) {
      throw new ApiError(400, "identity_mismatch", `Identity id is scoped to this workspace (${workspace.id}).`, {
        expected: workspaceIdentityId,
        received: requestedId,
      });
    }
    const identityId = workspaceIdentityId;
    if (identityId === "env") throw new ApiError(400, "invalid_identity", "Identity id 'env' is reserved");
    const healthPort = normalizeHealthPort(body.healthPort);
    const requestHost = ctx.url.hostname;
    if (!webhookUrl) throw new ApiError(400, "token_required", "LinkedIn webhookUrl is required");
    await requireApproval(ctx, {
      workspaceId: workspace.id,
      action: "opencodeRouter.linkedin.identity.upsert",
      summary: `Upsert LinkedIn identity (${identityId})`,
      paths: [resolveOpenCodeRouterConfigPath()],
    });
    await persistOpenCodeRouterLinkedInIdentity({ id: identityId, webhookUrl, enabled, directory: workspace.path });
    const port = healthPort ?? resolveOpenCodeRouterHealthPort();
    const apply = await tryPostOpenCodeRouterHealth(
      "/identities/linkedin",
      { id: identityId, webhookUrl, enabled, directory: workspace.path },
      { port, requestHost, timeoutMs: 3_000 },
    );
    const response: Record<string, unknown> = { ok: true, persisted: true, applied: apply.applied, linkedin: { id: identityId, enabled } };
    if (apply.body && typeof apply.body === "object") {
      const record = apply.body as Record<string, unknown>;
      if (record.linkedin && typeof record.linkedin === "object") response.linkedin = record.linkedin;
    }
    if (!apply.applied) {
      response.applyError = apply.error ?? "OpenCodeRouter did not apply the update";
      if (typeof apply.status === "number") response.applyStatus = apply.status;
    }
    await recordAudit(workspace.path, {
      id: shortId(),
      workspaceId: workspace.id,
      actor: ctx.actor ?? { type: "remote" },
      action: "opencodeRouter.linkedin.identity.upsert",
      target: "opencodeRouter.linkedin",
      summary: `Upserted LinkedIn identity (${identityId})`,
      timestamp: Date.now(),
    });
    return jsonResponse(response);
  });

  addRoute(routes, "DELETE", "/workspace/:id/opencode-router/identities/linkedin/:identityId", "client", async (ctx) => {
    ensureWritable(config);
    requireClientScope(ctx, "collaborator");
    const workspace = await resolveWorkspace(config, ctx.params.id);
    const workspaceIdentityId = normalizeOpenCodeRouterIdentityId(workspace.id);
    const requestedId = normalizeOpenCodeRouterIdentityId(ctx.params.identityId);
    if (requestedId && requestedId !== workspaceIdentityId) {
      throw new ApiError(400, "identity_mismatch", `Identity id is scoped to this workspace (${workspace.id}).`, {
        expected: workspaceIdentityId,
        received: requestedId,
      });
    }
    const identityId = workspaceIdentityId;
    if (identityId === "env") throw new ApiError(400, "invalid_identity", "Identity id 'env' is reserved");
    await requireApproval(ctx, {
      workspaceId: workspace.id,
      action: "opencodeRouter.linkedin.identity.delete",
      summary: `Delete LinkedIn identity (${identityId})`,
      paths: [resolveOpenCodeRouterConfigPath()],
    });
    const deleted = await deleteOpenCodeRouterLinkedInIdentity(identityId);
    const healthPortParam = parseInteger(ctx.url.searchParams.get("healthPort") ?? undefined);
    const port = healthPortParam ?? resolveOpenCodeRouterHealthPort();
    const requestHost = ctx.url.hostname;
    const apply = await tryFetchOpenCodeRouterHealth("DELETE", `/identities/linkedin/${encodeURIComponent(identityId)}`, {
      port,
      requestHost,
      timeoutMs: 3_000,
    });
    const response: Record<string, unknown> = { ok: true, persisted: true, deleted, applied: apply.applied, linkedin: { id: identityId, deleted } };
    if (apply.body && typeof apply.body === "object") {
      const record = apply.body as Record<string, unknown>;
      if (record.linkedin && typeof record.linkedin === "object") response.linkedin = record.linkedin;
    }
    if (!apply.applied) {
      response.applyError = apply.error ?? "OpenCodeRouter did not apply the update";
      if (typeof apply.status === "number") response.applyStatus = apply.status;
    }
    await recordAudit(workspace.path, {
      id: shortId(),
      workspaceId: workspace.id,
      actor: ctx.actor ?? { type: "remote" },
      action: "opencodeRouter.linkedin.identity.delete",
      target: "opencodeRouter.linkedin",
      summary: `Deleted LinkedIn identity (${identityId})`,
      timestamp: Date.now(),
    });
    return jsonResponse(response);
  });

  addRoute(routes, "GET", "/workspace/:id/opencode-router/identities/twitch", "client", async (ctx) => {
    requireClientScope(ctx, "collaborator");
    const workspace = await resolveWorkspace(config, ctx.params.id);
    const workspaceIdentityId = normalizeOpenCodeRouterIdentityId(workspace.id);
    const healthPortParam = parseInteger(ctx.url.searchParams.get("healthPort") ?? undefined);
    const port = healthPortParam ?? resolveOpenCodeRouterHealthPort();
    const requestHost = ctx.url.hostname;
    const apply = await tryFetchOpenCodeRouterHealth("GET", "/identities/twitch", { port, requestHost, timeoutMs: 2_000 });
    if (apply.applied && apply.body && typeof apply.body === "object") {
      const payload = apply.body as Record<string, unknown>;
      const rawItems = (payload as any).items;
      if (Array.isArray(rawItems)) {
        const items = rawItems
          .filter((entry): entry is Record<string, unknown> => Boolean(entry && typeof entry === "object" && !Array.isArray(entry)))
          .map((entry) => ({
            id: normalizeOpenCodeRouterIdentityId(entry.id),
            enabled: entry.enabled === undefined ? true : entry.enabled === true || entry.enabled === "true",
            running: entry.running === true || entry.running === "true",
          }))
          .filter((item) => item.id === workspaceIdentityId);
        return jsonResponse({ ...payload, items });
      }
      return jsonResponse(payload);
    }
    const current = await readOpenCodeRouterConfigFile(resolveOpenCodeRouterConfigPath());
    const channels = ensurePlainObject(current.channels);
    const twitch = ensurePlainObject(channels.twitch);
    const accountsRaw = (twitch as any).accounts;
    const accounts = Array.isArray(accountsRaw) ? (accountsRaw as unknown[]) : [];
    const items = accounts
      .filter((entry): entry is Record<string, unknown> => Boolean(entry && typeof entry === "object" && !Array.isArray(entry)))
      .map((entry) => ({
        id: normalizeOpenCodeRouterIdentityId(entry.id),
        enabled: entry.enabled === undefined ? true : entry.enabled === true || entry.enabled === "true",
        running: false,
      }))
      .filter((item) => item.id === workspaceIdentityId);
    return jsonResponse({ ok: true, items });
  });

  addRoute(routes, "POST", "/workspace/:id/opencode-router/identities/twitch", "client", async (ctx) => {
    ensureWritable(config);
    requireClientScope(ctx, "collaborator");
    const workspace = await resolveWorkspace(config, ctx.params.id);
    const body = await readJsonBody(ctx.request);
    const webhookUrl = typeof body.webhookUrl === "string" ? body.webhookUrl.trim() : "";
    const enabled = body.enabled === undefined ? true : body.enabled === true || body.enabled === "true";
    const workspaceIdentityId = normalizeOpenCodeRouterIdentityId(workspace.id);
    const requestedId = typeof body.id === "string" ? normalizeOpenCodeRouterIdentityId(body.id) : "";
    if (requestedId && requestedId !== workspaceIdentityId) {
      throw new ApiError(400, "identity_mismatch", `Identity id is scoped to this workspace (${workspace.id}).`, {
        expected: workspaceIdentityId,
        received: requestedId,
      });
    }
    const identityId = workspaceIdentityId;
    if (identityId === "env") throw new ApiError(400, "invalid_identity", "Identity id 'env' is reserved");
    const healthPort = normalizeHealthPort(body.healthPort);
    const requestHost = ctx.url.hostname;
    if (!webhookUrl) throw new ApiError(400, "token_required", "Twitch webhookUrl is required");
    await requireApproval(ctx, {
      workspaceId: workspace.id,
      action: "opencodeRouter.twitch.identity.upsert",
      summary: `Upsert Twitch identity (${identityId})`,
      paths: [resolveOpenCodeRouterConfigPath()],
    });
    await persistOpenCodeRouterTwitchIdentity({ id: identityId, webhookUrl, enabled, directory: workspace.path });
    const port = healthPort ?? resolveOpenCodeRouterHealthPort();
    const apply = await tryPostOpenCodeRouterHealth(
      "/identities/twitch",
      { id: identityId, webhookUrl, enabled, directory: workspace.path },
      { port, requestHost, timeoutMs: 3_000 },
    );
    const response: Record<string, unknown> = { ok: true, persisted: true, applied: apply.applied, twitch: { id: identityId, enabled } };
    if (apply.body && typeof apply.body === "object") {
      const record = apply.body as Record<string, unknown>;
      if (record.twitch && typeof record.twitch === "object") response.twitch = record.twitch;
    }
    if (!apply.applied) {
      response.applyError = apply.error ?? "OpenCodeRouter did not apply the update";
      if (typeof apply.status === "number") response.applyStatus = apply.status;
    }
    await recordAudit(workspace.path, {
      id: shortId(),
      workspaceId: workspace.id,
      actor: ctx.actor ?? { type: "remote" },
      action: "opencodeRouter.twitch.identity.upsert",
      target: "opencodeRouter.twitch",
      summary: `Upserted Twitch identity (${identityId})`,
      timestamp: Date.now(),
    });
    return jsonResponse(response);
  });

  addRoute(routes, "DELETE", "/workspace/:id/opencode-router/identities/twitch/:identityId", "client", async (ctx) => {
    ensureWritable(config);
    requireClientScope(ctx, "collaborator");
    const workspace = await resolveWorkspace(config, ctx.params.id);
    const workspaceIdentityId = normalizeOpenCodeRouterIdentityId(workspace.id);
    const requestedId = normalizeOpenCodeRouterIdentityId(ctx.params.identityId);
    if (requestedId && requestedId !== workspaceIdentityId) {
      throw new ApiError(400, "identity_mismatch", `Identity id is scoped to this workspace (${workspace.id}).`, {
        expected: workspaceIdentityId,
        received: requestedId,
      });
    }
    const identityId = workspaceIdentityId;
    if (identityId === "env") throw new ApiError(400, "invalid_identity", "Identity id 'env' is reserved");
    await requireApproval(ctx, {
      workspaceId: workspace.id,
      action: "opencodeRouter.twitch.identity.delete",
      summary: `Delete Twitch identity (${identityId})`,
      paths: [resolveOpenCodeRouterConfigPath()],
    });
    const deleted = await deleteOpenCodeRouterTwitchIdentity(identityId);
    const healthPortParam = parseInteger(ctx.url.searchParams.get("healthPort") ?? undefined);
    const port = healthPortParam ?? resolveOpenCodeRouterHealthPort();
    const requestHost = ctx.url.hostname;
    const apply = await tryFetchOpenCodeRouterHealth("DELETE", `/identities/twitch/${encodeURIComponent(identityId)}`, {
      port,
      requestHost,
      timeoutMs: 3_000,
    });
    const response: Record<string, unknown> = { ok: true, persisted: true, deleted, applied: apply.applied, twitch: { id: identityId, deleted } };
    if (apply.body && typeof apply.body === "object") {
      const record = apply.body as Record<string, unknown>;
      if (record.twitch && typeof record.twitch === "object") response.twitch = record.twitch;
    }
    if (!apply.applied) {
      response.applyError = apply.error ?? "OpenCodeRouter did not apply the update";
      if (typeof apply.status === "number") response.applyStatus = apply.status;
    }
    await recordAudit(workspace.path, {
      id: shortId(),
      workspaceId: workspace.id,
      actor: ctx.actor ?? { type: "remote" },
      action: "opencodeRouter.twitch.identity.delete",
      target: "opencodeRouter.twitch",
      summary: `Deleted Twitch identity (${identityId})`,
      timestamp: Date.now(),
    });
    return jsonResponse(response);
  });

  addRoute(routes, "GET", "/workspace/:id/opencode-router/identities/irc", "client", async (ctx) => {
    requireClientScope(ctx, "collaborator");
    const workspace = await resolveWorkspace(config, ctx.params.id);
    const workspaceIdentityId = normalizeOpenCodeRouterIdentityId(workspace.id);
    const healthPortParam = parseInteger(ctx.url.searchParams.get("healthPort") ?? undefined);
    const port = healthPortParam ?? resolveOpenCodeRouterHealthPort();
    const requestHost = ctx.url.hostname;
    const apply = await tryFetchOpenCodeRouterHealth("GET", "/identities/irc", { port, requestHost, timeoutMs: 2_000 });
    if (apply.applied && apply.body && typeof apply.body === "object") {
      const payload = apply.body as Record<string, unknown>;
      const rawItems = (payload as any).items;
      if (Array.isArray(rawItems)) {
        const items = rawItems
          .filter((entry): entry is Record<string, unknown> => Boolean(entry && typeof entry === "object" && !Array.isArray(entry)))
          .map((entry) => ({ id: normalizeOpenCodeRouterIdentityId(entry.id), enabled: entry.enabled === undefined ? true : entry.enabled === true || entry.enabled === "true", running: entry.running === true || entry.running === "true" }))
          .filter((item) => item.id === workspaceIdentityId);
        return jsonResponse({ ...payload, items });
      }
      return jsonResponse(payload);
    }
    const current = await readOpenCodeRouterConfigFile(resolveOpenCodeRouterConfigPath());
    const channels = ensurePlainObject(current.channels);
    const irc = ensurePlainObject(channels.irc);
    const accountsRaw = (irc as any).accounts;
    const accounts = Array.isArray(accountsRaw) ? (accountsRaw as unknown[]) : [];
    const items = accounts
      .filter((entry): entry is Record<string, unknown> => Boolean(entry && typeof entry === "object" && !Array.isArray(entry)))
      .map((entry) => ({ id: normalizeOpenCodeRouterIdentityId(entry.id), enabled: entry.enabled === undefined ? true : entry.enabled === true || entry.enabled === "true", running: false }))
      .filter((item) => item.id === workspaceIdentityId);
    return jsonResponse({ ok: true, items });
  });

  addRoute(routes, "POST", "/workspace/:id/opencode-router/identities/irc", "client", async (ctx) => {
    ensureWritable(config);
    requireClientScope(ctx, "collaborator");
    const workspace = await resolveWorkspace(config, ctx.params.id);
    const body = await readJsonBody(ctx.request);
    const webhookUrl = typeof body.webhookUrl === "string" ? body.webhookUrl.trim() : "";
    const enabled = body.enabled === undefined ? true : body.enabled === true || body.enabled === "true";
    const workspaceIdentityId = normalizeOpenCodeRouterIdentityId(workspace.id);
    const requestedId = typeof body.id === "string" ? normalizeOpenCodeRouterIdentityId(body.id) : "";
    if (requestedId && requestedId !== workspaceIdentityId) throw new ApiError(400, "identity_mismatch", `Identity id is scoped to this workspace (${workspace.id}).`, { expected: workspaceIdentityId, received: requestedId });
    const identityId = workspaceIdentityId;
    if (identityId === "env") throw new ApiError(400, "invalid_identity", "Identity id 'env' is reserved");
    const healthPort = normalizeHealthPort(body.healthPort);
    const requestHost = ctx.url.hostname;
    if (!webhookUrl) throw new ApiError(400, "token_required", "IRC webhookUrl is required");
    await requireApproval(ctx, { workspaceId: workspace.id, action: "opencodeRouter.irc.identity.upsert", summary: `Upsert IRC identity (${identityId})`, paths: [resolveOpenCodeRouterConfigPath()] });
    await persistOpenCodeRouterIrcIdentity({ id: identityId, webhookUrl, enabled, directory: workspace.path });
    const port = healthPort ?? resolveOpenCodeRouterHealthPort();
    const apply = await tryPostOpenCodeRouterHealth("/identities/irc", { id: identityId, webhookUrl, enabled, directory: workspace.path }, { port, requestHost, timeoutMs: 3_000 });
    const response: Record<string, unknown> = { ok: true, persisted: true, applied: apply.applied, irc: { id: identityId, enabled } };
    if (apply.body && typeof apply.body === "object") {
      const record = apply.body as Record<string, unknown>;
      if (record.irc && typeof record.irc === "object") response.irc = record.irc;
    }
    if (!apply.applied) {
      response.applyError = apply.error ?? "OpenCodeRouter did not apply the update";
      if (typeof apply.status === "number") response.applyStatus = apply.status;
    }
    await recordAudit(workspace.path, { id: shortId(), workspaceId: workspace.id, actor: ctx.actor ?? { type: "remote" }, action: "opencodeRouter.irc.identity.upsert", target: "opencodeRouter.irc", summary: `Upserted IRC identity (${identityId})`, timestamp: Date.now() });
    return jsonResponse(response);
  });

  addRoute(routes, "DELETE", "/workspace/:id/opencode-router/identities/irc/:identityId", "client", async (ctx) => {
    ensureWritable(config);
    requireClientScope(ctx, "collaborator");
    const workspace = await resolveWorkspace(config, ctx.params.id);
    const workspaceIdentityId = normalizeOpenCodeRouterIdentityId(workspace.id);
    const requestedId = normalizeOpenCodeRouterIdentityId(ctx.params.identityId);
    if (requestedId && requestedId !== workspaceIdentityId) throw new ApiError(400, "identity_mismatch", `Identity id is scoped to this workspace (${workspace.id}).`, { expected: workspaceIdentityId, received: requestedId });
    const identityId = workspaceIdentityId;
    if (identityId === "env") throw new ApiError(400, "invalid_identity", "Identity id 'env' is reserved");
    await requireApproval(ctx, { workspaceId: workspace.id, action: "opencodeRouter.irc.identity.delete", summary: `Delete IRC identity (${identityId})`, paths: [resolveOpenCodeRouterConfigPath()] });
    const deleted = await deleteOpenCodeRouterIrcIdentity(identityId);
    const healthPortParam = parseInteger(ctx.url.searchParams.get("healthPort") ?? undefined);
    const port = healthPortParam ?? resolveOpenCodeRouterHealthPort();
    const requestHost = ctx.url.hostname;
    const apply = await tryFetchOpenCodeRouterHealth("DELETE", `/identities/irc/${encodeURIComponent(identityId)}`, { port, requestHost, timeoutMs: 3_000 });
    const response: Record<string, unknown> = { ok: true, persisted: true, deleted, applied: apply.applied, irc: { id: identityId, deleted } };
    if (apply.body && typeof apply.body === "object") {
      const record = apply.body as Record<string, unknown>;
      if (record.irc && typeof record.irc === "object") response.irc = record.irc;
    }
    if (!apply.applied) {
      response.applyError = apply.error ?? "OpenCodeRouter did not apply the update";
      if (typeof apply.status === "number") response.applyStatus = apply.status;
    }
    await recordAudit(workspace.path, { id: shortId(), workspaceId: workspace.id, actor: ctx.actor ?? { type: "remote" }, action: "opencodeRouter.irc.identity.delete", target: "opencodeRouter.irc", summary: `Deleted IRC identity (${identityId})`, timestamp: Date.now() });
    return jsonResponse(response);
  });

  addRoute(routes, "GET", "/workspace/:id/opencode-router/identities/xmpp", "client", async (ctx) => {
    requireClientScope(ctx, "collaborator");
    const workspace = await resolveWorkspace(config, ctx.params.id);
    const workspaceIdentityId = normalizeOpenCodeRouterIdentityId(workspace.id);
    const healthPortParam = parseInteger(ctx.url.searchParams.get("healthPort") ?? undefined);
    const port = healthPortParam ?? resolveOpenCodeRouterHealthPort();
    const requestHost = ctx.url.hostname;
    const apply = await tryFetchOpenCodeRouterHealth("GET", "/identities/xmpp", { port, requestHost, timeoutMs: 2_000 });
    if (apply.applied && apply.body && typeof apply.body === "object") {
      const payload = apply.body as Record<string, unknown>;
      const rawItems = (payload as any).items;
      if (Array.isArray(rawItems)) {
        const items = rawItems
          .filter((entry): entry is Record<string, unknown> => Boolean(entry && typeof entry === "object" && !Array.isArray(entry)))
          .map((entry) => ({ id: normalizeOpenCodeRouterIdentityId(entry.id), enabled: entry.enabled === undefined ? true : entry.enabled === true || entry.enabled === "true", running: entry.running === true || entry.running === "true" }))
          .filter((item) => item.id === workspaceIdentityId);
        return jsonResponse({ ...payload, items });
      }
      return jsonResponse(payload);
    }
    const current = await readOpenCodeRouterConfigFile(resolveOpenCodeRouterConfigPath());
    const channels = ensurePlainObject(current.channels);
    const xmpp = ensurePlainObject(channels.xmpp);
    const accountsRaw = (xmpp as any).accounts;
    const accounts = Array.isArray(accountsRaw) ? (accountsRaw as unknown[]) : [];
    const items = accounts
      .filter((entry): entry is Record<string, unknown> => Boolean(entry && typeof entry === "object" && !Array.isArray(entry)))
      .map((entry) => ({ id: normalizeOpenCodeRouterIdentityId(entry.id), enabled: entry.enabled === undefined ? true : entry.enabled === true || entry.enabled === "true", running: false }))
      .filter((item) => item.id === workspaceIdentityId);
    return jsonResponse({ ok: true, items });
  });

  addRoute(routes, "POST", "/workspace/:id/opencode-router/identities/xmpp", "client", async (ctx) => {
    ensureWritable(config);
    requireClientScope(ctx, "collaborator");
    const workspace = await resolveWorkspace(config, ctx.params.id);
    const body = await readJsonBody(ctx.request);
    const webhookUrl = typeof body.webhookUrl === "string" ? body.webhookUrl.trim() : "";
    const enabled = body.enabled === undefined ? true : body.enabled === true || body.enabled === "true";
    const workspaceIdentityId = normalizeOpenCodeRouterIdentityId(workspace.id);
    const requestedId = typeof body.id === "string" ? normalizeOpenCodeRouterIdentityId(body.id) : "";
    if (requestedId && requestedId !== workspaceIdentityId) throw new ApiError(400, "identity_mismatch", `Identity id is scoped to this workspace (${workspace.id}).`, { expected: workspaceIdentityId, received: requestedId });
    const identityId = workspaceIdentityId;
    if (identityId === "env") throw new ApiError(400, "invalid_identity", "Identity id 'env' is reserved");
    const healthPort = normalizeHealthPort(body.healthPort);
    const requestHost = ctx.url.hostname;
    if (!webhookUrl) throw new ApiError(400, "token_required", "XMPP webhookUrl is required");
    await requireApproval(ctx, { workspaceId: workspace.id, action: "opencodeRouter.xmpp.identity.upsert", summary: `Upsert XMPP identity (${identityId})`, paths: [resolveOpenCodeRouterConfigPath()] });
    await persistOpenCodeRouterXmppIdentity({ id: identityId, webhookUrl, enabled, directory: workspace.path });
    const port = healthPort ?? resolveOpenCodeRouterHealthPort();
    const apply = await tryPostOpenCodeRouterHealth("/identities/xmpp", { id: identityId, webhookUrl, enabled, directory: workspace.path }, { port, requestHost, timeoutMs: 3_000 });
    const response: Record<string, unknown> = { ok: true, persisted: true, applied: apply.applied, xmpp: { id: identityId, enabled } };
    if (apply.body && typeof apply.body === "object") {
      const record = apply.body as Record<string, unknown>;
      if (record.xmpp && typeof record.xmpp === "object") response.xmpp = record.xmpp;
    }
    if (!apply.applied) {
      response.applyError = apply.error ?? "OpenCodeRouter did not apply the update";
      if (typeof apply.status === "number") response.applyStatus = apply.status;
    }
    await recordAudit(workspace.path, { id: shortId(), workspaceId: workspace.id, actor: ctx.actor ?? { type: "remote" }, action: "opencodeRouter.xmpp.identity.upsert", target: "opencodeRouter.xmpp", summary: `Upserted XMPP identity (${identityId})`, timestamp: Date.now() });
    return jsonResponse(response);
  });

  addRoute(routes, "DELETE", "/workspace/:id/opencode-router/identities/xmpp/:identityId", "client", async (ctx) => {
    ensureWritable(config);
    requireClientScope(ctx, "collaborator");
    const workspace = await resolveWorkspace(config, ctx.params.id);
    const workspaceIdentityId = normalizeOpenCodeRouterIdentityId(workspace.id);
    const requestedId = normalizeOpenCodeRouterIdentityId(ctx.params.identityId);
    if (requestedId && requestedId !== workspaceIdentityId) throw new ApiError(400, "identity_mismatch", `Identity id is scoped to this workspace (${workspace.id}).`, { expected: workspaceIdentityId, received: requestedId });
    const identityId = workspaceIdentityId;
    if (identityId === "env") throw new ApiError(400, "invalid_identity", "Identity id 'env' is reserved");
    await requireApproval(ctx, { workspaceId: workspace.id, action: "opencodeRouter.xmpp.identity.delete", summary: `Delete XMPP identity (${identityId})`, paths: [resolveOpenCodeRouterConfigPath()] });
    const deleted = await deleteOpenCodeRouterXmppIdentity(identityId);
    const healthPortParam = parseInteger(ctx.url.searchParams.get("healthPort") ?? undefined);
    const port = healthPortParam ?? resolveOpenCodeRouterHealthPort();
    const requestHost = ctx.url.hostname;
    const apply = await tryFetchOpenCodeRouterHealth("DELETE", `/identities/xmpp/${encodeURIComponent(identityId)}`, { port, requestHost, timeoutMs: 3_000 });
    const response: Record<string, unknown> = { ok: true, persisted: true, deleted, applied: apply.applied, xmpp: { id: identityId, deleted } };
    if (apply.body && typeof apply.body === "object") {
      const record = apply.body as Record<string, unknown>;
      if (record.xmpp && typeof record.xmpp === "object") response.xmpp = record.xmpp;
    }
    if (!apply.applied) {
      response.applyError = apply.error ?? "OpenCodeRouter did not apply the update";
      if (typeof apply.status === "number") response.applyStatus = apply.status;
    }
    await recordAudit(workspace.path, { id: shortId(), workspaceId: workspace.id, actor: ctx.actor ?? { type: "remote" }, action: "opencodeRouter.xmpp.identity.delete", target: "opencodeRouter.xmpp", summary: `Deleted XMPP identity (${identityId})`, timestamp: Date.now() });
    return jsonResponse(response);
  });

  addRoute(routes, "GET", "/workspace/:id/opencode-router/identities/guilded", "client", async (ctx) => {
    requireClientScope(ctx, "collaborator");
    const workspace = await resolveWorkspace(config, ctx.params.id);
    const workspaceIdentityId = normalizeOpenCodeRouterIdentityId(workspace.id);
    const healthPortParam = parseInteger(ctx.url.searchParams.get("healthPort") ?? undefined);
    const port = healthPortParam ?? resolveOpenCodeRouterHealthPort();
    const requestHost = ctx.url.hostname;
    const apply = await tryFetchOpenCodeRouterHealth("GET", "/identities/guilded", { port, requestHost, timeoutMs: 2_000 });
    if (apply.applied && apply.body && typeof apply.body === "object") {
      const payload = apply.body as Record<string, unknown>;
      const rawItems = (payload as any).items;
      if (Array.isArray(rawItems)) {
        const items = rawItems
          .filter((entry): entry is Record<string, unknown> => Boolean(entry && typeof entry === "object" && !Array.isArray(entry)))
          .map((entry) => ({ id: normalizeOpenCodeRouterIdentityId(entry.id), enabled: entry.enabled === undefined ? true : entry.enabled === true || entry.enabled === "true", running: entry.running === true || entry.running === "true" }))
          .filter((item) => item.id === workspaceIdentityId);
        return jsonResponse({ ...payload, items });
      }
      return jsonResponse(payload);
    }
    const current = await readOpenCodeRouterConfigFile(resolveOpenCodeRouterConfigPath());
    const channels = ensurePlainObject(current.channels);
    const guilded = ensurePlainObject(channels.guilded);
    const accountsRaw = (guilded as any).accounts;
    const accounts = Array.isArray(accountsRaw) ? (accountsRaw as unknown[]) : [];
    const items = accounts
      .filter((entry): entry is Record<string, unknown> => Boolean(entry && typeof entry === "object" && !Array.isArray(entry)))
      .map((entry) => ({ id: normalizeOpenCodeRouterIdentityId(entry.id), enabled: entry.enabled === undefined ? true : entry.enabled === true || entry.enabled === "true", running: false }))
      .filter((item) => item.id === workspaceIdentityId);
    return jsonResponse({ ok: true, items });
  });

  addRoute(routes, "POST", "/workspace/:id/opencode-router/identities/guilded", "client", async (ctx) => {
    ensureWritable(config);
    requireClientScope(ctx, "collaborator");
    const workspace = await resolveWorkspace(config, ctx.params.id);
    const body = await readJsonBody(ctx.request);
    const webhookUrl = typeof body.webhookUrl === "string" ? body.webhookUrl.trim() : "";
    const enabled = body.enabled === undefined ? true : body.enabled === true || body.enabled === "true";
    const workspaceIdentityId = normalizeOpenCodeRouterIdentityId(workspace.id);
    const requestedId = typeof body.id === "string" ? normalizeOpenCodeRouterIdentityId(body.id) : "";
    if (requestedId && requestedId !== workspaceIdentityId) throw new ApiError(400, "identity_mismatch", `Identity id is scoped to this workspace (${workspace.id}).`, { expected: workspaceIdentityId, received: requestedId });
    const identityId = workspaceIdentityId;
    if (identityId === "env") throw new ApiError(400, "invalid_identity", "Identity id 'env' is reserved");
    const healthPort = normalizeHealthPort(body.healthPort);
    const requestHost = ctx.url.hostname;
    if (!webhookUrl) throw new ApiError(400, "token_required", "Guilded webhookUrl is required");
    await requireApproval(ctx, { workspaceId: workspace.id, action: "opencodeRouter.guilded.identity.upsert", summary: `Upsert Guilded identity (${identityId})`, paths: [resolveOpenCodeRouterConfigPath()] });
    await persistOpenCodeRouterGuildedIdentity({ id: identityId, webhookUrl, enabled, directory: workspace.path });
    const port = healthPort ?? resolveOpenCodeRouterHealthPort();
    const apply = await tryPostOpenCodeRouterHealth("/identities/guilded", { id: identityId, webhookUrl, enabled, directory: workspace.path }, { port, requestHost, timeoutMs: 3_000 });
    const response: Record<string, unknown> = { ok: true, persisted: true, applied: apply.applied, guilded: { id: identityId, enabled } };
    if (apply.body && typeof apply.body === "object") {
      const record = apply.body as Record<string, unknown>;
      if (record.guilded && typeof record.guilded === "object") response.guilded = record.guilded;
    }
    if (!apply.applied) {
      response.applyError = apply.error ?? "OpenCodeRouter did not apply the update";
      if (typeof apply.status === "number") response.applyStatus = apply.status;
    }
    await recordAudit(workspace.path, { id: shortId(), workspaceId: workspace.id, actor: ctx.actor ?? { type: "remote" }, action: "opencodeRouter.guilded.identity.upsert", target: "opencodeRouter.guilded", summary: `Upserted Guilded identity (${identityId})`, timestamp: Date.now() });
    return jsonResponse(response);
  });

  addRoute(routes, "DELETE", "/workspace/:id/opencode-router/identities/guilded/:identityId", "client", async (ctx) => {
    ensureWritable(config);
    requireClientScope(ctx, "collaborator");
    const workspace = await resolveWorkspace(config, ctx.params.id);
    const workspaceIdentityId = normalizeOpenCodeRouterIdentityId(workspace.id);
    const requestedId = normalizeOpenCodeRouterIdentityId(ctx.params.identityId);
    if (requestedId && requestedId !== workspaceIdentityId) throw new ApiError(400, "identity_mismatch", `Identity id is scoped to this workspace (${workspace.id}).`, { expected: workspaceIdentityId, received: requestedId });
    const identityId = workspaceIdentityId;
    if (identityId === "env") throw new ApiError(400, "invalid_identity", "Identity id 'env' is reserved");
    await requireApproval(ctx, { workspaceId: workspace.id, action: "opencodeRouter.guilded.identity.delete", summary: `Delete Guilded identity (${identityId})`, paths: [resolveOpenCodeRouterConfigPath()] });
    const deleted = await deleteOpenCodeRouterGuildedIdentity(identityId);
    const healthPortParam = parseInteger(ctx.url.searchParams.get("healthPort") ?? undefined);
    const port = healthPortParam ?? resolveOpenCodeRouterHealthPort();
    const requestHost = ctx.url.hostname;
    const apply = await tryFetchOpenCodeRouterHealth("DELETE", `/identities/guilded/${encodeURIComponent(identityId)}`, { port, requestHost, timeoutMs: 3_000 });
    const response: Record<string, unknown> = { ok: true, persisted: true, deleted, applied: apply.applied, guilded: { id: identityId, deleted } };
    if (apply.body && typeof apply.body === "object") {
      const record = apply.body as Record<string, unknown>;
      if (record.guilded && typeof record.guilded === "object") response.guilded = record.guilded;
    }
    if (!apply.applied) {
      response.applyError = apply.error ?? "OpenCodeRouter did not apply the update";
      if (typeof apply.status === "number") response.applyStatus = apply.status;
    }
    await recordAudit(workspace.path, { id: shortId(), workspaceId: workspace.id, actor: ctx.actor ?? { type: "remote" }, action: "opencodeRouter.guilded.identity.delete", target: "opencodeRouter.guilded", summary: `Deleted Guilded identity (${identityId})`, timestamp: Date.now() });
    return jsonResponse(response);
  });

  addRoute(routes, "GET", "/workspace/:id/opencode-router/identities/revolt", "client", async (ctx) => {
    requireClientScope(ctx, "collaborator");
    const workspace = await resolveWorkspace(config, ctx.params.id);
    const workspaceIdentityId = normalizeOpenCodeRouterIdentityId(workspace.id);
    const healthPortParam = parseInteger(ctx.url.searchParams.get("healthPort") ?? undefined);
    const port = healthPortParam ?? resolveOpenCodeRouterHealthPort();
    const requestHost = ctx.url.hostname;
    const apply = await tryFetchOpenCodeRouterHealth("GET", "/identities/revolt", { port, requestHost, timeoutMs: 2_000 });
    if (apply.applied && apply.body && typeof apply.body === "object") {
      const payload = apply.body as Record<string, unknown>;
      const rawItems = (payload as any).items;
      if (Array.isArray(rawItems)) {
        const items = rawItems.filter((entry): entry is Record<string, unknown> => Boolean(entry && typeof entry === "object" && !Array.isArray(entry))).map((entry) => ({ id: normalizeOpenCodeRouterIdentityId(entry.id), enabled: entry.enabled === undefined ? true : entry.enabled === true || entry.enabled === "true", running: entry.running === true || entry.running === "true" })).filter((item) => item.id === workspaceIdentityId);
        return jsonResponse({ ...payload, items });
      }
      return jsonResponse(payload);
    }
    const current = await readOpenCodeRouterConfigFile(resolveOpenCodeRouterConfigPath());
    const channels = ensurePlainObject(current.channels);
    const revolt = ensurePlainObject(channels.revolt);
    const accountsRaw = (revolt as any).accounts;
    const accounts = Array.isArray(accountsRaw) ? (accountsRaw as unknown[]) : [];
    const items = accounts.filter((entry): entry is Record<string, unknown> => Boolean(entry && typeof entry === "object" && !Array.isArray(entry))).map((entry) => ({ id: normalizeOpenCodeRouterIdentityId(entry.id), enabled: entry.enabled === undefined ? true : entry.enabled === true || entry.enabled === "true", running: false })).filter((item) => item.id === workspaceIdentityId);
    return jsonResponse({ ok: true, items });
  });

  addRoute(routes, "POST", "/workspace/:id/opencode-router/identities/revolt", "client", async (ctx) => {
    ensureWritable(config);
    requireClientScope(ctx, "collaborator");
    const workspace = await resolveWorkspace(config, ctx.params.id);
    const body = await readJsonBody(ctx.request);
    const webhookUrl = typeof body.webhookUrl === "string" ? body.webhookUrl.trim() : "";
    const enabled = body.enabled === undefined ? true : body.enabled === true || body.enabled === "true";
    const workspaceIdentityId = normalizeOpenCodeRouterIdentityId(workspace.id);
    const requestedId = typeof body.id === "string" ? normalizeOpenCodeRouterIdentityId(body.id) : "";
    if (requestedId && requestedId !== workspaceIdentityId) throw new ApiError(400, "identity_mismatch", `Identity id is scoped to this workspace (${workspace.id}).`, { expected: workspaceIdentityId, received: requestedId });
    const identityId = workspaceIdentityId;
    if (identityId === "env") throw new ApiError(400, "invalid_identity", "Identity id 'env' is reserved");
    const healthPort = normalizeHealthPort(body.healthPort);
    const requestHost = ctx.url.hostname;
    if (!webhookUrl) throw new ApiError(400, "token_required", "Revolt webhookUrl is required");
    await requireApproval(ctx, { workspaceId: workspace.id, action: "opencodeRouter.revolt.identity.upsert", summary: `Upsert Revolt identity (${identityId})`, paths: [resolveOpenCodeRouterConfigPath()] });
    await persistOpenCodeRouterRevoltIdentity({ id: identityId, webhookUrl, enabled, directory: workspace.path });
    const port = healthPort ?? resolveOpenCodeRouterHealthPort();
    const apply = await tryPostOpenCodeRouterHealth("/identities/revolt", { id: identityId, webhookUrl, enabled, directory: workspace.path }, { port, requestHost, timeoutMs: 3_000 });
    const response: Record<string, unknown> = { ok: true, persisted: true, applied: apply.applied, revolt: { id: identityId, enabled } };
    if (apply.body && typeof apply.body === "object") {
      const record = apply.body as Record<string, unknown>;
      if (record.revolt && typeof record.revolt === "object") response.revolt = record.revolt;
    }
    if (!apply.applied) {
      response.applyError = apply.error ?? "OpenCodeRouter did not apply the update";
      if (typeof apply.status === "number") response.applyStatus = apply.status;
    }
    await recordAudit(workspace.path, { id: shortId(), workspaceId: workspace.id, actor: ctx.actor ?? { type: "remote" }, action: "opencodeRouter.revolt.identity.upsert", target: "opencodeRouter.revolt", summary: `Upserted Revolt identity (${identityId})`, timestamp: Date.now() });
    return jsonResponse(response);
  });

  addRoute(routes, "DELETE", "/workspace/:id/opencode-router/identities/revolt/:identityId", "client", async (ctx) => {
    ensureWritable(config);
    requireClientScope(ctx, "collaborator");
    const workspace = await resolveWorkspace(config, ctx.params.id);
    const workspaceIdentityId = normalizeOpenCodeRouterIdentityId(workspace.id);
    const requestedId = normalizeOpenCodeRouterIdentityId(ctx.params.identityId);
    if (requestedId && requestedId !== workspaceIdentityId) throw new ApiError(400, "identity_mismatch", `Identity id is scoped to this workspace (${workspace.id}).`, { expected: workspaceIdentityId, received: requestedId });
    const identityId = workspaceIdentityId;
    if (identityId === "env") throw new ApiError(400, "invalid_identity", "Identity id 'env' is reserved");
    await requireApproval(ctx, { workspaceId: workspace.id, action: "opencodeRouter.revolt.identity.delete", summary: `Delete Revolt identity (${identityId})`, paths: [resolveOpenCodeRouterConfigPath()] });
    const deleted = await deleteOpenCodeRouterRevoltIdentity(identityId);
    const healthPortParam = parseInteger(ctx.url.searchParams.get("healthPort") ?? undefined);
    const port = healthPortParam ?? resolveOpenCodeRouterHealthPort();
    const requestHost = ctx.url.hostname;
    const apply = await tryFetchOpenCodeRouterHealth("DELETE", `/identities/revolt/${encodeURIComponent(identityId)}`, { port, requestHost, timeoutMs: 3_000 });
    const response: Record<string, unknown> = { ok: true, persisted: true, deleted, applied: apply.applied, revolt: { id: identityId, deleted } };
    if (apply.body && typeof apply.body === "object") {
      const record = apply.body as Record<string, unknown>;
      if (record.revolt && typeof record.revolt === "object") response.revolt = record.revolt;
    }
    if (!apply.applied) {
      response.applyError = apply.error ?? "OpenCodeRouter did not apply the update";
      if (typeof apply.status === "number") response.applyStatus = apply.status;
    }
    await recordAudit(workspace.path, { id: shortId(), workspaceId: workspace.id, actor: ctx.actor ?? { type: "remote" }, action: "opencodeRouter.revolt.identity.delete", target: "opencodeRouter.revolt", summary: `Deleted Revolt identity (${identityId})`, timestamp: Date.now() });
    return jsonResponse(response);
  });

  addRoute(routes, "GET", "/workspace/:id/opencode-router/identities/keybase", "client", async (ctx) => {
    requireClientScope(ctx, "collaborator");
    const workspace = await resolveWorkspace(config, ctx.params.id);
    const workspaceIdentityId = normalizeOpenCodeRouterIdentityId(workspace.id);
    const healthPortParam = parseInteger(ctx.url.searchParams.get("healthPort") ?? undefined);
    const port = healthPortParam ?? resolveOpenCodeRouterHealthPort();
    const requestHost = ctx.url.hostname;
    const apply = await tryFetchOpenCodeRouterHealth("GET", "/identities/keybase", { port, requestHost, timeoutMs: 2_000 });
    if (apply.applied && apply.body && typeof apply.body === "object") {
      const payload = apply.body as Record<string, unknown>;
      const rawItems = (payload as any).items;
      if (Array.isArray(rawItems)) {
        const items = rawItems.filter((entry): entry is Record<string, unknown> => Boolean(entry && typeof entry === "object" && !Array.isArray(entry))).map((entry) => ({ id: normalizeOpenCodeRouterIdentityId(entry.id), enabled: entry.enabled === undefined ? true : entry.enabled === true || entry.enabled === "true", running: entry.running === true || entry.running === "true" })).filter((item) => item.id === workspaceIdentityId);
        return jsonResponse({ ...payload, items });
      }
      return jsonResponse(payload);
    }
    const current = await readOpenCodeRouterConfigFile(resolveOpenCodeRouterConfigPath());
    const channels = ensurePlainObject(current.channels);
    const keybase = ensurePlainObject(channels.keybase);
    const accountsRaw = (keybase as any).accounts;
    const accounts = Array.isArray(accountsRaw) ? (accountsRaw as unknown[]) : [];
    const items = accounts.filter((entry): entry is Record<string, unknown> => Boolean(entry && typeof entry === "object" && !Array.isArray(entry))).map((entry) => ({ id: normalizeOpenCodeRouterIdentityId(entry.id), enabled: entry.enabled === undefined ? true : entry.enabled === true || entry.enabled === "true", running: false })).filter((item) => item.id === workspaceIdentityId);
    return jsonResponse({ ok: true, items });
  });

  addRoute(routes, "POST", "/workspace/:id/opencode-router/identities/keybase", "client", async (ctx) => {
    ensureWritable(config);
    requireClientScope(ctx, "collaborator");
    const workspace = await resolveWorkspace(config, ctx.params.id);
    const body = await readJsonBody(ctx.request);
    const webhookUrl = typeof body.webhookUrl === "string" ? body.webhookUrl.trim() : "";
    const enabled = body.enabled === undefined ? true : body.enabled === true || body.enabled === "true";
    const workspaceIdentityId = normalizeOpenCodeRouterIdentityId(workspace.id);
    const requestedId = typeof body.id === "string" ? normalizeOpenCodeRouterIdentityId(body.id) : "";
    if (requestedId && requestedId !== workspaceIdentityId) throw new ApiError(400, "identity_mismatch", `Identity id is scoped to this workspace (${workspace.id}).`, { expected: workspaceIdentityId, received: requestedId });
    const identityId = workspaceIdentityId;
    if (identityId === "env") throw new ApiError(400, "invalid_identity", "Identity id 'env' is reserved");
    const healthPort = normalizeHealthPort(body.healthPort);
    const requestHost = ctx.url.hostname;
    if (!webhookUrl) throw new ApiError(400, "token_required", "Keybase webhookUrl is required");
    await requireApproval(ctx, { workspaceId: workspace.id, action: "opencodeRouter.keybase.identity.upsert", summary: `Upsert Keybase identity (${identityId})`, paths: [resolveOpenCodeRouterConfigPath()] });
    await persistOpenCodeRouterKeybaseIdentity({ id: identityId, webhookUrl, enabled, directory: workspace.path });
    const port = healthPort ?? resolveOpenCodeRouterHealthPort();
    const apply = await tryPostOpenCodeRouterHealth("/identities/keybase", { id: identityId, webhookUrl, enabled, directory: workspace.path }, { port, requestHost, timeoutMs: 3_000 });
    const response: Record<string, unknown> = { ok: true, persisted: true, applied: apply.applied, keybase: { id: identityId, enabled } };
    if (apply.body && typeof apply.body === "object") {
      const record = apply.body as Record<string, unknown>;
      if (record.keybase && typeof record.keybase === "object") response.keybase = record.keybase;
    }
    if (!apply.applied) {
      response.applyError = apply.error ?? "OpenCodeRouter did not apply the update";
      if (typeof apply.status === "number") response.applyStatus = apply.status;
    }
    await recordAudit(workspace.path, { id: shortId(), workspaceId: workspace.id, actor: ctx.actor ?? { type: "remote" }, action: "opencodeRouter.keybase.identity.upsert", target: "opencodeRouter.keybase", summary: `Upserted Keybase identity (${identityId})`, timestamp: Date.now() });
    return jsonResponse(response);
  });

  addRoute(routes, "DELETE", "/workspace/:id/opencode-router/identities/keybase/:identityId", "client", async (ctx) => {
    ensureWritable(config);
    requireClientScope(ctx, "collaborator");
    const workspace = await resolveWorkspace(config, ctx.params.id);
    const workspaceIdentityId = normalizeOpenCodeRouterIdentityId(workspace.id);
    const requestedId = normalizeOpenCodeRouterIdentityId(ctx.params.identityId);
    if (requestedId && requestedId !== workspaceIdentityId) throw new ApiError(400, "identity_mismatch", `Identity id is scoped to this workspace (${workspace.id}).`, { expected: workspaceIdentityId, received: requestedId });
    const identityId = workspaceIdentityId;
    if (identityId === "env") throw new ApiError(400, "invalid_identity", "Identity id 'env' is reserved");
    await requireApproval(ctx, { workspaceId: workspace.id, action: "opencodeRouter.keybase.identity.delete", summary: `Delete Keybase identity (${identityId})`, paths: [resolveOpenCodeRouterConfigPath()] });
    const deleted = await deleteOpenCodeRouterKeybaseIdentity(identityId);
    const healthPortParam = parseInteger(ctx.url.searchParams.get("healthPort") ?? undefined);
    const port = healthPortParam ?? resolveOpenCodeRouterHealthPort();
    const requestHost = ctx.url.hostname;
    const apply = await tryFetchOpenCodeRouterHealth("DELETE", `/identities/keybase/${encodeURIComponent(identityId)}`, { port, requestHost, timeoutMs: 3_000 });
    const response: Record<string, unknown> = { ok: true, persisted: true, deleted, applied: apply.applied, keybase: { id: identityId, deleted } };
    if (apply.body && typeof apply.body === "object") {
      const record = apply.body as Record<string, unknown>;
      if (record.keybase && typeof record.keybase === "object") response.keybase = record.keybase;
    }
    if (!apply.applied) {
      response.applyError = apply.error ?? "OpenCodeRouter did not apply the update";
      if (typeof apply.status === "number") response.applyStatus = apply.status;
    }
    await recordAudit(workspace.path, { id: shortId(), workspaceId: workspace.id, actor: ctx.actor ?? { type: "remote" }, action: "opencodeRouter.keybase.identity.delete", target: "opencodeRouter.keybase", summary: `Deleted Keybase identity (${identityId})`, timestamp: Date.now() });
    return jsonResponse(response);
  });

  addRoute(routes, "GET", "/workspace/:id/opencode-router/identities/discourse", "client", async (ctx) => {
    requireClientScope(ctx, "collaborator");
    const workspace = await resolveWorkspace(config, ctx.params.id);
    const workspaceIdentityId = normalizeOpenCodeRouterIdentityId(workspace.id);
    const healthPortParam = parseInteger(ctx.url.searchParams.get("healthPort") ?? undefined);
    const port = healthPortParam ?? resolveOpenCodeRouterHealthPort();
    const requestHost = ctx.url.hostname;
    const apply = await tryFetchOpenCodeRouterHealth("GET", "/identities/discourse", { port, requestHost, timeoutMs: 2_000 });
    if (apply.applied && apply.body && typeof apply.body === "object") {
      const payload = apply.body as Record<string, unknown>;
      const rawItems = (payload as any).items;
      if (Array.isArray(rawItems)) {
        const items = rawItems.filter((entry): entry is Record<string, unknown> => Boolean(entry && typeof entry === "object" && !Array.isArray(entry))).map((entry) => ({ id: normalizeOpenCodeRouterIdentityId(entry.id), enabled: entry.enabled === undefined ? true : entry.enabled === true || entry.enabled === "true", running: entry.running === true || entry.running === "true" })).filter((item) => item.id === workspaceIdentityId);
        return jsonResponse({ ...payload, items });
      }
      return jsonResponse(payload);
    }
    const current = await readOpenCodeRouterConfigFile(resolveOpenCodeRouterConfigPath());
    const channels = ensurePlainObject(current.channels);
    const discourse = ensurePlainObject(channels.discourse);
    const accountsRaw = (discourse as any).accounts;
    const accounts = Array.isArray(accountsRaw) ? (accountsRaw as unknown[]) : [];
    const items = accounts.filter((entry): entry is Record<string, unknown> => Boolean(entry && typeof entry === "object" && !Array.isArray(entry))).map((entry) => ({ id: normalizeOpenCodeRouterIdentityId(entry.id), enabled: entry.enabled === undefined ? true : entry.enabled === true || entry.enabled === "true", running: false })).filter((item) => item.id === workspaceIdentityId);
    return jsonResponse({ ok: true, items });
  });

  addRoute(routes, "POST", "/workspace/:id/opencode-router/identities/discourse", "client", async (ctx) => {
    ensureWritable(config);
    requireClientScope(ctx, "collaborator");
    const workspace = await resolveWorkspace(config, ctx.params.id);
    const body = await readJsonBody(ctx.request);
    const webhookUrl = typeof body.webhookUrl === "string" ? body.webhookUrl.trim() : "";
    const enabled = body.enabled === undefined ? true : body.enabled === true || body.enabled === "true";
    const workspaceIdentityId = normalizeOpenCodeRouterIdentityId(workspace.id);
    const requestedId = typeof body.id === "string" ? normalizeOpenCodeRouterIdentityId(body.id) : "";
    if (requestedId && requestedId !== workspaceIdentityId) throw new ApiError(400, "identity_mismatch", `Identity id is scoped to this workspace (${workspace.id}).`, { expected: workspaceIdentityId, received: requestedId });
    const identityId = workspaceIdentityId;
    if (identityId === "env") throw new ApiError(400, "invalid_identity", "Identity id 'env' is reserved");
    const healthPort = normalizeHealthPort(body.healthPort);
    const requestHost = ctx.url.hostname;
    if (!webhookUrl) throw new ApiError(400, "token_required", "Discourse webhookUrl is required");
    await requireApproval(ctx, { workspaceId: workspace.id, action: "opencodeRouter.discourse.identity.upsert", summary: `Upsert Discourse identity (${identityId})`, paths: [resolveOpenCodeRouterConfigPath()] });
    await persistOpenCodeRouterDiscourseIdentity({ id: identityId, webhookUrl, enabled, directory: workspace.path });
    const port = healthPort ?? resolveOpenCodeRouterHealthPort();
    const apply = await tryPostOpenCodeRouterHealth("/identities/discourse", { id: identityId, webhookUrl, enabled, directory: workspace.path }, { port, requestHost, timeoutMs: 3_000 });
    const response: Record<string, unknown> = { ok: true, persisted: true, applied: apply.applied, discourse: { id: identityId, enabled } };
    if (apply.body && typeof apply.body === "object") {
      const record = apply.body as Record<string, unknown>;
      if (record.discourse && typeof record.discourse === "object") response.discourse = record.discourse;
    }
    if (!apply.applied) {
      response.applyError = apply.error ?? "OpenCodeRouter did not apply the update";
      if (typeof apply.status === "number") response.applyStatus = apply.status;
    }
    await recordAudit(workspace.path, { id: shortId(), workspaceId: workspace.id, actor: ctx.actor ?? { type: "remote" }, action: "opencodeRouter.discourse.identity.upsert", target: "opencodeRouter.discourse", summary: `Upserted Discourse identity (${identityId})`, timestamp: Date.now() });
    return jsonResponse(response);
  });

  addRoute(routes, "DELETE", "/workspace/:id/opencode-router/identities/discourse/:identityId", "client", async (ctx) => {
    ensureWritable(config);
    requireClientScope(ctx, "collaborator");
    const workspace = await resolveWorkspace(config, ctx.params.id);
    const workspaceIdentityId = normalizeOpenCodeRouterIdentityId(workspace.id);
    const requestedId = normalizeOpenCodeRouterIdentityId(ctx.params.identityId);
    if (requestedId && requestedId !== workspaceIdentityId) throw new ApiError(400, "identity_mismatch", `Identity id is scoped to this workspace (${workspace.id}).`, { expected: workspaceIdentityId, received: requestedId });
    const identityId = workspaceIdentityId;
    if (identityId === "env") throw new ApiError(400, "invalid_identity", "Identity id 'env' is reserved");
    await requireApproval(ctx, { workspaceId: workspace.id, action: "opencodeRouter.discourse.identity.delete", summary: `Delete Discourse identity (${identityId})`, paths: [resolveOpenCodeRouterConfigPath()] });
    const deleted = await deleteOpenCodeRouterDiscourseIdentity(identityId);
    const healthPortParam = parseInteger(ctx.url.searchParams.get("healthPort") ?? undefined);
    const port = healthPortParam ?? resolveOpenCodeRouterHealthPort();
    const requestHost = ctx.url.hostname;
    const apply = await tryFetchOpenCodeRouterHealth("DELETE", `/identities/discourse/${encodeURIComponent(identityId)}`, { port, requestHost, timeoutMs: 3_000 });
    const response: Record<string, unknown> = { ok: true, persisted: true, deleted, applied: apply.applied, discourse: { id: identityId, deleted } };
    if (apply.body && typeof apply.body === "object") {
      const record = apply.body as Record<string, unknown>;
      if (record.discourse && typeof record.discourse === "object") response.discourse = record.discourse;
    }
    if (!apply.applied) {
      response.applyError = apply.error ?? "OpenCodeRouter did not apply the update";
      if (typeof apply.status === "number") response.applyStatus = apply.status;
    }
    await recordAudit(workspace.path, { id: shortId(), workspaceId: workspace.id, actor: ctx.actor ?? { type: "remote" }, action: "opencodeRouter.discourse.identity.delete", target: "opencodeRouter.discourse", summary: `Deleted Discourse identity (${identityId})`, timestamp: Date.now() });
    return jsonResponse(response);
  });

  addRoute(routes, "GET", "/workspace/:id/opencode-router/identities/gitter", "client", async (ctx) => {
    requireClientScope(ctx, "collaborator");
    const workspace = await resolveWorkspace(config, ctx.params.id);
    const workspaceIdentityId = normalizeOpenCodeRouterIdentityId(workspace.id);
    const healthPortParam = parseInteger(ctx.url.searchParams.get("healthPort") ?? undefined);
    const port = healthPortParam ?? resolveOpenCodeRouterHealthPort();
    const requestHost = ctx.url.hostname;
    const apply = await tryFetchOpenCodeRouterHealth("GET", "/identities/gitter", { port, requestHost, timeoutMs: 2_000 });
    if (apply.applied && apply.body && typeof apply.body === "object") {
      const payload = apply.body as Record<string, unknown>;
      const rawItems = (payload as any).items;
      if (Array.isArray(rawItems)) {
        const items = rawItems.filter((entry): entry is Record<string, unknown> => Boolean(entry && typeof entry === "object" && !Array.isArray(entry))).map((entry) => ({ id: normalizeOpenCodeRouterIdentityId(entry.id), enabled: entry.enabled === undefined ? true : entry.enabled === true || entry.enabled === "true", running: entry.running === true || entry.running === "true" })).filter((item) => item.id === workspaceIdentityId);
        return jsonResponse({ ...payload, items });
      }
      return jsonResponse(payload);
    }
    const current = await readOpenCodeRouterConfigFile(resolveOpenCodeRouterConfigPath());
    const channels = ensurePlainObject(current.channels);
    const gitter = ensurePlainObject(channels.gitter);
    const accountsRaw = (gitter as any).accounts;
    const accounts = Array.isArray(accountsRaw) ? (accountsRaw as unknown[]) : [];
    const items = accounts.filter((entry): entry is Record<string, unknown> => Boolean(entry && typeof entry === "object" && !Array.isArray(entry))).map((entry) => ({ id: normalizeOpenCodeRouterIdentityId(entry.id), enabled: entry.enabled === undefined ? true : entry.enabled === true || entry.enabled === "true", running: false })).filter((item) => item.id === workspaceIdentityId);
    return jsonResponse({ ok: true, items });
  });

  addRoute(routes, "POST", "/workspace/:id/opencode-router/identities/gitter", "client", async (ctx) => {
    ensureWritable(config); requireClientScope(ctx, "collaborator");
    const workspace = await resolveWorkspace(config, ctx.params.id);
    const body = await readJsonBody(ctx.request);
    const webhookUrl = typeof body.webhookUrl === "string" ? body.webhookUrl.trim() : "";
    const enabled = body.enabled === undefined ? true : body.enabled === true || body.enabled === "true";
    const workspaceIdentityId = normalizeOpenCodeRouterIdentityId(workspace.id);
    const requestedId = typeof body.id === "string" ? normalizeOpenCodeRouterIdentityId(body.id) : "";
    if (requestedId && requestedId !== workspaceIdentityId) throw new ApiError(400, "identity_mismatch", `Identity id is scoped to this workspace (${workspace.id}).`, { expected: workspaceIdentityId, received: requestedId });
    const identityId = workspaceIdentityId;
    if (identityId === "env") throw new ApiError(400, "invalid_identity", "Identity id 'env' is reserved");
    const healthPort = normalizeHealthPort(body.healthPort);
    const requestHost = ctx.url.hostname;
    if (!webhookUrl) throw new ApiError(400, "token_required", "Gitter webhookUrl is required");
    await requireApproval(ctx, { workspaceId: workspace.id, action: "opencodeRouter.gitter.identity.upsert", summary: `Upsert Gitter identity (${identityId})`, paths: [resolveOpenCodeRouterConfigPath()] });
    await persistOpenCodeRouterGitterIdentity({ id: identityId, webhookUrl, enabled, directory: workspace.path });
    const port = healthPort ?? resolveOpenCodeRouterHealthPort();
    const apply = await tryPostOpenCodeRouterHealth("/identities/gitter", { id: identityId, webhookUrl, enabled, directory: workspace.path }, { port, requestHost, timeoutMs: 3_000 });
    const response: Record<string, unknown> = { ok: true, persisted: true, applied: apply.applied, gitter: { id: identityId, enabled } };
    if (apply.body && typeof apply.body === "object") { const record = apply.body as Record<string, unknown>; if (record.gitter && typeof record.gitter === "object") response.gitter = record.gitter; }
    if (!apply.applied) { response.applyError = apply.error ?? "OpenCodeRouter did not apply the update"; if (typeof apply.status === "number") response.applyStatus = apply.status; }
    await recordAudit(workspace.path, { id: shortId(), workspaceId: workspace.id, actor: ctx.actor ?? { type: "remote" }, action: "opencodeRouter.gitter.identity.upsert", target: "opencodeRouter.gitter", summary: `Upserted Gitter identity (${identityId})`, timestamp: Date.now() });
    return jsonResponse(response);
  });

  addRoute(routes, "DELETE", "/workspace/:id/opencode-router/identities/gitter/:identityId", "client", async (ctx) => {
    ensureWritable(config); requireClientScope(ctx, "collaborator");
    const workspace = await resolveWorkspace(config, ctx.params.id);
    const workspaceIdentityId = normalizeOpenCodeRouterIdentityId(workspace.id);
    const requestedId = normalizeOpenCodeRouterIdentityId(ctx.params.identityId);
    if (requestedId && requestedId !== workspaceIdentityId) throw new ApiError(400, "identity_mismatch", `Identity id is scoped to this workspace (${workspace.id}).`, { expected: workspaceIdentityId, received: requestedId });
    const identityId = workspaceIdentityId;
    if (identityId === "env") throw new ApiError(400, "invalid_identity", "Identity id 'env' is reserved");
    await requireApproval(ctx, { workspaceId: workspace.id, action: "opencodeRouter.gitter.identity.delete", summary: `Delete Gitter identity (${identityId})`, paths: [resolveOpenCodeRouterConfigPath()] });
    const deleted = await deleteOpenCodeRouterGitterIdentity(identityId);
    const healthPortParam = parseInteger(ctx.url.searchParams.get("healthPort") ?? undefined);
    const port = healthPortParam ?? resolveOpenCodeRouterHealthPort();
    const requestHost = ctx.url.hostname;
    const apply = await tryFetchOpenCodeRouterHealth("DELETE", `/identities/gitter/${encodeURIComponent(identityId)}`, { port, requestHost, timeoutMs: 3_000 });
    const response: Record<string, unknown> = { ok: true, persisted: true, deleted, applied: apply.applied, gitter: { id: identityId, deleted } };
    if (apply.body && typeof apply.body === "object") { const record = apply.body as Record<string, unknown>; if (record.gitter && typeof record.gitter === "object") response.gitter = record.gitter; }
    if (!apply.applied) { response.applyError = apply.error ?? "OpenCodeRouter did not apply the update"; if (typeof apply.status === "number") response.applyStatus = apply.status; }
    await recordAudit(workspace.path, { id: shortId(), workspaceId: workspace.id, actor: ctx.actor ?? { type: "remote" }, action: "opencodeRouter.gitter.identity.delete", target: "opencodeRouter.gitter", summary: `Deleted Gitter identity (${identityId})`, timestamp: Date.now() });
    return jsonResponse(response);
  });

  addRoute(routes, "GET", "/workspace/:id/opencode-router/identities/threema", "client", async (ctx) => {
    requireClientScope(ctx, "collaborator");
    const workspace = await resolveWorkspace(config, ctx.params.id);
    const workspaceIdentityId = normalizeOpenCodeRouterIdentityId(workspace.id);
    const healthPortParam = parseInteger(ctx.url.searchParams.get("healthPort") ?? undefined);
    const port = healthPortParam ?? resolveOpenCodeRouterHealthPort();
    const requestHost = ctx.url.hostname;
    const apply = await tryFetchOpenCodeRouterHealth("GET", "/identities/threema", { port, requestHost, timeoutMs: 2_000 });
    if (apply.applied && apply.body && typeof apply.body === "object") {
      const payload = apply.body as Record<string, unknown>;
      const rawItems = (payload as any).items;
      if (Array.isArray(rawItems)) {
        const items = rawItems.filter((entry): entry is Record<string, unknown> => Boolean(entry && typeof entry === "object" && !Array.isArray(entry))).map((entry) => ({ id: normalizeOpenCodeRouterIdentityId(entry.id), enabled: entry.enabled === undefined ? true : entry.enabled === true || entry.enabled === "true", running: entry.running === true || entry.running === "true" })).filter((item) => item.id === workspaceIdentityId);
        return jsonResponse({ ...payload, items });
      }
      return jsonResponse(payload);
    }
    const current = await readOpenCodeRouterConfigFile(resolveOpenCodeRouterConfigPath());
    const channels = ensurePlainObject(current.channels);
    const threema = ensurePlainObject(channels.threema);
    const accountsRaw = (threema as any).accounts;
    const accounts = Array.isArray(accountsRaw) ? (accountsRaw as unknown[]) : [];
    const items = accounts.filter((entry): entry is Record<string, unknown> => Boolean(entry && typeof entry === "object" && !Array.isArray(entry))).map((entry) => ({ id: normalizeOpenCodeRouterIdentityId(entry.id), enabled: entry.enabled === undefined ? true : entry.enabled === true || entry.enabled === "true", running: false })).filter((item) => item.id === workspaceIdentityId);
    return jsonResponse({ ok: true, items });
  });

  addRoute(routes, "POST", "/workspace/:id/opencode-router/identities/threema", "client", async (ctx) => {
    ensureWritable(config); requireClientScope(ctx, "collaborator");
    const workspace = await resolveWorkspace(config, ctx.params.id);
    const body = await readJsonBody(ctx.request);
    const webhookUrl = typeof body.webhookUrl === "string" ? body.webhookUrl.trim() : "";
    const enabled = body.enabled === undefined ? true : body.enabled === true || body.enabled === "true";
    const workspaceIdentityId = normalizeOpenCodeRouterIdentityId(workspace.id);
    const requestedId = typeof body.id === "string" ? normalizeOpenCodeRouterIdentityId(body.id) : "";
    if (requestedId && requestedId !== workspaceIdentityId) throw new ApiError(400, "identity_mismatch", `Identity id is scoped to this workspace (${workspace.id}).`, { expected: workspaceIdentityId, received: requestedId });
    const identityId = workspaceIdentityId;
    if (identityId === "env") throw new ApiError(400, "invalid_identity", "Identity id 'env' is reserved");
    const healthPort = normalizeHealthPort(body.healthPort);
    const requestHost = ctx.url.hostname;
    if (!webhookUrl) throw new ApiError(400, "token_required", "Threema webhookUrl is required");
    await requireApproval(ctx, { workspaceId: workspace.id, action: "opencodeRouter.threema.identity.upsert", summary: `Upsert Threema identity (${identityId})`, paths: [resolveOpenCodeRouterConfigPath()] });
    await persistOpenCodeRouterThreemaIdentity({ id: identityId, webhookUrl, enabled, directory: workspace.path });
    const port = healthPort ?? resolveOpenCodeRouterHealthPort();
    const apply = await tryPostOpenCodeRouterHealth("/identities/threema", { id: identityId, webhookUrl, enabled, directory: workspace.path }, { port, requestHost, timeoutMs: 3_000 });
    const response: Record<string, unknown> = { ok: true, persisted: true, applied: apply.applied, threema: { id: identityId, enabled } };
    if (apply.body && typeof apply.body === "object") { const record = apply.body as Record<string, unknown>; if (record.threema && typeof record.threema === "object") response.threema = record.threema; }
    if (!apply.applied) { response.applyError = apply.error ?? "OpenCodeRouter did not apply the update"; if (typeof apply.status === "number") response.applyStatus = apply.status; }
    await recordAudit(workspace.path, { id: shortId(), workspaceId: workspace.id, actor: ctx.actor ?? { type: "remote" }, action: "opencodeRouter.threema.identity.upsert", target: "opencodeRouter.threema", summary: `Upserted Threema identity (${identityId})`, timestamp: Date.now() });
    return jsonResponse(response);
  });

  addRoute(routes, "DELETE", "/workspace/:id/opencode-router/identities/threema/:identityId", "client", async (ctx) => {
    ensureWritable(config); requireClientScope(ctx, "collaborator");
    const workspace = await resolveWorkspace(config, ctx.params.id);
    const workspaceIdentityId = normalizeOpenCodeRouterIdentityId(workspace.id);
    const requestedId = normalizeOpenCodeRouterIdentityId(ctx.params.identityId);
    if (requestedId && requestedId !== workspaceIdentityId) throw new ApiError(400, "identity_mismatch", `Identity id is scoped to this workspace (${workspace.id}).`, { expected: workspaceIdentityId, received: requestedId });
    const identityId = workspaceIdentityId;
    if (identityId === "env") throw new ApiError(400, "invalid_identity", "Identity id 'env' is reserved");
    await requireApproval(ctx, { workspaceId: workspace.id, action: "opencodeRouter.threema.identity.delete", summary: `Delete Threema identity (${identityId})`, paths: [resolveOpenCodeRouterConfigPath()] });
    const deleted = await deleteOpenCodeRouterThreemaIdentity(identityId);
    const healthPortParam = parseInteger(ctx.url.searchParams.get("healthPort") ?? undefined);
    const port = healthPortParam ?? resolveOpenCodeRouterHealthPort();
    const requestHost = ctx.url.hostname;
    const apply = await tryFetchOpenCodeRouterHealth("DELETE", `/identities/threema/${encodeURIComponent(identityId)}`, { port, requestHost, timeoutMs: 3_000 });
    const response: Record<string, unknown> = { ok: true, persisted: true, deleted, applied: apply.applied, threema: { id: identityId, deleted } };
    if (apply.body && typeof apply.body === "object") { const record = apply.body as Record<string, unknown>; if (record.threema && typeof record.threema === "object") response.threema = record.threema; }
    if (!apply.applied) { response.applyError = apply.error ?? "OpenCodeRouter did not apply the update"; if (typeof apply.status === "number") response.applyStatus = apply.status; }
    await recordAudit(workspace.path, { id: shortId(), workspaceId: workspace.id, actor: ctx.actor ?? { type: "remote" }, action: "opencodeRouter.threema.identity.delete", target: "opencodeRouter.threema", summary: `Deleted Threema identity (${identityId})`, timestamp: Date.now() });
    return jsonResponse(response);
  });

  addRoute(routes, "GET", "/workspace/:id/opencode-router/identities/nostr", "client", async (ctx) => {
    requireClientScope(ctx, "collaborator");
    const workspace = await resolveWorkspace(config, ctx.params.id);
    const workspaceIdentityId = normalizeOpenCodeRouterIdentityId(workspace.id);
    const healthPortParam = parseInteger(ctx.url.searchParams.get("healthPort") ?? undefined);
    const port = healthPortParam ?? resolveOpenCodeRouterHealthPort();
    const requestHost = ctx.url.hostname;
    const apply = await tryFetchOpenCodeRouterHealth("GET", "/identities/nostr", { port, requestHost, timeoutMs: 2_000 });
    if (apply.applied && apply.body && typeof apply.body === "object") {
      const payload = apply.body as Record<string, unknown>;
      const rawItems = (payload as any).items;
      if (Array.isArray(rawItems)) {
        const items = rawItems.filter((entry): entry is Record<string, unknown> => Boolean(entry && typeof entry === "object" && !Array.isArray(entry))).map((entry) => ({ id: normalizeOpenCodeRouterIdentityId(entry.id), enabled: entry.enabled === undefined ? true : entry.enabled === true || entry.enabled === "true", running: entry.running === true || entry.running === "true" })).filter((item) => item.id === workspaceIdentityId);
        return jsonResponse({ ...payload, items });
      }
      return jsonResponse(payload);
    }
    const current = await readOpenCodeRouterConfigFile(resolveOpenCodeRouterConfigPath());
    const channels = ensurePlainObject(current.channels);
    const nostr = ensurePlainObject(channels.nostr);
    const accountsRaw = (nostr as any).accounts;
    const accounts = Array.isArray(accountsRaw) ? (accountsRaw as unknown[]) : [];
    const items = accounts.filter((entry): entry is Record<string, unknown> => Boolean(entry && typeof entry === "object" && !Array.isArray(entry))).map((entry) => ({ id: normalizeOpenCodeRouterIdentityId(entry.id), enabled: entry.enabled === undefined ? true : entry.enabled === true || entry.enabled === "true", running: false })).filter((item) => item.id === workspaceIdentityId);
    return jsonResponse({ ok: true, items });
  });

  addRoute(routes, "POST", "/workspace/:id/opencode-router/identities/nostr", "client", async (ctx) => {
    ensureWritable(config); requireClientScope(ctx, "collaborator");
    const workspace = await resolveWorkspace(config, ctx.params.id);
    const body = await readJsonBody(ctx.request);
    const webhookUrl = typeof body.webhookUrl === "string" ? body.webhookUrl.trim() : "";
    const enabled = body.enabled === undefined ? true : body.enabled === true || body.enabled === "true";
    const workspaceIdentityId = normalizeOpenCodeRouterIdentityId(workspace.id);
    const requestedId = typeof body.id === "string" ? normalizeOpenCodeRouterIdentityId(body.id) : "";
    if (requestedId && requestedId !== workspaceIdentityId) throw new ApiError(400, "identity_mismatch", `Identity id is scoped to this workspace (${workspace.id}).`, { expected: workspaceIdentityId, received: requestedId });
    const identityId = workspaceIdentityId;
    if (identityId === "env") throw new ApiError(400, "invalid_identity", "Identity id 'env' is reserved");
    const healthPort = normalizeHealthPort(body.healthPort);
    const requestHost = ctx.url.hostname;
    if (!webhookUrl) throw new ApiError(400, "token_required", "Nostr webhookUrl is required");
    await requireApproval(ctx, { workspaceId: workspace.id, action: "opencodeRouter.nostr.identity.upsert", summary: `Upsert Nostr identity (${identityId})`, paths: [resolveOpenCodeRouterConfigPath()] });
    await persistOpenCodeRouterNostrIdentity({ id: identityId, webhookUrl, enabled, directory: workspace.path });
    const port = healthPort ?? resolveOpenCodeRouterHealthPort();
    const apply = await tryPostOpenCodeRouterHealth("/identities/nostr", { id: identityId, webhookUrl, enabled, directory: workspace.path }, { port, requestHost, timeoutMs: 3_000 });
    const response: Record<string, unknown> = { ok: true, persisted: true, applied: apply.applied, nostr: { id: identityId, enabled } };
    if (apply.body && typeof apply.body === "object") { const record = apply.body as Record<string, unknown>; if (record.nostr && typeof record.nostr === "object") response.nostr = record.nostr; }
    if (!apply.applied) { response.applyError = apply.error ?? "OpenCodeRouter did not apply the update"; if (typeof apply.status === "number") response.applyStatus = apply.status; }
    await recordAudit(workspace.path, { id: shortId(), workspaceId: workspace.id, actor: ctx.actor ?? { type: "remote" }, action: "opencodeRouter.nostr.identity.upsert", target: "opencodeRouter.nostr", summary: `Upserted Nostr identity (${identityId})`, timestamp: Date.now() });
    return jsonResponse(response);
  });

  addRoute(routes, "DELETE", "/workspace/:id/opencode-router/identities/nostr/:identityId", "client", async (ctx) => {
    ensureWritable(config); requireClientScope(ctx, "collaborator");
    const workspace = await resolveWorkspace(config, ctx.params.id);
    const workspaceIdentityId = normalizeOpenCodeRouterIdentityId(workspace.id);
    const requestedId = normalizeOpenCodeRouterIdentityId(ctx.params.identityId);
    if (requestedId && requestedId !== workspaceIdentityId) throw new ApiError(400, "identity_mismatch", `Identity id is scoped to this workspace (${workspace.id}).`, { expected: workspaceIdentityId, received: requestedId });
    const identityId = workspaceIdentityId;
    if (identityId === "env") throw new ApiError(400, "invalid_identity", "Identity id 'env' is reserved");
    await requireApproval(ctx, { workspaceId: workspace.id, action: "opencodeRouter.nostr.identity.delete", summary: `Delete Nostr identity (${identityId})`, paths: [resolveOpenCodeRouterConfigPath()] });
    const deleted = await deleteOpenCodeRouterNostrIdentity(identityId);
    const healthPortParam = parseInteger(ctx.url.searchParams.get("healthPort") ?? undefined);
    const port = healthPortParam ?? resolveOpenCodeRouterHealthPort();
    const requestHost = ctx.url.hostname;
    const apply = await tryFetchOpenCodeRouterHealth("DELETE", `/identities/nostr/${encodeURIComponent(identityId)}`, { port, requestHost, timeoutMs: 3_000 });
    const response: Record<string, unknown> = { ok: true, persisted: true, deleted, applied: apply.applied, nostr: { id: identityId, deleted } };
    if (apply.body && typeof apply.body === "object") { const record = apply.body as Record<string, unknown>; if (record.nostr && typeof record.nostr === "object") response.nostr = record.nostr; }
    if (!apply.applied) { response.applyError = apply.error ?? "OpenCodeRouter did not apply the update"; if (typeof apply.status === "number") response.applyStatus = apply.status; }
    await recordAudit(workspace.path, { id: shortId(), workspaceId: workspace.id, actor: ctx.actor ?? { type: "remote" }, action: "opencodeRouter.nostr.identity.delete", target: "opencodeRouter.nostr", summary: `Deleted Nostr identity (${identityId})`, timestamp: Date.now() });
    return jsonResponse(response);
  });

  addRoute(routes, "GET", "/workspace/:id/opencode-router/identities/mumble", "client", async (ctx) => {
    requireClientScope(ctx, "collaborator"); const workspace = await resolveWorkspace(config, ctx.params.id); const workspaceIdentityId = normalizeOpenCodeRouterIdentityId(workspace.id);
    const healthPortParam = parseInteger(ctx.url.searchParams.get("healthPort") ?? undefined); const port = healthPortParam ?? resolveOpenCodeRouterHealthPort(); const requestHost = ctx.url.hostname;
    const apply = await tryFetchOpenCodeRouterHealth("GET", "/identities/mumble", { port, requestHost, timeoutMs: 2_000 });
    if (apply.applied && apply.body && typeof apply.body === "object") { const payload = apply.body as Record<string, unknown>; const rawItems = (payload as any).items; if (Array.isArray(rawItems)) { const items = rawItems.filter((entry): entry is Record<string, unknown> => Boolean(entry && typeof entry === "object" && !Array.isArray(entry))).map((entry) => ({ id: normalizeOpenCodeRouterIdentityId(entry.id), enabled: entry.enabled === undefined ? true : entry.enabled === true || entry.enabled === "true", running: entry.running === true || entry.running === "true" })).filter((item) => item.id === workspaceIdentityId); return jsonResponse({ ...payload, items }); } return jsonResponse(payload); }
    const current = await readOpenCodeRouterConfigFile(resolveOpenCodeRouterConfigPath()); const channels = ensurePlainObject(current.channels); const mumble = ensurePlainObject(channels.mumble); const accountsRaw = (mumble as any).accounts; const accounts = Array.isArray(accountsRaw) ? (accountsRaw as unknown[]) : [];
    const items = accounts.filter((entry): entry is Record<string, unknown> => Boolean(entry && typeof entry === "object" && !Array.isArray(entry))).map((entry) => ({ id: normalizeOpenCodeRouterIdentityId(entry.id), enabled: entry.enabled === undefined ? true : entry.enabled === true || entry.enabled === "true", running: false })).filter((item) => item.id === workspaceIdentityId);
    return jsonResponse({ ok: true, items });
  });
  addRoute(routes, "POST", "/workspace/:id/opencode-router/identities/mumble", "client", async (ctx) => {
    ensureWritable(config); requireClientScope(ctx, "collaborator"); const workspace = await resolveWorkspace(config, ctx.params.id); const body = await readJsonBody(ctx.request);
    const webhookUrl = typeof body.webhookUrl === "string" ? body.webhookUrl.trim() : ""; const enabled = body.enabled === undefined ? true : body.enabled === true || body.enabled === "true";
    const workspaceIdentityId = normalizeOpenCodeRouterIdentityId(workspace.id); const requestedId = typeof body.id === "string" ? normalizeOpenCodeRouterIdentityId(body.id) : "";
    if (requestedId && requestedId !== workspaceIdentityId) throw new ApiError(400, "identity_mismatch", `Identity id is scoped to this workspace (${workspace.id}).`, { expected: workspaceIdentityId, received: requestedId }); const identityId = workspaceIdentityId;
    if (identityId === "env") throw new ApiError(400, "invalid_identity", "Identity id 'env' is reserved"); const healthPort = normalizeHealthPort(body.healthPort); const requestHost = ctx.url.hostname; if (!webhookUrl) throw new ApiError(400, "token_required", "Mumble webhookUrl is required");
    await requireApproval(ctx, { workspaceId: workspace.id, action: "opencodeRouter.mumble.identity.upsert", summary: `Upsert Mumble identity (${identityId})`, paths: [resolveOpenCodeRouterConfigPath()] });
    await persistOpenCodeRouterMumbleIdentity({ id: identityId, webhookUrl, enabled, directory: workspace.path }); const port = healthPort ?? resolveOpenCodeRouterHealthPort();
    const apply = await tryPostOpenCodeRouterHealth("/identities/mumble", { id: identityId, webhookUrl, enabled, directory: workspace.path }, { port, requestHost, timeoutMs: 3_000 });
    const response: Record<string, unknown> = { ok: true, persisted: true, applied: apply.applied, mumble: { id: identityId, enabled } }; if (apply.body && typeof apply.body === "object") { const record = apply.body as Record<string, unknown>; if (record.mumble && typeof record.mumble === "object") response.mumble = record.mumble; }
    if (!apply.applied) { response.applyError = apply.error ?? "OpenCodeRouter did not apply the update"; if (typeof apply.status === "number") response.applyStatus = apply.status; }
    await recordAudit(workspace.path, { id: shortId(), workspaceId: workspace.id, actor: ctx.actor ?? { type: "remote" }, action: "opencodeRouter.mumble.identity.upsert", target: "opencodeRouter.mumble", summary: `Upserted Mumble identity (${identityId})`, timestamp: Date.now() });
    return jsonResponse(response);
  });
  addRoute(routes, "DELETE", "/workspace/:id/opencode-router/identities/mumble/:identityId", "client", async (ctx) => {
    ensureWritable(config); requireClientScope(ctx, "collaborator"); const workspace = await resolveWorkspace(config, ctx.params.id); const workspaceIdentityId = normalizeOpenCodeRouterIdentityId(workspace.id); const requestedId = normalizeOpenCodeRouterIdentityId(ctx.params.identityId);
    if (requestedId && requestedId !== workspaceIdentityId) throw new ApiError(400, "identity_mismatch", `Identity id is scoped to this workspace (${workspace.id}).`, { expected: workspaceIdentityId, received: requestedId }); const identityId = workspaceIdentityId; if (identityId === "env") throw new ApiError(400, "invalid_identity", "Identity id 'env' is reserved");
    await requireApproval(ctx, { workspaceId: workspace.id, action: "opencodeRouter.mumble.identity.delete", summary: `Delete Mumble identity (${identityId})`, paths: [resolveOpenCodeRouterConfigPath()] }); const deleted = await deleteOpenCodeRouterMumbleIdentity(identityId);
    const healthPortParam = parseInteger(ctx.url.searchParams.get("healthPort") ?? undefined); const port = healthPortParam ?? resolveOpenCodeRouterHealthPort(); const requestHost = ctx.url.hostname;
    const apply = await tryFetchOpenCodeRouterHealth("DELETE", `/identities/mumble/${encodeURIComponent(identityId)}`, { port, requestHost, timeoutMs: 3_000 });
    const response: Record<string, unknown> = { ok: true, persisted: true, deleted, applied: apply.applied, mumble: { id: identityId, deleted } }; if (apply.body && typeof apply.body === "object") { const record = apply.body as Record<string, unknown>; if (record.mumble && typeof record.mumble === "object") response.mumble = record.mumble; }
    if (!apply.applied) { response.applyError = apply.error ?? "OpenCodeRouter did not apply the update"; if (typeof apply.status === "number") response.applyStatus = apply.status; }
    await recordAudit(workspace.path, { id: shortId(), workspaceId: workspace.id, actor: ctx.actor ?? { type: "remote" }, action: "opencodeRouter.mumble.identity.delete", target: "opencodeRouter.mumble", summary: `Deleted Mumble identity (${identityId})`, timestamp: Date.now() });
    return jsonResponse(response);
  });

  addRoute(routes, "GET", "/workspace/:id/opencode-router/identities/nextcloudtalk", "client", async (ctx) => {
    requireClientScope(ctx, "collaborator"); const workspace = await resolveWorkspace(config, ctx.params.id); const workspaceIdentityId = normalizeOpenCodeRouterIdentityId(workspace.id); const healthPortParam = parseInteger(ctx.url.searchParams.get("healthPort") ?? undefined); const port = healthPortParam ?? resolveOpenCodeRouterHealthPort(); const requestHost = ctx.url.hostname;
    const apply = await tryFetchOpenCodeRouterHealth("GET", "/identities/nextcloudtalk", { port, requestHost, timeoutMs: 2_000 });
    if (apply.applied && apply.body && typeof apply.body === "object") { const payload = apply.body as Record<string, unknown>; const rawItems = (payload as any).items; if (Array.isArray(rawItems)) { const items = rawItems.filter((entry): entry is Record<string, unknown> => Boolean(entry && typeof entry === "object" && !Array.isArray(entry))).map((entry) => ({ id: normalizeOpenCodeRouterIdentityId(entry.id), enabled: entry.enabled === undefined ? true : entry.enabled === true || entry.enabled === "true", running: entry.running === true || entry.running === "true" })).filter((item) => item.id === workspaceIdentityId); return jsonResponse({ ...payload, items }); } return jsonResponse(payload); }
    const current = await readOpenCodeRouterConfigFile(resolveOpenCodeRouterConfigPath()); const channels = ensurePlainObject(current.channels); const nextcloudtalk = ensurePlainObject(channels.nextcloudtalk); const accountsRaw = (nextcloudtalk as any).accounts; const accounts = Array.isArray(accountsRaw) ? (accountsRaw as unknown[]) : []; const items = accounts.filter((entry): entry is Record<string, unknown> => Boolean(entry && typeof entry === "object" && !Array.isArray(entry))).map((entry) => ({ id: normalizeOpenCodeRouterIdentityId(entry.id), enabled: entry.enabled === undefined ? true : entry.enabled === true || entry.enabled === "true", running: false })).filter((item) => item.id === workspaceIdentityId);
    return jsonResponse({ ok: true, items });
  });
  addRoute(routes, "POST", "/workspace/:id/opencode-router/identities/nextcloudtalk", "client", async (ctx) => {
    ensureWritable(config); requireClientScope(ctx, "collaborator"); const workspace = await resolveWorkspace(config, ctx.params.id); const body = await readJsonBody(ctx.request); const webhookUrl = typeof body.webhookUrl === "string" ? body.webhookUrl.trim() : ""; const enabled = body.enabled === undefined ? true : body.enabled === true || body.enabled === "true"; const workspaceIdentityId = normalizeOpenCodeRouterIdentityId(workspace.id); const requestedId = typeof body.id === "string" ? normalizeOpenCodeRouterIdentityId(body.id) : "";
    if (requestedId && requestedId !== workspaceIdentityId) throw new ApiError(400, "identity_mismatch", `Identity id is scoped to this workspace (${workspace.id}).`, { expected: workspaceIdentityId, received: requestedId }); const identityId = workspaceIdentityId; if (identityId === "env") throw new ApiError(400, "invalid_identity", "Identity id 'env' is reserved");
    const healthPort = normalizeHealthPort(body.healthPort); const requestHost = ctx.url.hostname; if (!webhookUrl) throw new ApiError(400, "token_required", "Nextcloud Talk webhookUrl is required");
    await requireApproval(ctx, { workspaceId: workspace.id, action: "opencodeRouter.nextcloudtalk.identity.upsert", summary: `Upsert Nextcloud Talk identity (${identityId})`, paths: [resolveOpenCodeRouterConfigPath()] }); await persistOpenCodeRouterNextcloudTalkIdentity({ id: identityId, webhookUrl, enabled, directory: workspace.path });
    const port = healthPort ?? resolveOpenCodeRouterHealthPort(); const apply = await tryPostOpenCodeRouterHealth("/identities/nextcloudtalk", { id: identityId, webhookUrl, enabled, directory: workspace.path }, { port, requestHost, timeoutMs: 3_000 });
    const response: Record<string, unknown> = { ok: true, persisted: true, applied: apply.applied, nextcloudtalk: { id: identityId, enabled } }; if (apply.body && typeof apply.body === "object") { const record = apply.body as Record<string, unknown>; if (record.nextcloudtalk && typeof record.nextcloudtalk === "object") response.nextcloudtalk = record.nextcloudtalk; }
    if (!apply.applied) { response.applyError = apply.error ?? "OpenCodeRouter did not apply the update"; if (typeof apply.status === "number") response.applyStatus = apply.status; }
    await recordAudit(workspace.path, { id: shortId(), workspaceId: workspace.id, actor: ctx.actor ?? { type: "remote" }, action: "opencodeRouter.nextcloudtalk.identity.upsert", target: "opencodeRouter.nextcloudtalk", summary: `Upserted Nextcloud Talk identity (${identityId})`, timestamp: Date.now() });
    return jsonResponse(response);
  });
  addRoute(routes, "DELETE", "/workspace/:id/opencode-router/identities/nextcloudtalk/:identityId", "client", async (ctx) => {
    ensureWritable(config); requireClientScope(ctx, "collaborator"); const workspace = await resolveWorkspace(config, ctx.params.id); const workspaceIdentityId = normalizeOpenCodeRouterIdentityId(workspace.id); const requestedId = normalizeOpenCodeRouterIdentityId(ctx.params.identityId);
    if (requestedId && requestedId !== workspaceIdentityId) throw new ApiError(400, "identity_mismatch", `Identity id is scoped to this workspace (${workspace.id}).`, { expected: workspaceIdentityId, received: requestedId }); const identityId = workspaceIdentityId; if (identityId === "env") throw new ApiError(400, "invalid_identity", "Identity id 'env' is reserved");
    await requireApproval(ctx, { workspaceId: workspace.id, action: "opencodeRouter.nextcloudtalk.identity.delete", summary: `Delete Nextcloud Talk identity (${identityId})`, paths: [resolveOpenCodeRouterConfigPath()] }); const deleted = await deleteOpenCodeRouterNextcloudTalkIdentity(identityId);
    const healthPortParam = parseInteger(ctx.url.searchParams.get("healthPort") ?? undefined); const port = healthPortParam ?? resolveOpenCodeRouterHealthPort(); const requestHost = ctx.url.hostname; const apply = await tryFetchOpenCodeRouterHealth("DELETE", `/identities/nextcloudtalk/${encodeURIComponent(identityId)}`, { port, requestHost, timeoutMs: 3_000 });
    const response: Record<string, unknown> = { ok: true, persisted: true, deleted, applied: apply.applied, nextcloudtalk: { id: identityId, deleted } }; if (apply.body && typeof apply.body === "object") { const record = apply.body as Record<string, unknown>; if (record.nextcloudtalk && typeof record.nextcloudtalk === "object") response.nextcloudtalk = record.nextcloudtalk; }
    if (!apply.applied) { response.applyError = apply.error ?? "OpenCodeRouter did not apply the update"; if (typeof apply.status === "number") response.applyStatus = apply.status; }
    await recordAudit(workspace.path, { id: shortId(), workspaceId: workspace.id, actor: ctx.actor ?? { type: "remote" }, action: "opencodeRouter.nextcloudtalk.identity.delete", target: "opencodeRouter.nextcloudtalk", summary: `Deleted Nextcloud Talk identity (${identityId})`, timestamp: Date.now() });
    return jsonResponse(response);
  });

  addRoute(routes, "GET", "/workspace/:id/opencode-router/identities/rocketchat", "client", async (ctx) => {
    requireClientScope(ctx, "collaborator"); const workspace = await resolveWorkspace(config, ctx.params.id); const workspaceIdentityId = normalizeOpenCodeRouterIdentityId(workspace.id); const healthPortParam = parseInteger(ctx.url.searchParams.get("healthPort") ?? undefined); const port = healthPortParam ?? resolveOpenCodeRouterHealthPort(); const requestHost = ctx.url.hostname;
    const apply = await tryFetchOpenCodeRouterHealth("GET", "/identities/rocketchat", { port, requestHost, timeoutMs: 2_000 });
    if (apply.applied && apply.body && typeof apply.body === "object") { const payload = apply.body as Record<string, unknown>; const rawItems = (payload as any).items; if (Array.isArray(rawItems)) { const items = rawItems.filter((entry): entry is Record<string, unknown> => Boolean(entry && typeof entry === "object" && !Array.isArray(entry))).map((entry) => ({ id: normalizeOpenCodeRouterIdentityId(entry.id), enabled: entry.enabled === undefined ? true : entry.enabled === true || entry.enabled === "true", running: entry.running === true || entry.running === "true" })).filter((item) => item.id === workspaceIdentityId); return jsonResponse({ ...payload, items }); } return jsonResponse(payload); }
    const current = await readOpenCodeRouterConfigFile(resolveOpenCodeRouterConfigPath()); const channels = ensurePlainObject(current.channels); const rocketchat = ensurePlainObject(channels.rocketchat); const accountsRaw = (rocketchat as any).accounts; const accounts = Array.isArray(accountsRaw) ? (accountsRaw as unknown[]) : []; const items = accounts.filter((entry): entry is Record<string, unknown> => Boolean(entry && typeof entry === "object" && !Array.isArray(entry))).map((entry) => ({ id: normalizeOpenCodeRouterIdentityId(entry.id), enabled: entry.enabled === undefined ? true : entry.enabled === true || entry.enabled === "true", running: false })).filter((item) => item.id === workspaceIdentityId);
    return jsonResponse({ ok: true, items });
  });
  addRoute(routes, "POST", "/workspace/:id/opencode-router/identities/rocketchat", "client", async (ctx) => {
    ensureWritable(config); requireClientScope(ctx, "collaborator"); const workspace = await resolveWorkspace(config, ctx.params.id); const body = await readJsonBody(ctx.request); const webhookUrl = typeof body.webhookUrl === "string" ? body.webhookUrl.trim() : ""; const enabled = body.enabled === undefined ? true : body.enabled === true || body.enabled === "true"; const workspaceIdentityId = normalizeOpenCodeRouterIdentityId(workspace.id); const requestedId = typeof body.id === "string" ? normalizeOpenCodeRouterIdentityId(body.id) : "";
    if (requestedId && requestedId !== workspaceIdentityId) throw new ApiError(400, "identity_mismatch", `Identity id is scoped to this workspace (${workspace.id}).`, { expected: workspaceIdentityId, received: requestedId }); const identityId = workspaceIdentityId; if (identityId === "env") throw new ApiError(400, "invalid_identity", "Identity id 'env' is reserved");
    const healthPort = normalizeHealthPort(body.healthPort); const requestHost = ctx.url.hostname; if (!webhookUrl) throw new ApiError(400, "token_required", "Rocket.Chat webhookUrl is required");
    await requireApproval(ctx, { workspaceId: workspace.id, action: "opencodeRouter.rocketchat.identity.upsert", summary: `Upsert Rocket.Chat identity (${identityId})`, paths: [resolveOpenCodeRouterConfigPath()] }); await persistOpenCodeRouterRocketChatIdentity({ id: identityId, webhookUrl, enabled, directory: workspace.path });
    const port = healthPort ?? resolveOpenCodeRouterHealthPort(); const apply = await tryPostOpenCodeRouterHealth("/identities/rocketchat", { id: identityId, webhookUrl, enabled, directory: workspace.path }, { port, requestHost, timeoutMs: 3_000 });
    const response: Record<string, unknown> = { ok: true, persisted: true, applied: apply.applied, rocketchat: { id: identityId, enabled } }; if (apply.body && typeof apply.body === "object") { const record = apply.body as Record<string, unknown>; if (record.rocketchat && typeof record.rocketchat === "object") response.rocketchat = record.rocketchat; }
    if (!apply.applied) { response.applyError = apply.error ?? "OpenCodeRouter did not apply the update"; if (typeof apply.status === "number") response.applyStatus = apply.status; }
    await recordAudit(workspace.path, { id: shortId(), workspaceId: workspace.id, actor: ctx.actor ?? { type: "remote" }, action: "opencodeRouter.rocketchat.identity.upsert", target: "opencodeRouter.rocketchat", summary: `Upserted Rocket.Chat identity (${identityId})`, timestamp: Date.now() });
    return jsonResponse(response);
  });
  addRoute(routes, "DELETE", "/workspace/:id/opencode-router/identities/rocketchat/:identityId", "client", async (ctx) => {
    ensureWritable(config); requireClientScope(ctx, "collaborator"); const workspace = await resolveWorkspace(config, ctx.params.id); const workspaceIdentityId = normalizeOpenCodeRouterIdentityId(workspace.id); const requestedId = normalizeOpenCodeRouterIdentityId(ctx.params.identityId);
    if (requestedId && requestedId !== workspaceIdentityId) throw new ApiError(400, "identity_mismatch", `Identity id is scoped to this workspace (${workspace.id}).`, { expected: workspaceIdentityId, received: requestedId }); const identityId = workspaceIdentityId; if (identityId === "env") throw new ApiError(400, "invalid_identity", "Identity id 'env' is reserved");
    await requireApproval(ctx, { workspaceId: workspace.id, action: "opencodeRouter.rocketchat.identity.delete", summary: `Delete Rocket.Chat identity (${identityId})`, paths: [resolveOpenCodeRouterConfigPath()] }); const deleted = await deleteOpenCodeRouterRocketChatIdentity(identityId);
    const healthPortParam = parseInteger(ctx.url.searchParams.get("healthPort") ?? undefined); const port = healthPortParam ?? resolveOpenCodeRouterHealthPort(); const requestHost = ctx.url.hostname; const apply = await tryFetchOpenCodeRouterHealth("DELETE", `/identities/rocketchat/${encodeURIComponent(identityId)}`, { port, requestHost, timeoutMs: 3_000 });
    const response: Record<string, unknown> = { ok: true, persisted: true, deleted, applied: apply.applied, rocketchat: { id: identityId, deleted } }; if (apply.body && typeof apply.body === "object") { const record = apply.body as Record<string, unknown>; if (record.rocketchat && typeof record.rocketchat === "object") response.rocketchat = record.rocketchat; }
    if (!apply.applied) { response.applyError = apply.error ?? "OpenCodeRouter did not apply the update"; if (typeof apply.status === "number") response.applyStatus = apply.status; }
    await recordAudit(workspace.path, { id: shortId(), workspaceId: workspace.id, actor: ctx.actor ?? { type: "remote" }, action: "opencodeRouter.rocketchat.identity.delete", target: "opencodeRouter.rocketchat", summary: `Deleted Rocket.Chat identity (${identityId})`, timestamp: Date.now() });
    return jsonResponse(response);
  });

  addRoute(routes, "GET", "/workspace/:id/opencode-router/identities/ntfy", "client", async (ctx) => {
    requireClientScope(ctx, "collaborator"); const workspace = await resolveWorkspace(config, ctx.params.id); const workspaceIdentityId = normalizeOpenCodeRouterIdentityId(workspace.id); const healthPortParam = parseInteger(ctx.url.searchParams.get("healthPort") ?? undefined); const port = healthPortParam ?? resolveOpenCodeRouterHealthPort(); const requestHost = ctx.url.hostname;
    const apply = await tryFetchOpenCodeRouterHealth("GET", "/identities/ntfy", { port, requestHost, timeoutMs: 2_000 });
    if (apply.applied && apply.body && typeof apply.body === "object") { const payload = apply.body as Record<string, unknown>; const rawItems = (payload as any).items; if (Array.isArray(rawItems)) { const items = rawItems.filter((entry): entry is Record<string, unknown> => Boolean(entry && typeof entry === "object" && !Array.isArray(entry))).map((entry) => ({ id: normalizeOpenCodeRouterIdentityId(entry.id), enabled: entry.enabled === undefined ? true : entry.enabled === true || entry.enabled === "true", running: entry.running === true || entry.running === "true" })).filter((item) => item.id === workspaceIdentityId); return jsonResponse({ ...payload, items }); } return jsonResponse(payload); }
    const current = await readOpenCodeRouterConfigFile(resolveOpenCodeRouterConfigPath()); const channels = ensurePlainObject(current.channels); const ntfy = ensurePlainObject(channels.ntfy); const accountsRaw = (ntfy as any).accounts; const accounts = Array.isArray(accountsRaw) ? (accountsRaw as unknown[]) : []; const items = accounts.filter((entry): entry is Record<string, unknown> => Boolean(entry && typeof entry === "object" && !Array.isArray(entry))).map((entry) => ({ id: normalizeOpenCodeRouterIdentityId(entry.id), enabled: entry.enabled === undefined ? true : entry.enabled === true || entry.enabled === "true", running: false })).filter((item) => item.id === workspaceIdentityId);
    return jsonResponse({ ok: true, items });
  });
  addRoute(routes, "POST", "/workspace/:id/opencode-router/identities/ntfy", "client", async (ctx) => {
    ensureWritable(config); requireClientScope(ctx, "collaborator"); const workspace = await resolveWorkspace(config, ctx.params.id); const body = await readJsonBody(ctx.request); const webhookUrl = typeof body.webhookUrl === "string" ? body.webhookUrl.trim() : ""; const enabled = body.enabled === undefined ? true : body.enabled === true || body.enabled === "true"; const workspaceIdentityId = normalizeOpenCodeRouterIdentityId(workspace.id); const requestedId = typeof body.id === "string" ? normalizeOpenCodeRouterIdentityId(body.id) : "";
    if (requestedId && requestedId !== workspaceIdentityId) throw new ApiError(400, "identity_mismatch", `Identity id is scoped to this workspace (${workspace.id}).`, { expected: workspaceIdentityId, received: requestedId }); const identityId = workspaceIdentityId; if (identityId === "env") throw new ApiError(400, "invalid_identity", "Identity id 'env' is reserved");
    const healthPort = normalizeHealthPort(body.healthPort); const requestHost = ctx.url.hostname; if (!webhookUrl) throw new ApiError(400, "token_required", "Ntfy webhookUrl is required");
    await requireApproval(ctx, { workspaceId: workspace.id, action: "opencodeRouter.ntfy.identity.upsert", summary: `Upsert Ntfy identity (${identityId})`, paths: [resolveOpenCodeRouterConfigPath()] }); await persistOpenCodeRouterNtfyIdentity({ id: identityId, webhookUrl, enabled, directory: workspace.path });
    const port = healthPort ?? resolveOpenCodeRouterHealthPort(); const apply = await tryPostOpenCodeRouterHealth("/identities/ntfy", { id: identityId, webhookUrl, enabled, directory: workspace.path }, { port, requestHost, timeoutMs: 3_000 });
    const response: Record<string, unknown> = { ok: true, persisted: true, applied: apply.applied, ntfy: { id: identityId, enabled } }; if (apply.body && typeof apply.body === "object") { const record = apply.body as Record<string, unknown>; if (record.ntfy && typeof record.ntfy === "object") response.ntfy = record.ntfy; }
    if (!apply.applied) { response.applyError = apply.error ?? "OpenCodeRouter did not apply the update"; if (typeof apply.status === "number") response.applyStatus = apply.status; }
    await recordAudit(workspace.path, { id: shortId(), workspaceId: workspace.id, actor: ctx.actor ?? { type: "remote" }, action: "opencodeRouter.ntfy.identity.upsert", target: "opencodeRouter.ntfy", summary: `Upserted Ntfy identity (${identityId})`, timestamp: Date.now() });
    return jsonResponse(response);
  });
  addRoute(routes, "DELETE", "/workspace/:id/opencode-router/identities/ntfy/:identityId", "client", async (ctx) => {
    ensureWritable(config); requireClientScope(ctx, "collaborator"); const workspace = await resolveWorkspace(config, ctx.params.id); const workspaceIdentityId = normalizeOpenCodeRouterIdentityId(workspace.id); const requestedId = normalizeOpenCodeRouterIdentityId(ctx.params.identityId);
    if (requestedId && requestedId !== workspaceIdentityId) throw new ApiError(400, "identity_mismatch", `Identity id is scoped to this workspace (${workspace.id}).`, { expected: workspaceIdentityId, received: requestedId }); const identityId = workspaceIdentityId; if (identityId === "env") throw new ApiError(400, "invalid_identity", "Identity id 'env' is reserved");
    await requireApproval(ctx, { workspaceId: workspace.id, action: "opencodeRouter.ntfy.identity.delete", summary: `Delete Ntfy identity (${identityId})`, paths: [resolveOpenCodeRouterConfigPath()] }); const deleted = await deleteOpenCodeRouterNtfyIdentity(identityId);
    const healthPortParam = parseInteger(ctx.url.searchParams.get("healthPort") ?? undefined); const port = healthPortParam ?? resolveOpenCodeRouterHealthPort(); const requestHost = ctx.url.hostname; const apply = await tryFetchOpenCodeRouterHealth("DELETE", `/identities/ntfy/${encodeURIComponent(identityId)}`, { port, requestHost, timeoutMs: 3_000 });
    const response: Record<string, unknown> = { ok: true, persisted: true, deleted, applied: apply.applied, ntfy: { id: identityId, deleted } }; if (apply.body && typeof apply.body === "object") { const record = apply.body as Record<string, unknown>; if (record.ntfy && typeof record.ntfy === "object") response.ntfy = record.ntfy; }
    if (!apply.applied) { response.applyError = apply.error ?? "OpenCodeRouter did not apply the update"; if (typeof apply.status === "number") response.applyStatus = apply.status; }
    await recordAudit(workspace.path, { id: shortId(), workspaceId: workspace.id, actor: ctx.actor ?? { type: "remote" }, action: "opencodeRouter.ntfy.identity.delete", target: "opencodeRouter.ntfy", summary: `Deleted Ntfy identity (${identityId})`, timestamp: Date.now() });
    return jsonResponse(response);
  });

  addRoute(routes, "GET", "/workspace/:id/opencode-router/identities/gotify", "client", async (ctx) => {
    requireClientScope(ctx, "collaborator"); const workspace = await resolveWorkspace(config, ctx.params.id); const workspaceIdentityId = normalizeOpenCodeRouterIdentityId(workspace.id); const healthPortParam = parseInteger(ctx.url.searchParams.get("healthPort") ?? undefined); const port = healthPortParam ?? resolveOpenCodeRouterHealthPort(); const requestHost = ctx.url.hostname;
    const apply = await tryFetchOpenCodeRouterHealth("GET", "/identities/gotify", { port, requestHost, timeoutMs: 2_000 });
    if (apply.applied && apply.body && typeof apply.body === "object") { const payload = apply.body as Record<string, unknown>; const rawItems = (payload as any).items; if (Array.isArray(rawItems)) { const items = rawItems.filter((entry): entry is Record<string, unknown> => Boolean(entry && typeof entry === "object" && !Array.isArray(entry))).map((entry) => ({ id: normalizeOpenCodeRouterIdentityId(entry.id), enabled: entry.enabled === undefined ? true : entry.enabled === true || entry.enabled === "true", running: entry.running === true || entry.running === "true" })).filter((item) => item.id === workspaceIdentityId); return jsonResponse({ ...payload, items }); } return jsonResponse(payload); }
    const current = await readOpenCodeRouterConfigFile(resolveOpenCodeRouterConfigPath()); const channels = ensurePlainObject(current.channels); const gotify = ensurePlainObject(channels.gotify); const accountsRaw = (gotify as any).accounts; const accounts = Array.isArray(accountsRaw) ? (accountsRaw as unknown[]) : []; const items = accounts.filter((entry): entry is Record<string, unknown> => Boolean(entry && typeof entry === "object" && !Array.isArray(entry))).map((entry) => ({ id: normalizeOpenCodeRouterIdentityId(entry.id), enabled: entry.enabled === undefined ? true : entry.enabled === true || entry.enabled === "true", running: false })).filter((item) => item.id === workspaceIdentityId);
    return jsonResponse({ ok: true, items });
  });
  addRoute(routes, "POST", "/workspace/:id/opencode-router/identities/gotify", "client", async (ctx) => {
    ensureWritable(config); requireClientScope(ctx, "collaborator"); const workspace = await resolveWorkspace(config, ctx.params.id); const body = await readJsonBody(ctx.request); const webhookUrl = typeof body.webhookUrl === "string" ? body.webhookUrl.trim() : ""; const enabled = body.enabled === undefined ? true : body.enabled === true || body.enabled === "true"; const workspaceIdentityId = normalizeOpenCodeRouterIdentityId(workspace.id); const requestedId = typeof body.id === "string" ? normalizeOpenCodeRouterIdentityId(body.id) : "";
    if (requestedId && requestedId !== workspaceIdentityId) throw new ApiError(400, "identity_mismatch", `Identity id is scoped to this workspace (${workspace.id}).`, { expected: workspaceIdentityId, received: requestedId }); const identityId = workspaceIdentityId; if (identityId === "env") throw new ApiError(400, "invalid_identity", "Identity id 'env' is reserved");
    const healthPort = normalizeHealthPort(body.healthPort); const requestHost = ctx.url.hostname; if (!webhookUrl) throw new ApiError(400, "token_required", "Gotify webhookUrl is required");
    await requireApproval(ctx, { workspaceId: workspace.id, action: "opencodeRouter.gotify.identity.upsert", summary: `Upsert Gotify identity (${identityId})`, paths: [resolveOpenCodeRouterConfigPath()] }); await persistOpenCodeRouterGotifyIdentity({ id: identityId, webhookUrl, enabled, directory: workspace.path });
    const port = healthPort ?? resolveOpenCodeRouterHealthPort(); const apply = await tryPostOpenCodeRouterHealth("/identities/gotify", { id: identityId, webhookUrl, enabled, directory: workspace.path }, { port, requestHost, timeoutMs: 3_000 });
    const response: Record<string, unknown> = { ok: true, persisted: true, applied: apply.applied, gotify: { id: identityId, enabled } }; if (apply.body && typeof apply.body === "object") { const record = apply.body as Record<string, unknown>; if (record.gotify && typeof record.gotify === "object") response.gotify = record.gotify; }
    if (!apply.applied) { response.applyError = apply.error ?? "OpenCodeRouter did not apply the update"; if (typeof apply.status === "number") response.applyStatus = apply.status; }
    await recordAudit(workspace.path, { id: shortId(), workspaceId: workspace.id, actor: ctx.actor ?? { type: "remote" }, action: "opencodeRouter.gotify.identity.upsert", target: "opencodeRouter.gotify", summary: `Upserted Gotify identity (${identityId})`, timestamp: Date.now() });
    return jsonResponse(response);
  });
  addRoute(routes, "DELETE", "/workspace/:id/opencode-router/identities/gotify/:identityId", "client", async (ctx) => {
    ensureWritable(config); requireClientScope(ctx, "collaborator"); const workspace = await resolveWorkspace(config, ctx.params.id); const workspaceIdentityId = normalizeOpenCodeRouterIdentityId(workspace.id); const requestedId = normalizeOpenCodeRouterIdentityId(ctx.params.identityId);
    if (requestedId && requestedId !== workspaceIdentityId) throw new ApiError(400, "identity_mismatch", `Identity id is scoped to this workspace (${workspace.id}).`, { expected: workspaceIdentityId, received: requestedId }); const identityId = workspaceIdentityId; if (identityId === "env") throw new ApiError(400, "invalid_identity", "Identity id 'env' is reserved");
    await requireApproval(ctx, { workspaceId: workspace.id, action: "opencodeRouter.gotify.identity.delete", summary: `Delete Gotify identity (${identityId})`, paths: [resolveOpenCodeRouterConfigPath()] }); const deleted = await deleteOpenCodeRouterGotifyIdentity(identityId);
    const healthPortParam = parseInteger(ctx.url.searchParams.get("healthPort") ?? undefined); const port = healthPortParam ?? resolveOpenCodeRouterHealthPort(); const requestHost = ctx.url.hostname; const apply = await tryFetchOpenCodeRouterHealth("DELETE", `/identities/gotify/${encodeURIComponent(identityId)}`, { port, requestHost, timeoutMs: 3_000 });
    const response: Record<string, unknown> = { ok: true, persisted: true, deleted, applied: apply.applied, gotify: { id: identityId, deleted } }; if (apply.body && typeof apply.body === "object") { const record = apply.body as Record<string, unknown>; if (record.gotify && typeof record.gotify === "object") response.gotify = record.gotify; }
    if (!apply.applied) { response.applyError = apply.error ?? "OpenCodeRouter did not apply the update"; if (typeof apply.status === "number") response.applyStatus = apply.status; }
    await recordAudit(workspace.path, { id: shortId(), workspaceId: workspace.id, actor: ctx.actor ?? { type: "remote" }, action: "opencodeRouter.gotify.identity.delete", target: "opencodeRouter.gotify", summary: `Deleted Gotify identity (${identityId})`, timestamp: Date.now() });
    return jsonResponse(response);
  });

  addRoute(routes, "GET", "/workspace/:id/opencode-router/identities/pumble", "client", async (ctx) => {
    requireClientScope(ctx, "collaborator"); const workspace = await resolveWorkspace(config, ctx.params.id); const workspaceIdentityId = normalizeOpenCodeRouterIdentityId(workspace.id); const healthPortParam = parseInteger(ctx.url.searchParams.get("healthPort") ?? undefined); const port = healthPortParam ?? resolveOpenCodeRouterHealthPort(); const requestHost = ctx.url.hostname;
    const apply = await tryFetchOpenCodeRouterHealth("GET", "/identities/pumble", { port, requestHost, timeoutMs: 2_000 });
    if (apply.applied && apply.body && typeof apply.body === "object") { const payload = apply.body as Record<string, unknown>; const rawItems = (payload as any).items; if (Array.isArray(rawItems)) { const items = rawItems.filter((entry): entry is Record<string, unknown> => Boolean(entry && typeof entry === "object" && !Array.isArray(entry))).map((entry) => ({ id: normalizeOpenCodeRouterIdentityId(entry.id), enabled: entry.enabled === undefined ? true : entry.enabled === true || entry.enabled === "true", running: entry.running === true || entry.running === "true" })).filter((item) => item.id === workspaceIdentityId); return jsonResponse({ ...payload, items }); } return jsonResponse(payload); }
    const current = await readOpenCodeRouterConfigFile(resolveOpenCodeRouterConfigPath()); const channels = ensurePlainObject(current.channels); const pumble = ensurePlainObject(channels.pumble); const accountsRaw = (pumble as any).accounts; const accounts = Array.isArray(accountsRaw) ? (accountsRaw as unknown[]) : []; const items = accounts.filter((entry): entry is Record<string, unknown> => Boolean(entry && typeof entry === "object" && !Array.isArray(entry))).map((entry) => ({ id: normalizeOpenCodeRouterIdentityId(entry.id), enabled: entry.enabled === undefined ? true : entry.enabled === true || entry.enabled === "true", running: false })).filter((item) => item.id === workspaceIdentityId);
    return jsonResponse({ ok: true, items });
  });
  addRoute(routes, "POST", "/workspace/:id/opencode-router/identities/pumble", "client", async (ctx) => {
    ensureWritable(config); requireClientScope(ctx, "collaborator"); const workspace = await resolveWorkspace(config, ctx.params.id); const body = await readJsonBody(ctx.request); const webhookUrl = typeof body.webhookUrl === "string" ? body.webhookUrl.trim() : ""; const enabled = body.enabled === undefined ? true : body.enabled === true || body.enabled === "true"; const workspaceIdentityId = normalizeOpenCodeRouterIdentityId(workspace.id); const requestedId = typeof body.id === "string" ? normalizeOpenCodeRouterIdentityId(body.id) : "";
    if (requestedId && requestedId !== workspaceIdentityId) throw new ApiError(400, "identity_mismatch", `Identity id is scoped to this workspace (${workspace.id}).`, { expected: workspaceIdentityId, received: requestedId }); const identityId = workspaceIdentityId; if (identityId === "env") throw new ApiError(400, "invalid_identity", "Identity id 'env' is reserved");
    const healthPort = normalizeHealthPort(body.healthPort); const requestHost = ctx.url.hostname; if (!webhookUrl) throw new ApiError(400, "token_required", "Pumble webhookUrl is required");
    await requireApproval(ctx, { workspaceId: workspace.id, action: "opencodeRouter.pumble.identity.upsert", summary: `Upsert Pumble identity (${identityId})`, paths: [resolveOpenCodeRouterConfigPath()] }); await persistOpenCodeRouterPumbleIdentity({ id: identityId, webhookUrl, enabled, directory: workspace.path });
    const port = healthPort ?? resolveOpenCodeRouterHealthPort(); const apply = await tryPostOpenCodeRouterHealth("/identities/pumble", { id: identityId, webhookUrl, enabled, directory: workspace.path }, { port, requestHost, timeoutMs: 3_000 });
    const response: Record<string, unknown> = { ok: true, persisted: true, applied: apply.applied, pumble: { id: identityId, enabled } }; if (apply.body && typeof apply.body === "object") { const record = apply.body as Record<string, unknown>; if (record.pumble && typeof record.pumble === "object") response.pumble = record.pumble; }
    if (!apply.applied) { response.applyError = apply.error ?? "OpenCodeRouter did not apply the update"; if (typeof apply.status === "number") response.applyStatus = apply.status; }
    await recordAudit(workspace.path, { id: shortId(), workspaceId: workspace.id, actor: ctx.actor ?? { type: "remote" }, action: "opencodeRouter.pumble.identity.upsert", target: "opencodeRouter.pumble", summary: `Upserted Pumble identity (${identityId})`, timestamp: Date.now() });
    return jsonResponse(response);
  });
  addRoute(routes, "DELETE", "/workspace/:id/opencode-router/identities/pumble/:identityId", "client", async (ctx) => {
    ensureWritable(config); requireClientScope(ctx, "collaborator"); const workspace = await resolveWorkspace(config, ctx.params.id); const workspaceIdentityId = normalizeOpenCodeRouterIdentityId(workspace.id); const requestedId = normalizeOpenCodeRouterIdentityId(ctx.params.identityId);
    if (requestedId && requestedId !== workspaceIdentityId) throw new ApiError(400, "identity_mismatch", `Identity id is scoped to this workspace (${workspace.id}).`, { expected: workspaceIdentityId, received: requestedId }); const identityId = workspaceIdentityId; if (identityId === "env") throw new ApiError(400, "invalid_identity", "Identity id 'env' is reserved");
    await requireApproval(ctx, { workspaceId: workspace.id, action: "opencodeRouter.pumble.identity.delete", summary: `Delete Pumble identity (${identityId})`, paths: [resolveOpenCodeRouterConfigPath()] }); const deleted = await deleteOpenCodeRouterPumbleIdentity(identityId);
    const healthPortParam = parseInteger(ctx.url.searchParams.get("healthPort") ?? undefined); const port = healthPortParam ?? resolveOpenCodeRouterHealthPort(); const requestHost = ctx.url.hostname; const apply = await tryFetchOpenCodeRouterHealth("DELETE", `/identities/pumble/${encodeURIComponent(identityId)}`, { port, requestHost, timeoutMs: 3_000 });
    const response: Record<string, unknown> = { ok: true, persisted: true, deleted, applied: apply.applied, pumble: { id: identityId, deleted } }; if (apply.body && typeof apply.body === "object") { const record = apply.body as Record<string, unknown>; if (record.pumble && typeof record.pumble === "object") response.pumble = record.pumble; }
    if (!apply.applied) { response.applyError = apply.error ?? "OpenCodeRouter did not apply the update"; if (typeof apply.status === "number") response.applyStatus = apply.status; }
    await recordAudit(workspace.path, { id: shortId(), workspaceId: workspace.id, actor: ctx.actor ?? { type: "remote" }, action: "opencodeRouter.pumble.identity.delete", target: "opencodeRouter.pumble", summary: `Deleted Pumble identity (${identityId})`, timestamp: Date.now() });
    return jsonResponse(response);
  });

  addRoute(routes, "GET", "/workspace/:id/opencode-router/identities/flock", "client", async (ctx) => {
    requireClientScope(ctx, "collaborator"); const workspace = await resolveWorkspace(config, ctx.params.id); const workspaceIdentityId = normalizeOpenCodeRouterIdentityId(workspace.id); const healthPortParam = parseInteger(ctx.url.searchParams.get("healthPort") ?? undefined); const port = healthPortParam ?? resolveOpenCodeRouterHealthPort(); const requestHost = ctx.url.hostname;
    const apply = await tryFetchOpenCodeRouterHealth("GET", "/identities/flock", { port, requestHost, timeoutMs: 2_000 });
    if (apply.applied && apply.body && typeof apply.body === "object") { const payload = apply.body as Record<string, unknown>; const rawItems = (payload as any).items; if (Array.isArray(rawItems)) { const items = rawItems.filter((entry): entry is Record<string, unknown> => Boolean(entry && typeof entry === "object" && !Array.isArray(entry))).map((entry) => ({ id: normalizeOpenCodeRouterIdentityId(entry.id), enabled: entry.enabled === undefined ? true : entry.enabled === true || entry.enabled === "true", running: entry.running === true || entry.running === "true" })).filter((item) => item.id === workspaceIdentityId); return jsonResponse({ ...payload, items }); } return jsonResponse(payload); }
    const current = await readOpenCodeRouterConfigFile(resolveOpenCodeRouterConfigPath()); const channels = ensurePlainObject(current.channels); const flock = ensurePlainObject(channels.flock); const accountsRaw = (flock as any).accounts; const accounts = Array.isArray(accountsRaw) ? (accountsRaw as unknown[]) : []; const items = accounts.filter((entry): entry is Record<string, unknown> => Boolean(entry && typeof entry === "object" && !Array.isArray(entry))).map((entry) => ({ id: normalizeOpenCodeRouterIdentityId(entry.id), enabled: entry.enabled === undefined ? true : entry.enabled === true || entry.enabled === "true", running: false })).filter((item) => item.id === workspaceIdentityId);
    return jsonResponse({ ok: true, items });
  });
  addRoute(routes, "POST", "/workspace/:id/opencode-router/identities/flock", "client", async (ctx) => {
    ensureWritable(config); requireClientScope(ctx, "collaborator"); const workspace = await resolveWorkspace(config, ctx.params.id); const body = await readJsonBody(ctx.request); const webhookUrl = typeof body.webhookUrl === "string" ? body.webhookUrl.trim() : ""; const enabled = body.enabled === undefined ? true : body.enabled === true || body.enabled === "true"; const workspaceIdentityId = normalizeOpenCodeRouterIdentityId(workspace.id); const requestedId = typeof body.id === "string" ? normalizeOpenCodeRouterIdentityId(body.id) : "";
    if (requestedId && requestedId !== workspaceIdentityId) throw new ApiError(400, "identity_mismatch", `Identity id is scoped to this workspace (${workspace.id}).`, { expected: workspaceIdentityId, received: requestedId }); const identityId = workspaceIdentityId; if (identityId === "env") throw new ApiError(400, "invalid_identity", "Identity id 'env' is reserved");
    const healthPort = normalizeHealthPort(body.healthPort); const requestHost = ctx.url.hostname; if (!webhookUrl) throw new ApiError(400, "token_required", "Flock webhookUrl is required");
    await requireApproval(ctx, { workspaceId: workspace.id, action: "opencodeRouter.flock.identity.upsert", summary: `Upsert Flock identity (${identityId})`, paths: [resolveOpenCodeRouterConfigPath()] }); await persistOpenCodeRouterFlockIdentity({ id: identityId, webhookUrl, enabled, directory: workspace.path });
    const port = healthPort ?? resolveOpenCodeRouterHealthPort(); const apply = await tryPostOpenCodeRouterHealth("/identities/flock", { id: identityId, webhookUrl, enabled, directory: workspace.path }, { port, requestHost, timeoutMs: 3_000 });
    const response: Record<string, unknown> = { ok: true, persisted: true, applied: apply.applied, flock: { id: identityId, enabled } }; if (apply.body && typeof apply.body === "object") { const record = apply.body as Record<string, unknown>; if (record.flock && typeof record.flock === "object") response.flock = record.flock; }
    if (!apply.applied) { response.applyError = apply.error ?? "OpenCodeRouter did not apply the update"; if (typeof apply.status === "number") response.applyStatus = apply.status; }
    await recordAudit(workspace.path, { id: shortId(), workspaceId: workspace.id, actor: ctx.actor ?? { type: "remote" }, action: "opencodeRouter.flock.identity.upsert", target: "opencodeRouter.flock", summary: `Upserted Flock identity (${identityId})`, timestamp: Date.now() });
    return jsonResponse(response);
  });
  addRoute(routes, "DELETE", "/workspace/:id/opencode-router/identities/flock/:identityId", "client", async (ctx) => {
    ensureWritable(config); requireClientScope(ctx, "collaborator"); const workspace = await resolveWorkspace(config, ctx.params.id); const workspaceIdentityId = normalizeOpenCodeRouterIdentityId(workspace.id); const requestedId = normalizeOpenCodeRouterIdentityId(ctx.params.identityId);
    if (requestedId && requestedId !== workspaceIdentityId) throw new ApiError(400, "identity_mismatch", `Identity id is scoped to this workspace (${workspace.id}).`, { expected: workspaceIdentityId, received: requestedId }); const identityId = workspaceIdentityId; if (identityId === "env") throw new ApiError(400, "invalid_identity", "Identity id 'env' is reserved");
    await requireApproval(ctx, { workspaceId: workspace.id, action: "opencodeRouter.flock.identity.delete", summary: `Delete Flock identity (${identityId})`, paths: [resolveOpenCodeRouterConfigPath()] }); const deleted = await deleteOpenCodeRouterFlockIdentity(identityId);
    const healthPortParam = parseInteger(ctx.url.searchParams.get("healthPort") ?? undefined); const port = healthPortParam ?? resolveOpenCodeRouterHealthPort(); const requestHost = ctx.url.hostname; const apply = await tryFetchOpenCodeRouterHealth("DELETE", `/identities/flock/${encodeURIComponent(identityId)}`, { port, requestHost, timeoutMs: 3_000 });
    const response: Record<string, unknown> = { ok: true, persisted: true, deleted, applied: apply.applied, flock: { id: identityId, deleted } }; if (apply.body && typeof apply.body === "object") { const record = apply.body as Record<string, unknown>; if (record.flock && typeof record.flock === "object") response.flock = record.flock; }
    if (!apply.applied) { response.applyError = apply.error ?? "OpenCodeRouter did not apply the update"; if (typeof apply.status === "number") response.applyStatus = apply.status; }
    await recordAudit(workspace.path, { id: shortId(), workspaceId: workspace.id, actor: ctx.actor ?? { type: "remote" }, action: "opencodeRouter.flock.identity.delete", target: "opencodeRouter.flock", summary: `Deleted Flock identity (${identityId})`, timestamp: Date.now() });
    return jsonResponse(response);
  });

  addRoute(routes, "GET", "/workspace/:id/opencode-router/identities/twist", "client", async (ctx) => {
    requireClientScope(ctx, "collaborator"); const workspace = await resolveWorkspace(config, ctx.params.id); const workspaceIdentityId = normalizeOpenCodeRouterIdentityId(workspace.id); const healthPortParam = parseInteger(ctx.url.searchParams.get("healthPort") ?? undefined); const port = healthPortParam ?? resolveOpenCodeRouterHealthPort(); const requestHost = ctx.url.hostname;
    const apply = await tryFetchOpenCodeRouterHealth("GET", "/identities/twist", { port, requestHost, timeoutMs: 2_000 });
    if (apply.applied && apply.body && typeof apply.body === "object") { const payload = apply.body as Record<string, unknown>; const rawItems = (payload as any).items; if (Array.isArray(rawItems)) { const items = rawItems.filter((entry): entry is Record<string, unknown> => Boolean(entry && typeof entry === "object" && !Array.isArray(entry))).map((entry) => ({ id: normalizeOpenCodeRouterIdentityId(entry.id), enabled: entry.enabled === undefined ? true : entry.enabled === true || entry.enabled === "true", running: entry.running === true || entry.running === "true" })).filter((item) => item.id === workspaceIdentityId); return jsonResponse({ ...payload, items }); } return jsonResponse(payload); }
    const current = await readOpenCodeRouterConfigFile(resolveOpenCodeRouterConfigPath()); const channels = ensurePlainObject(current.channels); const twist = ensurePlainObject(channels.twist); const accountsRaw = (twist as any).accounts; const accounts = Array.isArray(accountsRaw) ? (accountsRaw as unknown[]) : []; const items = accounts.filter((entry): entry is Record<string, unknown> => Boolean(entry && typeof entry === "object" && !Array.isArray(entry))).map((entry) => ({ id: normalizeOpenCodeRouterIdentityId(entry.id), enabled: entry.enabled === undefined ? true : entry.enabled === true || entry.enabled === "true", running: false })).filter((item) => item.id === workspaceIdentityId);
    return jsonResponse({ ok: true, items });
  });
  addRoute(routes, "POST", "/workspace/:id/opencode-router/identities/twist", "client", async (ctx) => {
    ensureWritable(config); requireClientScope(ctx, "collaborator"); const workspace = await resolveWorkspace(config, ctx.params.id); const body = await readJsonBody(ctx.request); const webhookUrl = typeof body.webhookUrl === "string" ? body.webhookUrl.trim() : ""; const enabled = body.enabled === undefined ? true : body.enabled === true || body.enabled === "true"; const workspaceIdentityId = normalizeOpenCodeRouterIdentityId(workspace.id); const requestedId = typeof body.id === "string" ? normalizeOpenCodeRouterIdentityId(body.id) : "";
    if (requestedId && requestedId !== workspaceIdentityId) throw new ApiError(400, "identity_mismatch", `Identity id is scoped to this workspace (${workspace.id}).`, { expected: workspaceIdentityId, received: requestedId }); const identityId = workspaceIdentityId; if (identityId === "env") throw new ApiError(400, "invalid_identity", "Identity id 'env' is reserved");
    const healthPort = normalizeHealthPort(body.healthPort); const requestHost = ctx.url.hostname; if (!webhookUrl) throw new ApiError(400, "token_required", "Twist webhookUrl is required");
    await requireApproval(ctx, { workspaceId: workspace.id, action: "opencodeRouter.twist.identity.upsert", summary: `Upsert Twist identity (${identityId})`, paths: [resolveOpenCodeRouterConfigPath()] }); await persistOpenCodeRouterTwistIdentity({ id: identityId, webhookUrl, enabled, directory: workspace.path });
    const port = healthPort ?? resolveOpenCodeRouterHealthPort(); const apply = await tryPostOpenCodeRouterHealth("/identities/twist", { id: identityId, webhookUrl, enabled, directory: workspace.path }, { port, requestHost, timeoutMs: 3_000 });
    const response: Record<string, unknown> = { ok: true, persisted: true, applied: apply.applied, twist: { id: identityId, enabled } }; if (apply.body && typeof apply.body === "object") { const record = apply.body as Record<string, unknown>; if (record.twist && typeof record.twist === "object") response.twist = record.twist; }
    if (!apply.applied) { response.applyError = apply.error ?? "OpenCodeRouter did not apply the update"; if (typeof apply.status === "number") response.applyStatus = apply.status; }
    await recordAudit(workspace.path, { id: shortId(), workspaceId: workspace.id, actor: ctx.actor ?? { type: "remote" }, action: "opencodeRouter.twist.identity.upsert", target: "opencodeRouter.twist", summary: `Upserted Twist identity (${identityId})`, timestamp: Date.now() });
    return jsonResponse(response);
  });
  addRoute(routes, "DELETE", "/workspace/:id/opencode-router/identities/twist/:identityId", "client", async (ctx) => {
    ensureWritable(config); requireClientScope(ctx, "collaborator"); const workspace = await resolveWorkspace(config, ctx.params.id); const workspaceIdentityId = normalizeOpenCodeRouterIdentityId(workspace.id); const requestedId = normalizeOpenCodeRouterIdentityId(ctx.params.identityId);
    if (requestedId && requestedId !== workspaceIdentityId) throw new ApiError(400, "identity_mismatch", `Identity id is scoped to this workspace (${workspace.id}).`, { expected: workspaceIdentityId, received: requestedId }); const identityId = workspaceIdentityId; if (identityId === "env") throw new ApiError(400, "invalid_identity", "Identity id 'env' is reserved");
    await requireApproval(ctx, { workspaceId: workspace.id, action: "opencodeRouter.twist.identity.delete", summary: `Delete Twist identity (${identityId})`, paths: [resolveOpenCodeRouterConfigPath()] }); const deleted = await deleteOpenCodeRouterTwistIdentity(identityId);
    const healthPortParam = parseInteger(ctx.url.searchParams.get("healthPort") ?? undefined); const port = healthPortParam ?? resolveOpenCodeRouterHealthPort(); const requestHost = ctx.url.hostname; const apply = await tryFetchOpenCodeRouterHealth("DELETE", `/identities/twist/${encodeURIComponent(identityId)}`, { port, requestHost, timeoutMs: 3_000 });
    const response: Record<string, unknown> = { ok: true, persisted: true, deleted, applied: apply.applied, twist: { id: identityId, deleted } }; if (apply.body && typeof apply.body === "object") { const record = apply.body as Record<string, unknown>; if (record.twist && typeof record.twist === "object") response.twist = record.twist; }
    if (!apply.applied) { response.applyError = apply.error ?? "OpenCodeRouter did not apply the update"; if (typeof apply.status === "number") response.applyStatus = apply.status; }
    await recordAudit(workspace.path, { id: shortId(), workspaceId: workspace.id, actor: ctx.actor ?? { type: "remote" }, action: "opencodeRouter.twist.identity.delete", target: "opencodeRouter.twist", summary: `Deleted Twist identity (${identityId})`, timestamp: Date.now() });
    return jsonResponse(response);
  });

  addRoute(routes, "GET", "/workspace/:id/opencode-router/identities/dingtalk", "client", async (ctx) => {
    requireClientScope(ctx, "collaborator"); const workspace = await resolveWorkspace(config, ctx.params.id); const workspaceIdentityId = normalizeOpenCodeRouterIdentityId(workspace.id); const healthPortParam = parseInteger(ctx.url.searchParams.get("healthPort") ?? undefined); const port = healthPortParam ?? resolveOpenCodeRouterHealthPort(); const requestHost = ctx.url.hostname;
    const apply = await tryFetchOpenCodeRouterHealth("GET", "/identities/dingtalk", { port, requestHost, timeoutMs: 2_000 });
    if (apply.applied && apply.body && typeof apply.body === "object") { const payload = apply.body as Record<string, unknown>; const rawItems = (payload as any).items; if (Array.isArray(rawItems)) { const items = rawItems.filter((entry): entry is Record<string, unknown> => Boolean(entry && typeof entry === "object" && !Array.isArray(entry))).map((entry) => ({ id: normalizeOpenCodeRouterIdentityId(entry.id), enabled: entry.enabled === undefined ? true : entry.enabled === true || entry.enabled === "true", running: entry.running === true || entry.running === "true" })).filter((item) => item.id === workspaceIdentityId); return jsonResponse({ ...payload, items }); } return jsonResponse(payload); }
    const current = await readOpenCodeRouterConfigFile(resolveOpenCodeRouterConfigPath()); const channels = ensurePlainObject(current.channels); const dingtalk = ensurePlainObject(channels.dingtalk); const accountsRaw = (dingtalk as any).accounts; const accounts = Array.isArray(accountsRaw) ? (accountsRaw as unknown[]) : []; const items = accounts.filter((entry): entry is Record<string, unknown> => Boolean(entry && typeof entry === "object" && !Array.isArray(entry))).map((entry) => ({ id: normalizeOpenCodeRouterIdentityId(entry.id), enabled: entry.enabled === undefined ? true : entry.enabled === true || entry.enabled === "true", running: false })).filter((item) => item.id === workspaceIdentityId);
    return jsonResponse({ ok: true, items });
  });
  addRoute(routes, "POST", "/workspace/:id/opencode-router/identities/dingtalk", "client", async (ctx) => {
    ensureWritable(config); requireClientScope(ctx, "collaborator"); const workspace = await resolveWorkspace(config, ctx.params.id); const body = await readJsonBody(ctx.request); const webhookUrl = typeof body.webhookUrl === "string" ? body.webhookUrl.trim() : ""; const enabled = body.enabled === undefined ? true : body.enabled === true || body.enabled === "true"; const workspaceIdentityId = normalizeOpenCodeRouterIdentityId(workspace.id); const requestedId = typeof body.id === "string" ? normalizeOpenCodeRouterIdentityId(body.id) : "";
    if (requestedId && requestedId !== workspaceIdentityId) throw new ApiError(400, "identity_mismatch", `Identity id is scoped to this workspace (${workspace.id}).`, { expected: workspaceIdentityId, received: requestedId }); const identityId = workspaceIdentityId; if (identityId === "env") throw new ApiError(400, "invalid_identity", "Identity id 'env' is reserved");
    const healthPort = normalizeHealthPort(body.healthPort); const requestHost = ctx.url.hostname; if (!webhookUrl) throw new ApiError(400, "token_required", "DingTalk webhookUrl is required");
    await requireApproval(ctx, { workspaceId: workspace.id, action: "opencodeRouter.dingtalk.identity.upsert", summary: `Upsert DingTalk identity (${identityId})`, paths: [resolveOpenCodeRouterConfigPath()] }); await persistOpenCodeRouterDingTalkIdentity({ id: identityId, webhookUrl, enabled, directory: workspace.path });
    const port = healthPort ?? resolveOpenCodeRouterHealthPort(); const apply = await tryPostOpenCodeRouterHealth("/identities/dingtalk", { id: identityId, webhookUrl, enabled, directory: workspace.path }, { port, requestHost, timeoutMs: 3_000 });
    const response: Record<string, unknown> = { ok: true, persisted: true, applied: apply.applied, dingtalk: { id: identityId, enabled } }; if (apply.body && typeof apply.body === "object") { const record = apply.body as Record<string, unknown>; if (record.dingtalk && typeof record.dingtalk === "object") response.dingtalk = record.dingtalk; }
    if (!apply.applied) { response.applyError = apply.error ?? "OpenCodeRouter did not apply the update"; if (typeof apply.status === "number") response.applyStatus = apply.status; }
    await recordAudit(workspace.path, { id: shortId(), workspaceId: workspace.id, actor: ctx.actor ?? { type: "remote" }, action: "opencodeRouter.dingtalk.identity.upsert", target: "opencodeRouter.dingtalk", summary: `Upserted DingTalk identity (${identityId})`, timestamp: Date.now() });
    return jsonResponse(response);
  });
  addRoute(routes, "DELETE", "/workspace/:id/opencode-router/identities/dingtalk/:identityId", "client", async (ctx) => {
    ensureWritable(config); requireClientScope(ctx, "collaborator"); const workspace = await resolveWorkspace(config, ctx.params.id); const workspaceIdentityId = normalizeOpenCodeRouterIdentityId(workspace.id); const requestedId = normalizeOpenCodeRouterIdentityId(ctx.params.identityId);
    if (requestedId && requestedId !== workspaceIdentityId) throw new ApiError(400, "identity_mismatch", `Identity id is scoped to this workspace (${workspace.id}).`, { expected: workspaceIdentityId, received: requestedId }); const identityId = workspaceIdentityId; if (identityId === "env") throw new ApiError(400, "invalid_identity", "Identity id 'env' is reserved");
    await requireApproval(ctx, { workspaceId: workspace.id, action: "opencodeRouter.dingtalk.identity.delete", summary: `Delete DingTalk identity (${identityId})`, paths: [resolveOpenCodeRouterConfigPath()] }); const deleted = await deleteOpenCodeRouterDingTalkIdentity(identityId);
    const healthPortParam = parseInteger(ctx.url.searchParams.get("healthPort") ?? undefined); const port = healthPortParam ?? resolveOpenCodeRouterHealthPort(); const requestHost = ctx.url.hostname; const apply = await tryFetchOpenCodeRouterHealth("DELETE", `/identities/dingtalk/${encodeURIComponent(identityId)}`, { port, requestHost, timeoutMs: 3_000 });
    const response: Record<string, unknown> = { ok: true, persisted: true, deleted, applied: apply.applied, dingtalk: { id: identityId, deleted } }; if (apply.body && typeof apply.body === "object") { const record = apply.body as Record<string, unknown>; if (record.dingtalk && typeof record.dingtalk === "object") response.dingtalk = record.dingtalk; }
    if (!apply.applied) { response.applyError = apply.error ?? "OpenCodeRouter did not apply the update"; if (typeof apply.status === "number") response.applyStatus = apply.status; }
    await recordAudit(workspace.path, { id: shortId(), workspaceId: workspace.id, actor: ctx.actor ?? { type: "remote" }, action: "opencodeRouter.dingtalk.identity.delete", target: "opencodeRouter.dingtalk", summary: `Deleted DingTalk identity (${identityId})`, timestamp: Date.now() });
    return jsonResponse(response);
  });

  addRoute(routes, "GET", "/workspace/:id/opencode-router/identities/zalo", "client", async (ctx) => {
    requireClientScope(ctx, "collaborator"); const workspace = await resolveWorkspace(config, ctx.params.id); const workspaceIdentityId = normalizeOpenCodeRouterIdentityId(workspace.id); const healthPortParam = parseInteger(ctx.url.searchParams.get("healthPort") ?? undefined); const port = healthPortParam ?? resolveOpenCodeRouterHealthPort(); const requestHost = ctx.url.hostname;
    const apply = await tryFetchOpenCodeRouterHealth("GET", "/identities/zalo", { port, requestHost, timeoutMs: 2_000 });
    if (apply.applied && apply.body && typeof apply.body === "object") { const payload = apply.body as Record<string, unknown>; const rawItems = (payload as any).items; if (Array.isArray(rawItems)) { const items = rawItems.filter((entry): entry is Record<string, unknown> => Boolean(entry && typeof entry === "object" && !Array.isArray(entry))).map((entry) => ({ id: normalizeOpenCodeRouterIdentityId(entry.id), enabled: entry.enabled === undefined ? true : entry.enabled === true || entry.enabled === "true", running: entry.running === true || entry.running === "true" })).filter((item) => item.id === workspaceIdentityId); return jsonResponse({ ...payload, items }); } return jsonResponse(payload); }
    const current = await readOpenCodeRouterConfigFile(resolveOpenCodeRouterConfigPath()); const channels = ensurePlainObject(current.channels); const zalo = ensurePlainObject(channels.zalo); const accountsRaw = (zalo as any).accounts; const accounts = Array.isArray(accountsRaw) ? (accountsRaw as unknown[]) : []; const items = accounts.filter((entry): entry is Record<string, unknown> => Boolean(entry && typeof entry === "object" && !Array.isArray(entry))).map((entry) => ({ id: normalizeOpenCodeRouterIdentityId(entry.id), enabled: entry.enabled === undefined ? true : entry.enabled === true || entry.enabled === "true", running: false })).filter((item) => item.id === workspaceIdentityId);
    return jsonResponse({ ok: true, items });
  });
  addRoute(routes, "POST", "/workspace/:id/opencode-router/identities/zalo", "client", async (ctx) => {
    ensureWritable(config); requireClientScope(ctx, "collaborator"); const workspace = await resolveWorkspace(config, ctx.params.id); const body = await readJsonBody(ctx.request); const webhookUrl = typeof body.webhookUrl === "string" ? body.webhookUrl.trim() : ""; const enabled = body.enabled === undefined ? true : body.enabled === true || body.enabled === "true"; const workspaceIdentityId = normalizeOpenCodeRouterIdentityId(workspace.id); const requestedId = typeof body.id === "string" ? normalizeOpenCodeRouterIdentityId(body.id) : "";
    if (requestedId && requestedId !== workspaceIdentityId) throw new ApiError(400, "identity_mismatch", `Identity id is scoped to this workspace (${workspace.id}).`, { expected: workspaceIdentityId, received: requestedId }); const identityId = workspaceIdentityId; if (identityId === "env") throw new ApiError(400, "invalid_identity", "Identity id 'env' is reserved");
    const healthPort = normalizeHealthPort(body.healthPort); const requestHost = ctx.url.hostname; if (!webhookUrl) throw new ApiError(400, "token_required", "Zalo webhookUrl is required");
    await requireApproval(ctx, { workspaceId: workspace.id, action: "opencodeRouter.zalo.identity.upsert", summary: `Upsert Zalo identity (${identityId})`, paths: [resolveOpenCodeRouterConfigPath()] }); await persistOpenCodeRouterZaloIdentity({ id: identityId, webhookUrl, enabled, directory: workspace.path });
    const port = healthPort ?? resolveOpenCodeRouterHealthPort(); const apply = await tryPostOpenCodeRouterHealth("/identities/zalo", { id: identityId, webhookUrl, enabled, directory: workspace.path }, { port, requestHost, timeoutMs: 3_000 });
    const response: Record<string, unknown> = { ok: true, persisted: true, applied: apply.applied, zalo: { id: identityId, enabled } }; if (apply.body && typeof apply.body === "object") { const record = apply.body as Record<string, unknown>; if (record.zalo && typeof record.zalo === "object") response.zalo = record.zalo; }
    if (!apply.applied) { response.applyError = apply.error ?? "OpenCodeRouter did not apply the update"; if (typeof apply.status === "number") response.applyStatus = apply.status; }
    await recordAudit(workspace.path, { id: shortId(), workspaceId: workspace.id, actor: ctx.actor ?? { type: "remote" }, action: "opencodeRouter.zalo.identity.upsert", target: "opencodeRouter.zalo", summary: `Upserted Zalo identity (${identityId})`, timestamp: Date.now() });
    return jsonResponse(response);
  });
  addRoute(routes, "DELETE", "/workspace/:id/opencode-router/identities/zalo/:identityId", "client", async (ctx) => {
    ensureWritable(config); requireClientScope(ctx, "collaborator"); const workspace = await resolveWorkspace(config, ctx.params.id); const workspaceIdentityId = normalizeOpenCodeRouterIdentityId(workspace.id); const requestedId = normalizeOpenCodeRouterIdentityId(ctx.params.identityId);
    if (requestedId && requestedId !== workspaceIdentityId) throw new ApiError(400, "identity_mismatch", `Identity id is scoped to this workspace (${workspace.id}).`, { expected: workspaceIdentityId, received: requestedId }); const identityId = workspaceIdentityId; if (identityId === "env") throw new ApiError(400, "invalid_identity", "Identity id 'env' is reserved");
    await requireApproval(ctx, { workspaceId: workspace.id, action: "opencodeRouter.zalo.identity.delete", summary: `Delete Zalo identity (${identityId})`, paths: [resolveOpenCodeRouterConfigPath()] }); const deleted = await deleteOpenCodeRouterZaloIdentity(identityId);
    const healthPortParam = parseInteger(ctx.url.searchParams.get("healthPort") ?? undefined); const port = healthPortParam ?? resolveOpenCodeRouterHealthPort(); const requestHost = ctx.url.hostname; const apply = await tryFetchOpenCodeRouterHealth("DELETE", `/identities/zalo/${encodeURIComponent(identityId)}`, { port, requestHost, timeoutMs: 3_000 });
    const response: Record<string, unknown> = { ok: true, persisted: true, deleted, applied: apply.applied, zalo: { id: identityId, deleted } }; if (apply.body && typeof apply.body === "object") { const record = apply.body as Record<string, unknown>; if (record.zalo && typeof record.zalo === "object") response.zalo = record.zalo; }
    if (!apply.applied) { response.applyError = apply.error ?? "OpenCodeRouter did not apply the update"; if (typeof apply.status === "number") response.applyStatus = apply.status; }
    await recordAudit(workspace.path, { id: shortId(), workspaceId: workspace.id, actor: ctx.actor ?? { type: "remote" }, action: "opencodeRouter.zalo.identity.delete", target: "opencodeRouter.zalo", summary: `Deleted Zalo identity (${identityId})`, timestamp: Date.now() });
    return jsonResponse(response);
  });

  addRoute(routes, "GET", "/workspace/:id/opencode-router/bindings", "client", async (ctx) => {
    requireClientScope(ctx, "collaborator");
    const workspace = await resolveWorkspace(config, ctx.params.id);
    const workspaceIdentityId = normalizeOpenCodeRouterIdentityId(workspace.id);
    const healthPortParam = parseInteger(ctx.url.searchParams.get("healthPort") ?? undefined);
    const port = healthPortParam ?? resolveOpenCodeRouterHealthPort();
    const requestHost = ctx.url.hostname;

    const search = new URLSearchParams();
    const channel = (ctx.url.searchParams.get("channel") ?? "").trim();
    const identityIdParam = (ctx.url.searchParams.get("identityId") ?? "").trim();
    const requestedId = identityIdParam ? normalizeOpenCodeRouterIdentityId(identityIdParam) : "";
    if (requestedId && requestedId !== workspaceIdentityId) {
      throw new ApiError(
        400,
        "identity_mismatch",
        `Identity id is scoped to this workspace (${workspace.id}).`,
        { expected: workspaceIdentityId, received: requestedId },
      );
    }
    if (channel) search.set("channel", channel);
    search.set("identityId", workspaceIdentityId);
    const suffix = search.toString();
    const pathname = suffix ? `/bindings?${suffix}` : "/bindings";

    const apply = await tryFetchOpenCodeRouterHealth("GET", pathname, { port, requestHost, timeoutMs: 2_000 });
    if (apply.applied && apply.body && typeof apply.body === "object") {
      return jsonResponse(apply.body);
    }
    throw new ApiError(503, "opencodeRouter_unreachable", "OpenCodeRouter is not reachable on this host", {
      port,
      error: apply.error,
      status: apply.status,
    });
  });

  addRoute(routes, "POST", "/workspace/:id/opencode-router/bindings", "client", async (ctx) => {
    ensureWritable(config);
    requireClientScope(ctx, "collaborator");
    const workspace = await resolveWorkspace(config, ctx.params.id);
    const workspaceIdentityId = normalizeOpenCodeRouterIdentityId(workspace.id);
    const body = await readJsonBody(ctx.request);
    const channel = typeof body.channel === "string" ? body.channel.trim().toLowerCase() : "";
    const identityIdParam = typeof body.identityId === "string" ? body.identityId.trim() : "";
    const requestedId = identityIdParam ? normalizeOpenCodeRouterIdentityId(identityIdParam) : "";
    if (requestedId && requestedId !== workspaceIdentityId) {
      throw new ApiError(
        400,
        "identity_mismatch",
        `Identity id is scoped to this workspace (${workspace.id}).`,
        { expected: workspaceIdentityId, received: requestedId },
      );
    }
    const identityId = workspaceIdentityId;
    const peerId = typeof body.peerId === "string" ? body.peerId.trim() : "";
    const directory = typeof body.directory === "string" ? body.directory.trim() : "";
    const healthPort = normalizeHealthPort(body.healthPort);
    const requestHost = ctx.url.hostname;

    if (
      channel !== "telegram" &&
      channel !== "whatsapp" &&
      channel !== "discord" &&
      channel !== "matrix" &&
      channel !== "email" &&
      channel !== "webhooks" &&
      channel !== "signal" &&
      channel !== "teams" &&
      channel !== "mattermost" &&
      channel !== "googlechat" &&
      channel !== "webex" &&
      channel !== "feishu" &&
      channel !== "zulip" &&
      channel !== "line" &&
      channel !== "viber" &&
      channel !== "facebook" &&
      channel !== "mastodon" &&
      channel !== "bluesky" &&
      channel !== "reddit" &&
      channel !== "linkedin" &&
      channel !== "twitch" &&
      channel !== "irc" &&
      channel !== "xmpp" &&
      channel !== "guilded" &&
      channel !== "revolt" &&
      channel !== "keybase" &&
      channel !== "discourse" &&
      channel !== "gitter" &&
      channel !== "threema" &&
      channel !== "nostr" &&
      channel !== "mumble" &&
      channel !== "nextcloudtalk" &&
      channel !== "rocketchat" &&
      channel !== "ntfy" &&
      channel !== "gotify" &&
      channel !== "pumble" &&
      channel !== "flock" &&
      channel !== "twist" &&
      channel !== "dingtalk" &&
      channel !== "zalo" &&
      channel !== "slack"
    ) {
      throw new ApiError(400, "invalid_channel", "channel must be 'telegram', 'whatsapp', 'discord', 'matrix', 'email', 'webhooks', 'signal', 'teams', 'mattermost', 'googlechat', 'webex', 'feishu', 'zulip', 'line', 'viber', 'facebook', 'mastodon', 'bluesky', 'reddit', 'linkedin', 'twitch', 'irc', 'xmpp', 'guilded', 'revolt', 'keybase', 'discourse', 'gitter', 'threema', 'nostr', 'mumble', 'nextcloudtalk', 'rocketchat', 'ntfy', 'gotify', 'pumble', 'flock', 'twist', 'dingtalk', 'zalo', or 'slack'");
    }
    if (!peerId) {
      throw new ApiError(400, "peer_required", "peerId is required");
    }

    const action = directory ? "opencodeRouter.binding.set" : "opencodeRouter.binding.clear";
    const summary = directory
      ? `Bind ${channel}/${identityId}:${peerId} -> ${directory}`
      : `Clear binding for ${channel}/${identityId}:${peerId}`;

    await requireApproval(ctx, {
      workspaceId: workspace.id,
      action,
      summary,
      paths: [resolveOpenCodeRouterConfigPath()],
    });

    const port = healthPort ?? resolveOpenCodeRouterHealthPort();
    const payload: Record<string, unknown> = {
      channel,
      identityId,
      peerId,
      ...(directory ? { directory } : {}),
    };
    const apply = await tryPostOpenCodeRouterHealth("/bindings", payload, { port, requestHost, timeoutMs: 3_000 });
    if (!apply.applied) {
      throw new ApiError(503, "opencodeRouter_unreachable", "OpenCodeRouter did not apply binding update", {
        port,
        error: apply.error,
        status: apply.status,
      });
    }

    await recordAudit(workspace.path, {
      id: shortId(),
      workspaceId: workspace.id,
      actor: ctx.actor ?? { type: "remote" },
      action,
      target: "opencodeRouter.binding",
      summary,
      timestamp: Date.now(),
    });

    if (apply.body && typeof apply.body === "object") {
      return jsonResponse(apply.body);
    }
    return jsonResponse({ ok: true });
  });

  addRoute(routes, "POST", "/workspace/:id/opencode-router/send", "client", async (ctx) => {
    requireClientScope(ctx, "collaborator");
    const workspace = await resolveWorkspace(config, ctx.params.id);
    const workspaceIdentityId = normalizeOpenCodeRouterIdentityId(workspace.id);
    const body = await readJsonBody(ctx.request);
    const channel = typeof body.channel === "string" ? body.channel.trim().toLowerCase() : "";
    const text = typeof body.text === "string" ? body.text : "";
    const peerId = typeof body.peerId === "string" ? body.peerId.trim() : "";
    const autoBind = body.autoBind === true || body.autoBind === "true";
    const directoryInput = typeof body.directory === "string" ? body.directory.trim() : "";
    const directory = directoryInput || workspace.path;
    const healthPort = normalizeHealthPort(body.healthPort);
    const requestHost = ctx.url.hostname;

    const identityIdParam = typeof body.identityId === "string" ? body.identityId.trim() : "";
    const requestedId = identityIdParam ? normalizeOpenCodeRouterIdentityId(identityIdParam) : "";
    if (requestedId && requestedId !== workspaceIdentityId) {
      throw new ApiError(
        400,
        "identity_mismatch",
        `Identity id is scoped to this workspace (${workspace.id}).`,
        { expected: workspaceIdentityId, received: requestedId },
      );
    }
    const identityId = requestedId || undefined;

    if (
      channel !== "telegram" &&
      channel !== "whatsapp" &&
      channel !== "discord" &&
      channel !== "matrix" &&
      channel !== "email" &&
      channel !== "webhooks" &&
      channel !== "signal" &&
      channel !== "teams" &&
      channel !== "mattermost" &&
      channel !== "googlechat" &&
      channel !== "webex" &&
      channel !== "feishu" &&
      channel !== "zulip" &&
      channel !== "line" &&
      channel !== "viber" &&
      channel !== "facebook" &&
      channel !== "mastodon" &&
      channel !== "bluesky" &&
      channel !== "reddit" &&
      channel !== "linkedin" &&
      channel !== "twitch" &&
      channel !== "irc" &&
      channel !== "xmpp" &&
      channel !== "guilded" &&
      channel !== "revolt" &&
      channel !== "keybase" &&
      channel !== "discourse" &&
      channel !== "gitter" &&
      channel !== "threema" &&
      channel !== "nostr" &&
      channel !== "mumble" &&
      channel !== "nextcloudtalk" &&
      channel !== "rocketchat" &&
      channel !== "ntfy" &&
      channel !== "gotify" &&
      channel !== "pumble" &&
      channel !== "flock" &&
      channel !== "twist" &&
      channel !== "dingtalk" &&
      channel !== "zalo" &&
      channel !== "slack"
    ) {
      throw new ApiError(400, "invalid_channel", "channel must be 'telegram', 'whatsapp', 'discord', 'matrix', 'email', 'webhooks', 'signal', 'teams', 'mattermost', 'googlechat', 'webex', 'feishu', 'zulip', 'line', 'viber', 'facebook', 'mastodon', 'bluesky', 'reddit', 'linkedin', 'twitch', 'irc', 'xmpp', 'guilded', 'revolt', 'keybase', 'discourse', 'gitter', 'threema', 'nostr', 'mumble', 'nextcloudtalk', 'rocketchat', 'ntfy', 'gotify', 'pumble', 'flock', 'twist', 'dingtalk', 'zalo', or 'slack'");
    }
    if (!directory.trim() && !peerId) {
      throw new ApiError(400, "directory_required", "directory is required when peerId is not provided");
    }
    if (!text.trim()) {
      throw new ApiError(400, "text_required", "text is required");
    }

    const port = healthPort ?? resolveOpenCodeRouterHealthPort();
    const apply = await tryPostOpenCodeRouterHealth(
      "/send",
      {
        channel,
        ...(identityId ? { identityId } : {}),
        ...(directory.trim() ? { directory } : {}),
        ...(peerId ? { peerId } : {}),
        ...(autoBind ? { autoBind: true } : {}),
        text,
      },
      { port, requestHost, timeoutMs: 5_000 },
    );

    if (!apply.applied) {
      throw new ApiError(503, "opencodeRouter_unreachable", "OpenCodeRouter did not send the message", {
        port,
        error: apply.error,
        status: apply.status,
      });
    }

    await recordAudit(workspace.path, {
      id: shortId(),
      workspaceId: workspace.id,
      actor: ctx.actor ?? { type: "remote" },
      action: "opencodeRouter.send",
      target: `opencodeRouter.${channel}`,
      summary: `Sent outbound ${channel} message${identityId ? ` for ${identityId}` : ""}${peerId ? ` to ${peerId}` : ""}`,
      timestamp: Date.now(),
    });

    if (apply.body && typeof apply.body === "object") {
      return jsonResponse(apply.body);
    }
    return jsonResponse({
      ok: true,
      channel,
      identityId,
      directory,
      attempted: 0,
      sent: 0,
    });
  });

  addRoute(routes, "GET", "/workspace/:id/events", "client", async (ctx) => {
    const workspace = await resolveWorkspace(config, ctx.params.id);
    void ctx;
    return jsonResponse({ items: [], cursor: 0, workspaceId: workspace.id, disabled: true });
  });

  addRoute(routes, "POST", "/workspace/:id/engine/reload", "client", async (ctx) => {
    const workspace = await resolveWorkspace(config, ctx.params.id);
    requireClientScope(ctx, "collaborator");

    await reloadOpencodeEngine(workspace);

    await recordAudit(workspace.path, {
      id: shortId(),
      workspaceId: workspace.id,
      actor: ctx.actor ?? { type: "remote" },
      action: "engine.reload",
      target: workspace.baseUrl ?? "opencode",
      summary: "Reloaded workspace engine",
      timestamp: Date.now(),
    });

    return jsonResponse({ ok: true, reloadedAt: Date.now() });
  });

  addRoute(routes, "GET", "/workspace/:id/inbox", "client", async (ctx) => {
    const workspace = await resolveWorkspace(config, ctx.params.id);
    if (!resolveInboxEnabled()) {
      return jsonResponse({ items: [] });
    }
    const inboxRoot = resolveInboxDir(workspace.path);
    const items = await listInbox(inboxRoot);
    return jsonResponse({ items });
  });

  addRoute(routes, "GET", "/workspace/:id/inbox/:inboxId", "client", async (ctx) => {
    const workspace = await resolveWorkspace(config, ctx.params.id);
    if (!resolveInboxEnabled()) {
      throw new ApiError(404, "inbox_disabled", "Workspace inbox is disabled");
    }
    const inboxRoot = resolveInboxDir(workspace.path);
    const relativePath = decodeInboxId(ctx.params.inboxId);
    const absPath = resolveSafeChildPath(inboxRoot, relativePath);
    if (!(await exists(absPath))) {
      throw new ApiError(404, "inbox_item_not_found", "Inbox item not found");
    }
    const info = await stat(absPath);
    if (!info.isFile()) {
      throw new ApiError(404, "inbox_item_not_found", "Inbox item not found");
    }

    const headers = new Headers();
    headers.set("Content-Type", "application/octet-stream");
    headers.set("Content-Length", String(info.size));
    headers.set("Content-Disposition", `attachment; filename=\"${basename(relativePath)}\"`);
    return new Response((Bun as any).file(absPath), { status: 200, headers });
  });

  addRoute(routes, "POST", "/workspace/:id/inbox", "client", async (ctx) => {
    ensureWritable(config);
    requireClientScope(ctx, "collaborator");
    if (!resolveInboxEnabled()) {
      throw new ApiError(404, "inbox_disabled", "Workspace inbox is disabled");
    }
    const workspace = await resolveWorkspace(config, ctx.params.id);

    const contentType = ctx.request.headers.get("content-type") ?? "";
    if (!contentType.toLowerCase().includes("multipart/form-data")) {
      throw new ApiError(400, "invalid_payload", "Expected multipart/form-data");
    }
    const form = await ctx.request.formData();
    const file = form.get("file");
    if (!(file instanceof File)) {
      throw new ApiError(400, "file_required", "Form field 'file' is required");
    }

    const queryPath = (ctx.url.searchParams.get("path") ?? "").trim();
    const formPath = typeof form.get("path") === "string" ? String(form.get("path") || "").trim() : "";
    const requestedPath = queryPath || formPath || file.name;

    const relativePath = normalizeWorkspaceRelativePath(requestedPath, { allowSubdirs: true });
    const inboxRoot = resolveInboxDir(workspace.path);
    const dest = resolveSafeChildPath(inboxRoot, relativePath);
    const maxBytes = resolveInboxMaxBytes();
    if (file.size > maxBytes) {
      throw new ApiError(413, "file_too_large", "File exceeds upload limit", { maxBytes, size: file.size });
    }

    await requireApproval(ctx, {
      workspaceId: workspace.id,
      action: "workspace.inbox.upload",
      summary: `Upload ${relativePath} to inbox`,
      paths: [dest],
    });

    await ensureDir(dirname(dest));
    const bytes = Buffer.from(await file.arrayBuffer());
    const tmp = `${dest}.tmp-${shortId()}`;
    await writeFile(tmp, bytes);
    await rename(tmp, dest);

    await recordAudit(workspace.path, {
      id: shortId(),
      workspaceId: workspace.id,
      actor: ctx.actor ?? { type: "remote" },
      action: "workspace.inbox.upload",
      target: dest,
      summary: `Uploaded ${relativePath} to inbox`,
      timestamp: Date.now(),
    });

    return jsonResponse({ ok: true, path: relativePath, bytes: file.size });
  });

  addRoute(routes, "GET", "/workspace/:id/artifacts", "client", async (ctx) => {
    const workspace = await resolveWorkspace(config, ctx.params.id);
    if (!resolveOutboxEnabled()) {
      return jsonResponse({ items: [] });
    }
    const outboxRoot = resolveOutboxDir(workspace.path);
    const items = await listArtifacts(outboxRoot);
    return jsonResponse({ items });
  });

  addRoute(routes, "GET", "/workspace/:id/artifacts/:artifactId", "client", async (ctx) => {
    const workspace = await resolveWorkspace(config, ctx.params.id);
    if (!resolveOutboxEnabled()) {
      throw new ApiError(404, "outbox_disabled", "Workspace outbox is disabled");
    }
    const outboxRoot = resolveOutboxDir(workspace.path);
    const relativePath = decodeArtifactId(ctx.params.artifactId);
    const absPath = resolveSafeChildPath(outboxRoot, relativePath);
    if (!(await exists(absPath))) {
      throw new ApiError(404, "artifact_not_found", "Artifact not found");
    }
    const info = await stat(absPath);
    if (!info.isFile()) {
      throw new ApiError(404, "artifact_not_found", "Artifact not found");
    }

    const headers = new Headers();
    headers.set("Content-Type", "application/octet-stream");
    headers.set("Content-Length", String(info.size));
    headers.set("Content-Disposition", `attachment; filename="${basename(relativePath)}"`);
    return new Response((Bun as any).file(absPath), { status: 200, headers });
  });

  addRoute(routes, "POST", "/workspace/:id/files/sessions", "client", async (ctx) => {
    const workspace = await resolveWorkspace(config, ctx.params.id);
    const body = await readJsonBody(ctx.request);
    const ttlMs = parseFileSessionTtlMs((body as Record<string, unknown>).ttlSeconds);
    const requestWrite = (body as Record<string, unknown>).write !== false;
    const canWrite =
      requestWrite &&
      !config.readOnly &&
      scopeRank(ctx.actor?.scope ?? "viewer") >= scopeRank("collaborator");

    const session = fileSessions.create({
      workspaceId: workspace.id,
      workspaceRoot: workspace.path,
      actorTokenHash: ctx.actor?.tokenHash ?? "",
      actorScope: ctx.actor?.scope ?? "viewer",
      canWrite,
      ttlMs,
    });

    return jsonResponse({ session: serializeFileSession(session) });
  });

  addRoute(routes, "POST", "/files/sessions/:sessionId/renew", "client", async (ctx) => {
    const body = await readJsonBody(ctx.request);
    const ttlMs = parseFileSessionTtlMs((body as Record<string, unknown>).ttlSeconds);
    const { session } = resolveFileSession(ctx, ctx.params.sessionId);
    const renewed = fileSessions.renew(session.id, ttlMs);
    if (!renewed) {
      throw new ApiError(404, "file_session_not_found", "File session not found");
    }
    return jsonResponse({ session: serializeFileSession(renewed) });
  });

  addRoute(routes, "DELETE", "/files/sessions/:sessionId", "client", async (ctx) => {
    const { session } = resolveFileSession(ctx, ctx.params.sessionId);
    fileSessions.close(session.id);
    return jsonResponse({ ok: true });
  });

  addRoute(routes, "GET", "/files/sessions/:sessionId/catalog/snapshot", "client", async (ctx) => {
    const { workspace } = resolveFileSession(ctx, ctx.params.sessionId);
    const prefix = parseCatalogPathFilter(ctx.url.searchParams.get("prefix"));
    const after = parseCatalogPathFilter(ctx.url.searchParams.get("after"));
    const includeDirs = ctx.url.searchParams.get("includeDirs") !== "false";
    const limit = parseCatalogLimit(ctx.url.searchParams.get("limit"));

    const entries = await listWorkspaceCatalogEntries(workspace.path);
    const filtered = entries.filter((entry) => {
      if (!includeDirs && entry.kind === "dir") return false;
      if (!matchesCatalogFilter(entry.path, prefix)) return false;
      if (after && entry.path <= after) return false;
      return true;
    });

    const items = filtered.slice(0, limit);
    const truncated = filtered.length > items.length;
    const nextAfter = truncated ? items[items.length - 1]?.path : undefined;
    const events = fileSessions.listWorkspaceEvents(workspace.id, Number.MAX_SAFE_INTEGER);

    return jsonResponse({
      sessionId: ctx.params.sessionId,
      workspaceId: workspace.id,
      generatedAt: Date.now(),
      cursor: events.cursor,
      total: filtered.length,
      truncated,
      nextAfter,
      items,
    });
  });

  addRoute(routes, "GET", "/files/sessions/:sessionId/catalog/events", "client", async (ctx) => {
    const { workspace } = resolveFileSession(ctx, ctx.params.sessionId);
    const since = parseSessionCursor(ctx.url.searchParams.get("since"));
    const events = fileSessions.listWorkspaceEvents(workspace.id, since);
    return jsonResponse(events);
  });

  addRoute(routes, "POST", "/files/sessions/:sessionId/read-batch", "client", async (ctx) => {
    const { workspace } = resolveFileSession(ctx, ctx.params.sessionId);
    const body = await readJsonBody(ctx.request);
    const paths = parseBatchPathList((body as Record<string, unknown>).paths);
    const items: Array<Record<string, unknown>> = [];

    for (const relativePath of paths) {
      try {
        const absPath = resolveSafeChildPath(workspace.path, relativePath);
        if (!(await exists(absPath))) {
          items.push({ ok: false, path: relativePath, code: "file_not_found", message: "File not found" });
          continue;
        }
        const info = await stat(absPath);
        if (!info.isFile()) {
          items.push({ ok: false, path: relativePath, code: "file_not_found", message: "File not found" });
          continue;
        }
        if (info.size > FILE_SESSION_MAX_FILE_BYTES) {
          items.push({
            ok: false,
            path: relativePath,
            code: "file_too_large",
            message: "File exceeds size limit",
            maxBytes: FILE_SESSION_MAX_FILE_BYTES,
            size: info.size,
          });
          continue;
        }

        const content = await readFile(absPath);
        items.push({
          ok: true,
          path: relativePath,
          kind: "file",
          bytes: info.size,
          updatedAt: info.mtimeMs,
          revision: fileRevision(info),
          contentBase64: content.toString("base64"),
        });
      } catch (error) {
        const message = error instanceof ApiError ? error.message : "Unable to read file";
        const code = error instanceof ApiError ? error.code : "read_failed";
        items.push({ ok: false, path: relativePath, code, message });
      }
    }

    return jsonResponse({ items });
  });

  addRoute(routes, "POST", "/files/sessions/:sessionId/write-batch", "client", async (ctx) => {
    ensureWritable(config);
    requireClientScope(ctx, "collaborator");
    const { session, workspace } = resolveFileSession(ctx, ctx.params.sessionId);
    if (!session.canWrite) {
      throw new ApiError(403, "forbidden", "File session is read-only");
    }

    const body = await readJsonBody(ctx.request);
    const writes = parseBatchWriteList((body as Record<string, unknown>).writes);
    const items: Array<Record<string, unknown>> = [];

    const plan: Array<{
      path: string;
      absPath: string;
      bytes: Buffer;
      ifMatchRevision?: string;
      force?: boolean;
      beforeRevision: string | null;
    }> = [];

    for (const write of writes) {
      try {
        const absPath = resolveSafeChildPath(workspace.path, write.path);
        const bytes = Buffer.from(write.contentBase64, "base64");
        if (bytes.byteLength > FILE_SESSION_MAX_FILE_BYTES) {
          items.push({
            ok: false,
            path: write.path,
            code: "file_too_large",
            message: "File exceeds size limit",
            maxBytes: FILE_SESSION_MAX_FILE_BYTES,
            size: bytes.byteLength,
          });
          continue;
        }

        const before = (await exists(absPath)) ? await stat(absPath) : null;
        if (before && !before.isFile()) {
          items.push({ ok: false, path: write.path, code: "invalid_path", message: "Path must point to a file" });
          continue;
        }
        const beforeRevision = before ? fileRevision(before) : null;
        if (!write.force && write.ifMatchRevision && write.ifMatchRevision !== beforeRevision) {
          items.push({
            ok: false,
            path: write.path,
            code: "conflict",
            message: "File changed since it was loaded",
            expectedRevision: write.ifMatchRevision,
            currentRevision: beforeRevision,
          });
          continue;
        }

        plan.push({
          path: write.path,
          absPath,
          bytes,
          beforeRevision,
          ...(write.ifMatchRevision ? { ifMatchRevision: write.ifMatchRevision } : {}),
          ...(write.force ? { force: true } : {}),
        });
      } catch (error) {
        const message = error instanceof ApiError ? error.message : "Invalid write request";
        const code = error instanceof ApiError ? error.code : "invalid_payload";
        items.push({ ok: false, path: write.path, code, message });
      }
    }

    if (plan.length) {
      await requireApproval(ctx, {
        workspaceId: workspace.id,
        action: "workspace.files.session.write",
        summary: `Write ${plan.length} file(s) via file session`,
        paths: plan.map((item) => item.absPath),
      });
    }

    for (const entry of plan) {
      try {
        const before = (await exists(entry.absPath)) ? await stat(entry.absPath) : null;
        const currentRevision = before ? fileRevision(before) : null;
        if (!entry.force && entry.ifMatchRevision && currentRevision !== entry.ifMatchRevision) {
          items.push({
            ok: false,
            path: entry.path,
            code: "conflict",
            message: "File changed before write could be applied",
            expectedRevision: entry.ifMatchRevision,
            currentRevision,
          });
          continue;
        }

        await ensureDir(dirname(entry.absPath));
        const tmp = `${entry.absPath}.tmp-${shortId()}`;
        await writeFile(tmp, entry.bytes);
        await rename(tmp, entry.absPath);
        const after = await stat(entry.absPath);
        const revision = fileRevision(after);

        recordWorkspaceFileEvent(workspace.id, { type: "write", path: entry.path, revision });

        await recordAudit(workspace.path, {
          id: shortId(),
          workspaceId: workspace.id,
          actor: ctx.actor ?? { type: "remote" },
          action: "workspace.files.session.write",
          target: entry.absPath,
          summary: `Wrote ${entry.path} via file session`,
          timestamp: Date.now(),
        });

        items.push({
          ok: true,
          path: entry.path,
          bytes: entry.bytes.byteLength,
          updatedAt: after.mtimeMs,
          revision,
          previousRevision: entry.beforeRevision,
        });
      } catch (error) {
        const message = error instanceof Error ? error.message : "Failed to write file";
        items.push({ ok: false, path: entry.path, code: "write_failed", message });
      }
    }

    const events = fileSessions.listWorkspaceEvents(workspace.id, Number.MAX_SAFE_INTEGER);
    return jsonResponse({ items, cursor: events.cursor });
  });

  addRoute(routes, "POST", "/files/sessions/:sessionId/ops", "client", async (ctx) => {
    ensureWritable(config);
    requireClientScope(ctx, "collaborator");
    const { session, workspace } = resolveFileSession(ctx, ctx.params.sessionId);
    if (!session.canWrite) {
      throw new ApiError(403, "forbidden", "File session is read-only");
    }

    const body = await readJsonBody(ctx.request);
    const operations = Array.isArray((body as Record<string, unknown>).operations)
      ? ((body as Record<string, unknown>).operations as Array<Record<string, unknown>>)
      : null;
    if (!operations || !operations.length) {
      throw new ApiError(400, "invalid_payload", "operations must be a non-empty array");
    }
    if (operations.length > FILE_SESSION_MAX_BATCH_ITEMS) {
      throw new ApiError(400, "invalid_payload", `operations must include <= ${FILE_SESSION_MAX_BATCH_ITEMS} items`);
    }

    const items: Array<Record<string, unknown>> = [];
    const approvalPaths: string[] = [];
    for (const op of operations) {
      if (typeof op?.path === "string" && op.path.trim()) {
        approvalPaths.push(resolveSafeChildPath(workspace.path, normalizeWorkspaceRelativePath(op.path, { allowSubdirs: true })));
      }
      if (typeof op?.from === "string" && op.from.trim()) {
        approvalPaths.push(resolveSafeChildPath(workspace.path, normalizeWorkspaceRelativePath(op.from, { allowSubdirs: true })));
      }
      if (typeof op?.to === "string" && op.to.trim()) {
        approvalPaths.push(resolveSafeChildPath(workspace.path, normalizeWorkspaceRelativePath(op.to, { allowSubdirs: true })));
      }
    }

    if (approvalPaths.length) {
      await requireApproval(ctx, {
        workspaceId: workspace.id,
        action: "workspace.files.session.ops",
        summary: `Apply ${operations.length} file operation(s) via file session`,
        paths: approvalPaths,
      });
    }

    for (const op of operations) {
      const type = String(op.type ?? "").trim();
      try {
        if (type === "mkdir") {
          const path = normalizeWorkspaceRelativePath(String(op.path ?? ""), { allowSubdirs: true });
          const absPath = resolveSafeChildPath(workspace.path, path);
          await ensureDir(absPath);
          recordWorkspaceFileEvent(workspace.id, { type: "mkdir", path });
          items.push({ ok: true, type, path });
          continue;
        }

        if (type === "delete") {
          const path = normalizeWorkspaceRelativePath(String(op.path ?? ""), { allowSubdirs: true });
          const absPath = resolveSafeChildPath(workspace.path, path);
          if (!(await exists(absPath))) {
            items.push({ ok: false, type, path, code: "file_not_found", message: "Path not found" });
            continue;
          }
          await rm(absPath, { recursive: op.recursive === true, force: false });
          recordWorkspaceFileEvent(workspace.id, { type: "delete", path });
          items.push({ ok: true, type, path });
          continue;
        }

        if (type === "rename") {
          const from = normalizeWorkspaceRelativePath(String(op.from ?? ""), { allowSubdirs: true });
          const to = normalizeWorkspaceRelativePath(String(op.to ?? ""), { allowSubdirs: true });
          const fromAbs = resolveSafeChildPath(workspace.path, from);
          const toAbs = resolveSafeChildPath(workspace.path, to);
          if (!(await exists(fromAbs))) {
            items.push({ ok: false, type, from, to, code: "file_not_found", message: "Source path not found" });
            continue;
          }
          await ensureDir(dirname(toAbs));
          await rename(fromAbs, toAbs);
          recordWorkspaceFileEvent(workspace.id, { type: "rename", path: from, toPath: to });
          items.push({ ok: true, type, from, to });
          continue;
        }

        items.push({ ok: false, type, code: "invalid_operation", message: `Unsupported operation type: ${type}` });
      } catch (error) {
        const message = error instanceof Error ? error.message : "Operation failed";
        items.push({ ok: false, type, code: "operation_failed", message });
      }
    }

    const events = fileSessions.listWorkspaceEvents(workspace.id, Number.MAX_SAFE_INTEGER);
    return jsonResponse({ items, cursor: events.cursor });
  });

  addRoute(routes, "GET", "/workspace/:id/files/content", "client", async (ctx) => {
    const workspace = await resolveWorkspace(config, ctx.params.id);
    const requested = (ctx.url.searchParams.get("path") ?? "").trim();
    const relativePath = normalizeWorkspaceRelativePath(requested, { allowSubdirs: true });
    const lowered = relativePath.toLowerCase();
    const isMarkdown = lowered.endsWith(".md") || lowered.endsWith(".mdx") || lowered.endsWith(".markdown");
    if (!isMarkdown) {
      throw new ApiError(400, "invalid_path", "Only markdown files are supported");
    }

    const absPath = resolveSafeChildPath(workspace.path, relativePath);
    if (!(await exists(absPath))) {
      throw new ApiError(404, "file_not_found", "File not found");
    }
    const info = await stat(absPath);
    if (!info.isFile()) {
      throw new ApiError(404, "file_not_found", "File not found");
    }

    const maxBytes = FILE_SESSION_MAX_FILE_BYTES;
    if (info.size > maxBytes) {
      throw new ApiError(413, "file_too_large", "File exceeds size limit", { maxBytes, size: info.size });
    }

    const content = await readFile(absPath, "utf8");
    return jsonResponse({ path: relativePath, content, bytes: info.size, updatedAt: info.mtimeMs });
  });

  addRoute(routes, "POST", "/workspace/:id/files/content", "client", async (ctx) => {
    ensureWritable(config);
    requireClientScope(ctx, "collaborator");
    const workspace = await resolveWorkspace(config, ctx.params.id);
    const body = await readJsonBody(ctx.request);

    const requestedPath = String(body.path ?? "");
    const relativePath = normalizeWorkspaceRelativePath(requestedPath, { allowSubdirs: true });
    const lowered = relativePath.toLowerCase();
    const isMarkdown = lowered.endsWith(".md") || lowered.endsWith(".mdx") || lowered.endsWith(".markdown");
    if (!isMarkdown) {
      throw new ApiError(400, "invalid_path", "Only markdown files are supported");
    }

    if (typeof body.content !== "string") {
      throw new ApiError(400, "invalid_payload", "content must be a string");
    }
    const content = body.content;
    const bytes = Buffer.byteLength(content, "utf8");
    const maxBytes = FILE_SESSION_MAX_FILE_BYTES;
    if (bytes > maxBytes) {
      throw new ApiError(413, "file_too_large", "File exceeds size limit", { maxBytes, size: bytes });
    }

    const baseUpdatedAtRaw = body.baseUpdatedAt;
    const baseUpdatedAt =
      typeof baseUpdatedAtRaw === "number" && Number.isFinite(baseUpdatedAtRaw) ? baseUpdatedAtRaw : null;
    const force = body.force === true;

    const absPath = resolveSafeChildPath(workspace.path, relativePath);

    const before = (await exists(absPath)) ? await stat(absPath) : null;
    if (before && !before.isFile()) {
      throw new ApiError(400, "invalid_path", "Path must point to a file");
    }
    const beforeUpdatedAt = before ? before.mtimeMs : null;
    if (!force && beforeUpdatedAt !== null && baseUpdatedAt !== null && beforeUpdatedAt !== baseUpdatedAt) {
      throw new ApiError(409, "conflict", "File changed since it was loaded", {
        baseUpdatedAt,
        currentUpdatedAt: beforeUpdatedAt,
      });
    }

    await requireApproval(ctx, {
      workspaceId: workspace.id,
      action: "workspace.file.write",
      summary: `Write ${relativePath}`,
      paths: [absPath],
    });

    await ensureDir(dirname(absPath));
    const tmp = `${absPath}.tmp-${shortId()}`;
    await writeFile(tmp, content, "utf8");
    await rename(tmp, absPath);
    const after = await stat(absPath);
    const revision = fileRevision(after);

    recordWorkspaceFileEvent(workspace.id, {
      type: "write",
      path: relativePath,
      revision,
    });

    await recordAudit(workspace.path, {
      id: shortId(),
      workspaceId: workspace.id,
      actor: ctx.actor ?? { type: "remote" },
      action: "workspace.file.write",
      target: absPath,
      summary: `Wrote ${relativePath}`,
      timestamp: Date.now(),
    });

    return jsonResponse({ ok: true, path: relativePath, bytes, updatedAt: after.mtimeMs, revision });
  });

  addRoute(routes, "GET", "/workspace/:id/plugins", "client", async (ctx) => {
    const workspace = await resolveWorkspace(config, ctx.params.id);
    const includeGlobal = ctx.url.searchParams.get("includeGlobal") === "true";
    const result = await listPlugins(workspace.path, includeGlobal);
    return jsonResponse(result);
  });

  addRoute(routes, "POST", "/workspace/:id/plugins", "client", async (ctx) => {
    ensureWritable(config);
    requireClientScope(ctx, "collaborator");
    const workspace = await resolveWorkspace(config, ctx.params.id);
    const body = await readJsonBody(ctx.request);
    const spec = String(body.spec ?? "");
    const normalized = normalizePluginSpec(spec);
    await requireApproval(ctx, {
      workspaceId: workspace.id,
      action: "plugins.add",
      summary: `Add plugin ${spec}`,
      paths: [opencodeConfigPath(workspace.path)],
    });
    const changed = await addPlugin(workspace.path, spec);
    await recordAudit(workspace.path, {
      id: shortId(),
      workspaceId: workspace.id,
      actor: ctx.actor ?? { type: "remote" },
      action: "plugins.add",
      target: "opencode.json",
      summary: `Added ${spec}`,
      timestamp: Date.now(),
    });
    if (changed) {
      emitReloadEvent(ctx.reloadEvents, workspace, "plugins", {
        type: "plugin",
        name: normalized,
        action: "added",
      });
    }
    const result = await listPlugins(workspace.path, false);
    return jsonResponse(result);
  });

  addRoute(routes, "DELETE", "/workspace/:id/plugins/:name", "client", async (ctx) => {
    ensureWritable(config);
    requireClientScope(ctx, "collaborator");
    const workspace = await resolveWorkspace(config, ctx.params.id);
    const name = ctx.params.name ?? "";
    const normalized = normalizePluginSpec(name);
    await requireApproval(ctx, {
      workspaceId: workspace.id,
      action: "plugins.remove",
      summary: `Remove plugin ${name}`,
      paths: [opencodeConfigPath(workspace.path)],
    });
    const removed = await removePlugin(workspace.path, name);
    await recordAudit(workspace.path, {
      id: shortId(),
      workspaceId: workspace.id,
      actor: ctx.actor ?? { type: "remote" },
      action: "plugins.remove",
      target: "opencode.json",
      summary: `Removed ${name}`,
      timestamp: Date.now(),
    });
    if (removed) {
      emitReloadEvent(ctx.reloadEvents, workspace, "plugins", {
        type: "plugin",
        name: normalized,
        action: "removed",
      });
    }
    const result = await listPlugins(workspace.path, false);
    return jsonResponse(result);
  });

  addRoute(routes, "GET", "/hub/skills", "client", async () => {
    const items = await listHubSkills();
    return jsonResponse({ items });
  });

  addRoute(routes, "GET", "/workspace/:id/skills", "client", async (ctx) => {
    const workspace = await resolveWorkspace(config, ctx.params.id);
    const includeGlobal = ctx.url.searchParams.get("includeGlobal") === "true";
    const items = await listSkills(workspace.path, includeGlobal);
    return jsonResponse({ items });
  });

  addRoute(routes, "POST", "/workspace/:id/skills/import-link/preview", "client", async (ctx) => {
    const workspace = await resolveWorkspace(config, ctx.params.id);
    const body = await readJsonBody(ctx.request);
    const url = String(body?.url ?? "").trim();
    if (!url) {
      throw new ApiError(400, "invalid_link_url", "Link URL is required");
    }
    const result = await previewSkillLink(url);
    const installed = new Set((await listSkills(workspace.path, false)).map((item) => item.name));
    return jsonResponse({
      ...result,
      items: result.items.map((item) => ({
        ...item,
        installed: installed.has(item.name),
      })),
    });
  });

  addRoute(routes, "POST", "/workspace/:id/skills/import-link", "client", async (ctx) => {
    ensureWritable(config);
    requireClientScope(ctx, "collaborator");
    const workspace = await resolveWorkspace(config, ctx.params.id);
    const body = await readJsonBody(ctx.request);
    const url = String(body?.url ?? "").trim();
    if (!url) {
      throw new ApiError(400, "invalid_link_url", "Link URL is required");
    }
    const mode = body?.mode === "keep-both" ? "keep-both" : "overwrite";
    const names =
      Array.isArray(body?.names) ? body.names.map((entry) => String(entry ?? "").trim()).filter(Boolean) : undefined;

    await requireApproval(ctx, {
      workspaceId: workspace.id,
      action: "skills.import_link",
      summary: "Import skills from link",
      paths: [join(workspace.path, ".opencode", "skills")],
    });

    const result = await importSkillsFromLink(workspace.path, {
      url,
      names,
      mode,
    });

    await recordAudit(workspace.path, {
      id: shortId(),
      workspaceId: workspace.id,
      actor: ctx.actor ?? { type: "remote" },
      action: "skills.import_link",
      target: result.normalizedUrl,
      summary: `Imported ${result.imported.length} skill${result.imported.length === 1 ? "" : "s"} from link`,
      timestamp: Date.now(),
    });

    for (const imported of result.imported) {
      emitReloadEvent(ctx.reloadEvents, workspace, "skills", {
        type: "skill",
        name: imported.name,
        action: imported.action,
        path: imported.path,
      });
    }

    return jsonResponse({ ok: true, ...result });
  });

  addRoute(routes, "POST", "/workspace/:id/skills/hub/:name", "client", async (ctx) => {
    ensureWritable(config);
    requireClientScope(ctx, "collaborator");
    const workspace = await resolveWorkspace(config, ctx.params.id);
    const name = String(ctx.params.name ?? "").trim();
    if (!name) {
      throw new ApiError(400, "invalid_skill_name", "Skill name is required");
    }
    const body = await readJsonBody(ctx.request);
    const overwrite = body?.overwrite === true;
    const repoPayload = body?.repo && typeof body.repo === "object" ? (body.repo as Record<string, unknown>) : undefined;
    const repo = repoPayload
      ? {
          owner: typeof repoPayload.owner === "string" ? repoPayload.owner : undefined,
          repo: typeof repoPayload.repo === "string" ? repoPayload.repo : undefined,
          ref: typeof repoPayload.ref === "string" ? repoPayload.ref : undefined,
        }
      : undefined;

    await requireApproval(ctx, {
      workspaceId: workspace.id,
      action: "skills.install_hub",
      summary: `Install hub skill ${name}`,
      paths: [join(workspace.path, ".opencode", "skills", name)],
    });

    const result = await installHubSkill(workspace.path, { name, overwrite, repo });
    await recordAudit(workspace.path, {
      id: shortId(),
      workspaceId: workspace.id,
      actor: ctx.actor ?? { type: "remote" },
      action: "skills.install_hub",
      target: result.path,
      summary: `Installed hub skill ${name}`,
      timestamp: Date.now(),
    });
    emitReloadEvent(ctx.reloadEvents, workspace, "skills", {
      type: "skill",
      name,
      action: result.action,
      path: result.path,
    });

    return jsonResponse({ ok: true, ...result });
  });

  addRoute(routes, "GET", "/workspace/:id/skills/:name", "client", async (ctx) => {
    const workspace = await resolveWorkspace(config, ctx.params.id);
    const includeGlobal = ctx.url.searchParams.get("includeGlobal") === "true";
    const name = String(ctx.params.name ?? "").trim();
    if (!name) {
      throw new ApiError(400, "invalid_skill_name", "Skill name is required");
    }
    const items = await listSkills(workspace.path, includeGlobal);
    const item = items.find((skill) => skill.name === name);
    if (!item) {
      throw new ApiError(404, "skill_not_found", `Skill not found: ${name}`);
    }
    const content = await readFile(item.path, "utf8");
    return jsonResponse({ item, content });
  });

  addRoute(routes, "POST", "/workspace/:id/skills", "client", async (ctx) => {
    ensureWritable(config);
    requireClientScope(ctx, "collaborator");
    const workspace = await resolveWorkspace(config, ctx.params.id);
    const body = await readJsonBody(ctx.request);
    const name = String(body.name ?? "");
    const content = String(body.content ?? "");
    const description = body.description ? String(body.description) : undefined;
    await requireApproval(ctx, {
      workspaceId: workspace.id,
      action: "skills.upsert",
      summary: `Upsert skill ${name}`,
      paths: [join(workspace.path, ".opencode", "skills", name, "SKILL.md")],
    });
    const result = await upsertSkill(workspace.path, { name, content, description });
    await recordAudit(workspace.path, {
      id: shortId(),
      workspaceId: workspace.id,
      actor: ctx.actor ?? { type: "remote" },
      action: "skills.upsert",
      target: result.path,
      summary: `Upserted skill ${name}`,
      timestamp: Date.now(),
    });
    emitReloadEvent(ctx.reloadEvents, workspace, "skills", {
      type: "skill",
      name,
      action: result.action,
      path: result.path,
    });
    return jsonResponse({ name, path: result.path, description: description ?? "", scope: "project" });
  });

  addRoute(routes, "DELETE", "/workspace/:id/skills/:name", "client", async (ctx) => {
    ensureWritable(config);
    requireClientScope(ctx, "collaborator");
    const workspace = await resolveWorkspace(config, ctx.params.id);
    const name = String(ctx.params.name ?? "").trim();
    if (!name) {
      throw new ApiError(400, "invalid_skill_name", "Skill name is required");
    }
    await requireApproval(ctx, {
      workspaceId: workspace.id,
      action: "skills.delete",
      summary: `Delete skill ${name}`,
      paths: [join(workspace.path, ".opencode", "skills", name)],
    });
    const result = await deleteSkill(workspace.path, name);
    await recordAudit(workspace.path, {
      id: shortId(),
      workspaceId: workspace.id,
      actor: ctx.actor ?? { type: "remote" },
      action: "skills.delete",
      target: result.path,
      summary: `Deleted skill ${name}`,
      timestamp: Date.now(),
    });
    emitReloadEvent(ctx.reloadEvents, workspace, "skills", {
      type: "skill",
      name,
      action: "removed",
      path: result.path,
    });
    return jsonResponse({ ok: true, name, path: result.path });
  });

  addRoute(routes, "GET", "/workspace/:id/mcp", "client", async (ctx) => {
    const workspace = await resolveWorkspace(config, ctx.params.id);
    const items = await listMcp(workspace.path);
    return jsonResponse({ items });
  });

  addRoute(routes, "POST", "/workspace/:id/mcp", "client", async (ctx) => {
    ensureWritable(config);
    requireClientScope(ctx, "collaborator");
    const workspace = await resolveWorkspace(config, ctx.params.id);
    const body = await readJsonBody(ctx.request);
    const name = String(body.name ?? "");
    const configPayload = body.config as Record<string, unknown> | undefined;
    if (!configPayload) {
      throw new ApiError(400, "invalid_payload", "MCP config is required");
    }
    await requireApproval(ctx, {
      workspaceId: workspace.id,
      action: "mcp.add",
      summary: `Add MCP ${name}`,
      paths: [opencodeConfigPath(workspace.path)],
    });
    const result = await addMcp(workspace.path, name, configPayload);
    await recordAudit(workspace.path, {
      id: shortId(),
      workspaceId: workspace.id,
      actor: ctx.actor ?? { type: "remote" },
      action: "mcp.add",
      target: "opencode.json",
      summary: `Added MCP ${name}`,
      timestamp: Date.now(),
    });
    emitReloadEvent(ctx.reloadEvents, workspace, "mcp", {
      type: "mcp",
      name,
      action: result.action,
    });
    const items = await listMcp(workspace.path);
    return jsonResponse({ items });
  });

  addRoute(routes, "DELETE", "/workspace/:id/mcp/:name", "client", async (ctx) => {
    ensureWritable(config);
    requireClientScope(ctx, "collaborator");
    const workspace = await resolveWorkspace(config, ctx.params.id);
    const name = ctx.params.name ?? "";
    await requireApproval(ctx, {
      workspaceId: workspace.id,
      action: "mcp.remove",
      summary: `Remove MCP ${name}`,
      paths: [opencodeConfigPath(workspace.path)],
    });
    const removed = await removeMcp(workspace.path, name);
    await recordAudit(workspace.path, {
      id: shortId(),
      workspaceId: workspace.id,
      actor: ctx.actor ?? { type: "remote" },
      action: "mcp.remove",
      target: "opencode.json",
      summary: `Removed MCP ${name}`,
      timestamp: Date.now(),
    });
    if (removed) {
      emitReloadEvent(ctx.reloadEvents, workspace, "mcp", {
        type: "mcp",
        name,
        action: "removed",
      });
    }
    const items = await listMcp(workspace.path);
    return jsonResponse({ items });
  });

  addRoute(routes, "DELETE", "/workspace/:id/mcp/:name/auth", "client", async (ctx) => {
    ensureWritable(config);
    requireClientScope(ctx, "collaborator");
    const workspace = await resolveWorkspace(config, ctx.params.id);
    const name = String(ctx.params.name ?? "").trim();
    validateMcpName(name);

    const authStorePath = join(homedir(), ".config", "opencode", "mcp-auth.json");
    await requireApproval(ctx, {
      workspaceId: workspace.id,
      action: "mcp.auth.remove",
      summary: `Logout MCP ${name}`,
      paths: [authStorePath],
    });

    // Best-effort disconnect so any active connection is torn down.
    try {
      await fetchOpencodeJson(workspace, `/mcp/${encodeURIComponent(name)}/disconnect`, { method: "POST" });
    } catch {
      // ignore
    }

    try {
      await fetchOpencodeJson(workspace, `/mcp/${encodeURIComponent(name)}/auth`, { method: "DELETE" });
    } catch (error) {
      // Treat missing credentials as a successful logout (idempotent).
      if (
        error instanceof ApiError &&
        error.code === "opencode_request_failed" &&
        error.details &&
        typeof error.details === "object" &&
        "status" in (error.details as Record<string, unknown>) &&
        (error.details as { status?: unknown }).status === 404
      ) {
        // ok
      } else {
        throw error;
      }
    }

    await recordAudit(workspace.path, {
      id: shortId(),
      workspaceId: workspace.id,
      actor: ctx.actor ?? { type: "remote" },
      action: "mcp.auth.remove",
      target: authStorePath,
      summary: `Logged out MCP ${name}`,
      timestamp: Date.now(),
    });

    return jsonResponse({ ok: true });
  });

  addRoute(routes, "GET", "/workspace/:id/commands", "client", async (ctx) => {
    const scope = ctx.url.searchParams.get("scope") === "global" ? "global" : "workspace";
    if (scope === "global") {
      await requireHost(ctx.request, config, tokens);
    }
    const workspace = await resolveWorkspace(config, ctx.params.id);
    const items = await listCommands(workspace.path, scope);
    return jsonResponse({ items });
  });

  addRoute(routes, "POST", "/workspace/:id/commands", "client", async (ctx) => {
    ensureWritable(config);
    requireClientScope(ctx, "collaborator");
    const workspace = await resolveWorkspace(config, ctx.params.id);
    const body = await readJsonBody(ctx.request);
    const name = String(body.name ?? "");
    const template = String(body.template ?? "");
    await requireApproval(ctx, {
      workspaceId: workspace.id,
      action: "commands.upsert",
      summary: `Upsert command ${name}`,
      paths: [join(workspace.path, ".opencode", "commands", `${sanitizeCommandName(name)}.md`)],
    });
    const path = await upsertCommand(workspace.path, {
      name,
      description: body.description ? String(body.description) : undefined,
      template,
      agent: body.agent ? String(body.agent) : undefined,
      model: body.model ? String(body.model) : undefined,
      subtask: typeof body.subtask === "boolean" ? body.subtask : undefined,
    });
    await recordAudit(workspace.path, {
      id: shortId(),
      workspaceId: workspace.id,
      actor: ctx.actor ?? { type: "remote" },
      action: "commands.upsert",
      target: path,
      summary: `Upserted command ${name}`,
      timestamp: Date.now(),
    });

    emitReloadEvent(ctx.reloadEvents, workspace, "commands", {
      type: "command",
      name: sanitizeCommandName(name),
      action: "updated",
      path,
    });
    const items = await listCommands(workspace.path, "workspace");
    return jsonResponse({ items });
  });

  addRoute(routes, "DELETE", "/workspace/:id/commands/:name", "client", async (ctx) => {
    ensureWritable(config);
    requireClientScope(ctx, "collaborator");
    const workspace = await resolveWorkspace(config, ctx.params.id);
    const name = ctx.params.name ?? "";
    await requireApproval(ctx, {
      workspaceId: workspace.id,
      action: "commands.delete",
      summary: `Delete command ${name}`,
      paths: [join(workspace.path, ".opencode", "commands", `${sanitizeCommandName(name)}.md`)],
    });
    await deleteCommand(workspace.path, name);
    await recordAudit(workspace.path, {
      id: shortId(),
      workspaceId: workspace.id,
      actor: ctx.actor ?? { type: "remote" },
      action: "commands.delete",
      target: join(workspace.path, ".opencode", "commands"),
      summary: `Deleted command ${name}`,
      timestamp: Date.now(),
    });

    emitReloadEvent(ctx.reloadEvents, workspace, "commands", {
      type: "command",
      name: sanitizeCommandName(name),
      action: "removed",
      path: join(workspace.path, ".opencode", "commands", `${sanitizeCommandName(name)}.md`),
    });
    return jsonResponse({ ok: true });
  });

  addRoute(routes, "GET", "/workspace/:id/agentlab/automations", "client", async (ctx) => {
    const workspace = await resolveWorkspace(config, ctx.params.id);
    const store = await readAgentLabAutomations(workspace.path);
    return jsonResponse({ items: store.items, updatedAt: store.updatedAt });
  });

  addRoute(routes, "POST", "/workspace/:id/agentlab/automations", "client", async (ctx) => {
    ensureWritable(config);
    requireClientScope(ctx, "collaborator");
    const workspace = await resolveWorkspace(config, ctx.params.id);
    const body = await readJsonBody(ctx.request);

    const name = typeof body.name === "string" ? body.name.trim() : "";
    const prompt = typeof body.prompt === "string" ? body.prompt.trim() : "";
    const enabled = typeof body.enabled === "boolean" ? body.enabled : true;
    if (!name) {
      throw new ApiError(400, "invalid_payload", "name is required");
    }
    if (!prompt) {
      throw new ApiError(400, "invalid_payload", "prompt is required");
    }

    const schedule = parseAgentLabSchedule(body.schedule);
    const id = body.id ? validateAgentLabAutomationId(body.id) : `agentlab_${shortId().replace(/-/g, "")}`;

    const path = resolveAgentLabAutomationsPath(workspace.path);
    await requireApproval(ctx, {
      workspaceId: workspace.id,
      action: "agentlab.automations.upsert",
      summary: `Upsert automation ${name}`,
      paths: [path],
    });

    const store = await readAgentLabAutomations(workspace.path);
    const now = Date.now();
    const existingIndex = store.items.findIndex((item) => item.id === id);
    if (existingIndex !== -1) {
      const prev = store.items[existingIndex];
      store.items[existingIndex] = {
        ...prev,
        id,
        name,
        enabled,
        schedule,
        prompt,
        updatedAt: now,
      };
    } else {
      store.items.unshift({
        id,
        name,
        enabled,
        schedule,
        prompt,
        createdAt: now,
        updatedAt: now,
      });
    }
    await writeAgentLabAutomations(workspace.path, store);
    await recordAudit(workspace.path, {
      id: shortId(),
      workspaceId: workspace.id,
      actor: ctx.actor ?? { type: "remote" },
      action: "agentlab.automations.upsert",
      target: path,
      summary: `Upserted automation ${name}`,
      timestamp: now,
    });

    const next = await readAgentLabAutomations(workspace.path);
    return jsonResponse({ items: next.items, updatedAt: next.updatedAt }, 201);
  });

  addRoute(routes, "DELETE", "/workspace/:id/agentlab/automations/:automationId", "client", async (ctx) => {
    ensureWritable(config);
    requireClientScope(ctx, "collaborator");
    const workspace = await resolveWorkspace(config, ctx.params.id);
    const automationId = validateAgentLabAutomationId(ctx.params.automationId);

    const path = resolveAgentLabAutomationsPath(workspace.path);
    await requireApproval(ctx, {
      workspaceId: workspace.id,
      action: "agentlab.automations.delete",
      summary: `Delete automation ${automationId}`,
      paths: [path],
    });

    const store = await readAgentLabAutomations(workspace.path);
    const before = store.items.length;
    store.items = store.items.filter((item) => item.id !== automationId);
    if (store.items.length === before) {
      throw new ApiError(404, "automation_not_found", "Automation not found");
    }
    await writeAgentLabAutomations(workspace.path, store);
    await recordAudit(workspace.path, {
      id: shortId(),
      workspaceId: workspace.id,
      actor: ctx.actor ?? { type: "remote" },
      action: "agentlab.automations.delete",
      target: path,
      summary: `Deleted automation ${automationId}`,
      timestamp: Date.now(),
    });
    return jsonResponse({ ok: true });
  });

  addRoute(routes, "POST", "/workspace/:id/agentlab/automations/:automationId/run", "client", async (ctx) => {
    requireClientScope(ctx, "collaborator");
    const workspace = await resolveWorkspace(config, ctx.params.id);
    const automationId = validateAgentLabAutomationId(ctx.params.automationId);

    const store = await readAgentLabAutomations(workspace.path);
    const automation = store.items.find((item) => item.id === automationId);
    if (!automation) {
      throw new ApiError(404, "automation_not_found", "Automation not found");
    }

    const now = Date.now();
    const created = await fetchOpencodeJson(workspace, "/session", {
      method: "POST",
      body: { title: `Automation: ${automation.name}` },
    });
    const sessionId = typeof created?.id === "string" ? created.id : String(created?.id ?? "");
    if (!sessionId.trim()) {
      throw new ApiError(502, "opencode_failed", "OpenCode session did not return an id");
    }

    await fetchOpencodeJson(workspace, `/session/${encodeURIComponent(sessionId)}/prompt_async`, {
      method: "POST",
      body: {
        parts: [{ type: "text", text: automation.prompt }],
      },
    });

    automation.lastRunAt = now;
    automation.lastRunSessionId = sessionId;
    automation.updatedAt = now;
    if (!config.readOnly) {
      await writeAgentLabAutomations(workspace.path, store);
    }

    await recordAudit(workspace.path, {
      id: shortId(),
      workspaceId: workspace.id,
      actor: ctx.actor ?? { type: "remote" },
      action: "agentlab.automations.run",
      target: resolveAgentLabAutomationsPath(workspace.path),
      summary: `Ran automation ${automation.name}`,
      timestamp: now,
    });

    return jsonResponse({ ok: true, automationId, sessionId, ranAt: now });
  });

  addRoute(routes, "GET", "/workspace/:id/agentlab/automations/logs", "client", async (ctx) => {
    const workspace = await resolveWorkspace(config, ctx.params.id);
    const logsDir = resolveAgentLabLogsDir(workspace.path);
    if (!(await exists(logsDir))) {
      return jsonResponse({ items: [] });
    }
    const entries = await readdir(logsDir, { withFileTypes: true });
    const items: Array<{ id: string; path: string; size: number; updatedAt: number }> = [];
    for (const entry of entries) {
      if (!entry.isFile()) continue;
      if (!entry.name.endsWith(".log")) continue;
      const id = entry.name.slice(0, -4);
      const abs = join(logsDir, entry.name);
      try {
        const info = await stat(abs);
        items.push({ id, path: entry.name, size: info.size, updatedAt: info.mtimeMs });
      } catch {
        // ignore
      }
    }
    items.sort((a, b) => b.updatedAt - a.updatedAt);
    return jsonResponse({ items });
  });

  addRoute(routes, "GET", "/workspace/:id/agentlab/automations/logs/:automationId", "client", async (ctx) => {
    const workspace = await resolveWorkspace(config, ctx.params.id);
    const automationId = validateAgentLabAutomationId(ctx.params.automationId);
    const logsDir = resolveAgentLabLogsDir(workspace.path);
    const abs = join(logsDir, `${automationId}.log`);
    if (!(await exists(abs))) {
      throw new ApiError(404, "log_not_found", "Log not found");
    }
    const content = await readFile(abs, "utf8");
    return jsonResponse({ id: automationId, content });
  });

  addRoute(routes, "GET", "/workspace/:id/agentlab/mirofish/health", "client", async (ctx) => {
    const workspace = await resolveWorkspace(config, ctx.params.id);
    const openworkConfig = await readOpenworkConfig(workspace.path);
    const mirofish = parseMiroFishConfig(openworkConfig);
    if (!mirofish) {
      return jsonResponse({ ok: false, configured: false, enabled: false, message: "MiroFish is not configured." });
    }
    if (!mirofish.enabled) {
      return jsonResponse({
        ok: false,
        configured: true,
        enabled: false,
        baseUrl: mirofish.baseUrl,
        message: "MiroFish is configured but disabled.",
      });
    }
    try {
      const response = await fetchMiroFishJson(mirofish, mirofish.healthPath, { method: "GET" });
      return jsonResponse({
        ok: response.ok,
        configured: true,
        enabled: true,
        baseUrl: mirofish.baseUrl,
        status: response.status,
        body: response.body,
      });
    } catch (error) {
      return jsonResponse({
        ok: false,
        configured: true,
        enabled: true,
        baseUrl: mirofish.baseUrl,
        message: error instanceof Error ? error.message : String(error),
      });
    }
  });

  addRoute(routes, "GET", "/workspace/:id/agentlab/campaigns", "client", async (ctx) => {
    const workspace = await resolveWorkspace(config, ctx.params.id);
    const store = await readAgentLabCampaigns(workspace.path);
    return jsonResponse({ items: store.items, updatedAt: store.updatedAt });
  });

  addRoute(routes, "GET", "/workspace/:id/agentlab/report/24h", "client", async (ctx) => {
    const workspace = await resolveWorkspace(config, ctx.params.id);
    const store = await readAgentLabCampaigns(workspace.path);
    const report = buildAgentLab24hReport(store);
    return jsonResponse(report);
  });

  addRoute(routes, "GET", "/workspace/:id/agentlab/stats", "client", async (ctx) => {
    const workspace = await resolveWorkspace(config, ctx.params.id);
    const store = await readAgentLabCampaigns(workspace.path);
    const now = Date.now();
    const window24h = now - 24 * 60 * 60 * 1000;
    let runsLast24h = 0;
    let latestLastRunAt: number | null = null;
    for (const c of store.items) {
      const lastRun = c.lastRunAt ?? 0;
      if (lastRun >= window24h) runsLast24h += 1;
      if (lastRun && (latestLastRunAt == null || lastRun > latestLastRunAt)) latestLastRunAt = lastRun;
    }
    return jsonResponse({
      campaignCount: store.items.length,
      runsLast24h,
      latestLastRunAt,
      updatedAt: store.updatedAt,
    });
  });

  addRoute(routes, "POST", "/workspace/:id/agentlab/campaigns", "client", async (ctx) => {
    ensureWritable(config);
    requireClientScope(ctx, "collaborator");
    const workspace = await resolveWorkspace(config, ctx.params.id);
    const body = await readJsonBody(ctx.request);

    const name = typeof body.name === "string" ? body.name.trim() : "";
    const product = typeof body.product === "string" ? body.product.trim() : "";
    const offer = typeof body.offer === "string" ? body.offer.trim() : "";
    const goal = typeof body.goal === "string" ? body.goal.trim() : "";
    const budgetRaw = parseOptionalNumber(body.budget);
    const budget = budgetRaw != null ? budgetRaw : 0;
    if (!name) throw new ApiError(400, "invalid_payload", "name is required");
    if (!product) throw new ApiError(400, "invalid_payload", "product is required");
    if (!offer) throw new ApiError(400, "invalid_payload", "offer is required");
    if (!goal) throw new ApiError(400, "invalid_payload", "goal is required");
    if (!Number.isFinite(budget) || budget <= 0) {
      throw new ApiError(400, "invalid_payload", "budget must be > 0");
    }

    const id = body.id ? validateCampaignId(body.id) : `campaign_${shortId().replace(/-/g, "")}`;
    const status = parseCampaignStatus(body.status);
    const locations = parseStringList(body.locations);
    const channels = parseStringList(body.channels);
    const audience = typeof body.audience === "string" ? body.audience.trim() : "";
    const simulationSummary = typeof body.simulationSummary === "string" ? body.simulationSummary.trim() : "";
    const guardrails = parseCampaignGuardrails(body.guardrails, budget);

    const path = resolveAgentLabCampaignsPath(workspace.path);
    await requireApproval(ctx, {
      workspaceId: workspace.id,
      action: "agentlab.campaigns.upsert",
      summary: `Upsert campaign ${name}`,
      paths: [path],
    });

    const store = await readAgentLabCampaigns(workspace.path);
    const now = Date.now();
    const existingIndex = store.items.findIndex((item) => item.id === id);
    const draftCampaign = applyCampaignAutoTargeting({
      id,
      name,
      product,
      offer,
      goal,
      budget,
      audience: audience || undefined,
      locations,
      channels,
      status,
      simulationSummary: simulationSummary || undefined,
      guardrails,
      feedback: [],
      createdAt: now,
    } as AgentLabCampaign);
    const executionPrompt = buildCampaignExecutionPrompt(draftCampaign);
    if (existingIndex !== -1) {
      const prev = store.items[existingIndex];
      store.items[existingIndex] = {
        ...prev,
        id,
        name,
        product,
        offer,
        goal,
        budget,
        audience: draftCampaign.audience,
        locations: draftCampaign.locations,
        channels: draftCampaign.channels,
        status,
        simulationSummary: draftCampaign.simulationSummary,
        executionPrompt,
        guardrails,
        updatedAt: now,
      };
    } else {
      store.items.unshift({
        id,
        name,
        product,
        offer,
        goal,
        budget,
        audience: draftCampaign.audience,
        locations: draftCampaign.locations,
        channels: draftCampaign.channels,
        status,
        simulationSummary: draftCampaign.simulationSummary,
        executionPrompt,
        guardrails,
        feedback: [],
        createdAt: now,
        updatedAt: now,
      });
    }

    await writeAgentLabCampaigns(workspace.path, store);
    await recordAudit(workspace.path, {
      id: shortId(),
      workspaceId: workspace.id,
      actor: ctx.actor ?? { type: "remote" },
      action: "agentlab.campaigns.upsert",
      target: path,
      summary: `Upserted campaign ${name}`,
      timestamp: now,
    });
    const next = await readAgentLabCampaigns(workspace.path);
    return jsonResponse({ items: next.items, updatedAt: next.updatedAt }, 201);
  });

  addRoute(routes, "DELETE", "/workspace/:id/agentlab/campaigns/:campaignId", "client", async (ctx) => {
    ensureWritable(config);
    requireClientScope(ctx, "collaborator");
    const workspace = await resolveWorkspace(config, ctx.params.id);
    const campaignId = validateCampaignId(ctx.params.campaignId);
    const path = resolveAgentLabCampaignsPath(workspace.path);
    await requireApproval(ctx, {
      workspaceId: workspace.id,
      action: "agentlab.campaigns.delete",
      summary: `Delete campaign ${campaignId}`,
      paths: [path],
    });
    const store = await readAgentLabCampaigns(workspace.path);
    const before = store.items.length;
    store.items = store.items.filter((item) => item.id !== campaignId);
    if (store.items.length === before) {
      throw new ApiError(404, "campaign_not_found", "Campaign not found");
    }
    await writeAgentLabCampaigns(workspace.path, store);
    await recordAudit(workspace.path, {
      id: shortId(),
      workspaceId: workspace.id,
      actor: ctx.actor ?? { type: "remote" },
      action: "agentlab.campaigns.delete",
      target: path,
      summary: `Deleted campaign ${campaignId}`,
      timestamp: Date.now(),
    });
    return jsonResponse({ ok: true });
  });

  addRoute(routes, "POST", "/workspace/:id/agentlab/campaigns/:campaignId/simulate", "client", async (ctx) => {
    ensureWritable(config);
    requireClientScope(ctx, "collaborator");
    const workspace = await resolveWorkspace(config, ctx.params.id);
    const campaignId = validateCampaignId(ctx.params.campaignId);
    const store = await readAgentLabCampaigns(workspace.path);
    const campaign = store.items.find((item) => item.id === campaignId);
    if (!campaign) {
      throw new ApiError(404, "campaign_not_found", "Campaign not found");
    }

    const path = resolveAgentLabCampaignsPath(workspace.path);
    await requireApproval(ctx, {
      workspaceId: workspace.id,
      action: "agentlab.campaigns.simulate",
      summary: `Run MiroFish simulation for campaign ${campaign.name}`,
      paths: [path, openworkConfigPath(workspace.path)],
    });

    const simulation = await simulateCampaignWithMiroFish(workspace.path, campaign);
    const now = Date.now();
    campaign.simulationSummary = simulation.summary;
    if (simulation.audience?.trim()) {
      campaign.audience = simulation.audience.trim();
    }
    campaign.locations = simulation.locations;
    campaign.channels = simulation.channels;
    if (simulation.metrics) {
      campaign.metrics = { ...(campaign.metrics ?? {}), ...simulation.metrics };
    }
    applyCampaignAutoTargeting(campaign);
    campaign.executionPrompt = buildCampaignExecutionPrompt(campaign);
    campaign.updatedAt = now;
    await writeAgentLabCampaigns(workspace.path, store);
    await recordAudit(workspace.path, {
      id: shortId(),
      workspaceId: workspace.id,
      actor: ctx.actor ?? { type: "remote" },
      action: "agentlab.campaigns.simulate",
      target: path,
      summary: `Simulated campaign ${campaign.name} via MiroFish`,
      timestamp: now,
    });

    return jsonResponse({
      ok: true,
      campaignId: campaign.id,
      simulatedAt: now,
      simulation,
      campaign,
    });
  });

  addRoute(routes, "POST", "/workspace/:id/agentlab/campaigns/:campaignId/run", "client", async (ctx) => {
    requireClientScope(ctx, "collaborator");
    const workspace = await resolveWorkspace(config, ctx.params.id);
    const campaignId = validateCampaignId(ctx.params.campaignId);
    const idemKey = getAgentLabIdempotencyKey(ctx, campaignId, "run");
    if (idemKey) {
      const cached = agentLabIdempotencyStore.get(idemKey);
      if (cached && Date.now() - cached.at < AGENTLAB_IDEMPOTENCY_TTL_MS) {
        return jsonResponse(cached.body as Record<string, unknown>);
      }
    }

    const store = await readAgentLabCampaigns(workspace.path);
    const campaign = store.items.find((item) => item.id === campaignId);
    if (!campaign) {
      throw new ApiError(404, "campaign_not_found", "Campaign not found");
    }

    const highSpend =
      campaign.budget >= AGENTLAB_HIGH_SPEND_APPROVAL_THRESHOLD ||
      (campaign.guardrails.maxDailySpend != null &&
        campaign.guardrails.maxDailySpend >= AGENTLAB_HIGH_SPEND_APPROVAL_THRESHOLD);
    if (highSpend) {
      await requireApproval(ctx, {
        workspaceId: workspace.id,
        action: "agentlab.campaigns.run",
        summary: `Run campaign ${campaign.name} (high spend: budget ${campaign.budget})`,
        paths: [resolveAgentLabCampaignsPath(workspace.path)],
      });
    }

    const responseBody = await withCampaignRunLock(workspace.id, campaignId, async () => {
      const storeLocked = await readAgentLabCampaigns(workspace.path);
      const campaignLocked = storeLocked.items.find((item) => item.id === campaignId);
      if (!campaignLocked) {
        throw new ApiError(404, "campaign_not_found", "Campaign not found");
      }

      let simulation: MiroFishSimulationResult | null = null;
      if (!campaignLocked.simulationSummary?.trim()) {
        try {
          simulation = await simulateCampaignWithMiroFish(workspace.path, campaignLocked);
          campaignLocked.simulationSummary = simulation.summary;
          if (simulation.audience?.trim()) {
            campaignLocked.audience = simulation.audience.trim();
          }
          campaignLocked.locations = simulation.locations;
          campaignLocked.channels = simulation.channels;
          if (simulation.metrics) {
            campaignLocked.metrics = { ...(campaignLocked.metrics ?? {}), ...simulation.metrics };
          }
        } catch (error) {
          if (error instanceof ApiError && error.code === "mirofish_unconfigured") {
            // MiroFish is optional; run campaign even when not configured.
          } else {
            const now = Date.now();
            campaignLocked.feedback.push({
              id: shortId(),
              outcome: "mixed",
              notes: `MiroFish simulation skipped: ${error instanceof Error ? error.message : String(error)}`,
              createdAt: now,
            });
            campaignLocked.feedback = campaignLocked.feedback.slice(-100);
          }
        }
      }

      applyCampaignAutoTargeting(campaignLocked);
      const prompt = buildCampaignExecutionPrompt(campaignLocked);
      const now = Date.now();
      const created = await fetchOpencodeJson(workspace, "/session", {
        method: "POST",
        body: { title: `Campaign: ${campaignLocked.name}` },
      });
      const sessionId = typeof created?.id === "string" ? created.id : String(created?.id ?? "");
      if (!sessionId.trim()) {
        throw new ApiError(502, "opencode_failed", "OpenCode session did not return an id");
      }
      await fetchOpencodeJson(workspace, `/session/${encodeURIComponent(sessionId)}/prompt_async`, {
        method: "POST",
        body: {
          parts: [{ type: "text", text: prompt }],
        },
      });

      const channelRuns = await executeCampaignChannelRuns({
        workspace,
        campaign: campaignLocked,
        maxRetries: 1,
      });

      campaignLocked.status = "active";
      campaignLocked.lastRunAt = now;
      campaignLocked.lastRunSessionId = sessionId;
      campaignLocked.channelRuns = channelRuns;
      campaignLocked.executionPrompt = prompt;
      campaignLocked.updatedAt = now;
      if (!config.readOnly) {
        await writeAgentLabCampaigns(workspace.path, storeLocked);
      }

      await recordAudit(workspace.path, {
        id: shortId(),
        workspaceId: workspace.id,
        actor: ctx.actor ?? { type: "remote" },
        action: "agentlab.campaigns.run",
        target: resolveAgentLabCampaignsPath(workspace.path),
        summary: `Ran campaign ${campaignLocked.name}`,
        timestamp: now,
      });
      const channelFailures = channelRuns.filter((entry) => entry.status === "failed").length;
      if (channelFailures > 0) {
        campaignLocked.feedback.push({
          id: shortId(),
          outcome: "mixed",
          notes: `Channel executor partial failure: ${channelFailures}/${channelRuns.length} channel(s) failed.`,
          createdAt: now,
        });
        campaignLocked.feedback = campaignLocked.feedback.slice(-100);
        campaignLocked.status = "paused";
        if (!config.readOnly) {
          await writeAgentLabCampaigns(workspace.path, storeLocked);
        }
      }
      return {
        ok: true,
        campaignId,
        sessionId,
        ranAt: now,
        status: campaignLocked.status,
        channelRuns,
        simulation:
          simulation == null
            ? null
            : {
                summary: simulation.summary,
                confidence: simulation.confidence ?? null,
                audience: simulation.audience ?? null,
                locations: simulation.locations,
                channels: simulation.channels,
              },
      };
    });

    if (idemKey) {
      agentLabIdempotencyStore.set(idemKey, { body: responseBody, at: Date.now() });
      pruneAgentLabIdempotencyStore();
    }
    return jsonResponse(responseBody);
  });

  addRoute(routes, "GET", "/workspace/:id/agentlab/campaigns/:campaignId/channels/status", "client", async (ctx) => {
    const workspace = await resolveWorkspace(config, ctx.params.id);
    const campaignId = validateCampaignId(ctx.params.campaignId);
    const store = await readAgentLabCampaigns(workspace.path);
    const campaign = store.items.find((item) => item.id === campaignId);
    if (!campaign) {
      throw new ApiError(404, "campaign_not_found", "Campaign not found");
    }
    return jsonResponse({
      ok: true,
      campaignId,
      channelRuns: campaign.channelRuns ?? [],
      channels: campaign.channels,
      updatedAt: campaign.updatedAt ?? campaign.createdAt,
    });
  });

  addRoute(routes, "POST", "/workspace/:id/agentlab/campaigns/:campaignId/channels/run", "client", async (ctx) => {
    ensureWritable(config);
    requireClientScope(ctx, "collaborator");
    const workspace = await resolveWorkspace(config, ctx.params.id);
    const campaignId = validateCampaignId(ctx.params.campaignId);
    const body = await readJsonBody(ctx.request);
    const requestedChannels = parseStringList(body.channels);
    const maxRetries = clampRetryCount(body.maxRetries, 1);
    const store = await readAgentLabCampaigns(workspace.path);
    const campaign = store.items.find((item) => item.id === campaignId);
    if (!campaign) {
      throw new ApiError(404, "campaign_not_found", "Campaign not found");
    }

    if (requestedChannels.length) {
      campaign.channels = mergeDistinctStrings(campaign.channels, requestedChannels);
    }
    applyCampaignAutoTargeting(campaign);
    const channelRuns = await executeCampaignChannelRuns({
      workspace,
      campaign,
      maxRetries,
    });
    campaign.channelRuns = channelRuns;
    campaign.updatedAt = Date.now();

    const failures = channelRuns.filter((entry) => entry.status === "failed");
    if (failures.length) {
      campaign.status = "paused";
      campaign.feedback.push({
        id: shortId(),
        outcome: "mixed",
        notes: `Channel run retry failed for: ${failures.map((entry) => entry.channel).join(", ")}`,
        createdAt: campaign.updatedAt,
      });
      campaign.feedback = campaign.feedback.slice(-100);
    }

    await writeAgentLabCampaigns(workspace.path, store);
    await recordAudit(workspace.path, {
      id: shortId(),
      workspaceId: workspace.id,
      actor: ctx.actor ?? { type: "remote" },
      action: "agentlab.campaigns.channels.run",
      target: resolveAgentLabCampaignsPath(workspace.path),
      summary: `Executed channel runs for campaign ${campaign.name}`,
      timestamp: campaign.updatedAt,
    });

    return jsonResponse({
      ok: true,
      campaignId,
      status: campaign.status,
      channelRuns,
      failureCount: failures.length,
    });
  });

  addRoute(routes, "POST", "/workspace/:id/agentlab/campaigns/:campaignId/learn-relaunch", "client", async (ctx) => {
    ensureWritable(config);
    requireClientScope(ctx, "collaborator");
    const workspace = await resolveWorkspace(config, ctx.params.id);
    const campaignId = validateCampaignId(ctx.params.campaignId);
    const idemKey = getAgentLabIdempotencyKey(ctx, campaignId, "learn_relaunch");
    if (idemKey) {
      const cached = agentLabIdempotencyStore.get(idemKey);
      if (cached && Date.now() - cached.at < AGENTLAB_IDEMPOTENCY_TTL_MS) {
        return jsonResponse(cached.body as Record<string, unknown>);
      }
    }

    const body = await readJsonBody(ctx.request).catch(() => ({}));
    const adjustChannels = parseStringList((body as Record<string, unknown>).adjustChannels);
    const adjustAudience =
      typeof (body as Record<string, unknown>).adjustAudience === "string"
        ? (body as Record<string, unknown>).adjustAudience as string
        : undefined;

    const path = resolveAgentLabCampaignsPath(workspace.path);
    await requireApproval(ctx, {
      workspaceId: workspace.id,
      action: "agentlab.campaigns.learn_relaunch",
      summary: `Learn and relaunch campaign ${campaignId}`,
      paths: [path],
    });

    const store = await readAgentLabCampaigns(workspace.path);
    const campaign = store.items.find((item) => item.id === campaignId);
    if (!campaign) {
      throw new ApiError(404, "campaign_not_found", "Campaign not found");
    }
    if (campaign.status !== "paused" && campaign.status !== "failed") {
      throw new ApiError(400, "campaign_not_failed", "Learn-relaunch is only for paused or failed campaigns");
    }

    const responseBody = await withCampaignRunLock(workspace.id, campaignId, async () => {
      const storeLocked = await readAgentLabCampaigns(workspace.path);
      const campaignLocked = storeLocked.items.find((item) => item.id === campaignId);
      if (!campaignLocked) {
        throw new ApiError(404, "campaign_not_found", "Campaign not found");
      }
      if (campaignLocked.status !== "paused" && campaignLocked.status !== "failed") {
        throw new ApiError(400, "campaign_not_failed", "Learn-relaunch is only for paused or failed campaigns");
      }

      const now = Date.now();
      if (adjustChannels.length) {
        campaignLocked.channels = mergeDistinctStrings(campaignLocked.channels, adjustChannels);
      }
      if (adjustAudience?.trim()) {
        campaignLocked.audience = adjustAudience.trim();
      }
      applyCampaignAutoTargeting(campaignLocked);

      let simulatedAt: number | null = null;
      try {
        const sim = await simulateCampaignWithMiroFish(workspace.path, campaignLocked);
        campaignLocked.simulationSummary = sim.summary;
        if (sim.audience?.trim()) campaignLocked.audience = sim.audience.trim();
        campaignLocked.locations = sim.locations;
        campaignLocked.channels = sim.channels;
        if (sim.metrics) campaignLocked.metrics = { ...(campaignLocked.metrics ?? {}), ...sim.metrics };
        simulatedAt = now;
      } catch (err) {
        if (err instanceof ApiError && err.code === "mirofish_unconfigured") {
          // optional
        } else {
          campaignLocked.feedback.push({
            id: shortId(),
            outcome: "mixed",
            notes: `Learn-relaunch: MiroFish simulate skipped: ${err instanceof Error ? err.message : String(err)}`,
            createdAt: now,
          });
          campaignLocked.feedback = campaignLocked.feedback.slice(-100);
        }
      }
      campaignLocked.executionPrompt = buildCampaignExecutionPrompt(campaignLocked);

      const prompt = campaignLocked.executionPrompt;
      const created = await fetchOpencodeJson(workspace, "/session", {
        method: "POST",
        body: { title: `Campaign: ${campaignLocked.name} (relaunch)` },
      });
      const sessionId = typeof created?.id === "string" ? created.id : String(created?.id ?? "");
      if (!sessionId.trim()) {
        throw new ApiError(502, "opencode_failed", "OpenCode session did not return an id");
      }
      await fetchOpencodeJson(workspace, `/session/${encodeURIComponent(sessionId)}/prompt_async`, {
        method: "POST",
        body: { parts: [{ type: "text", text: prompt }] },
      });

      const channelRuns = await executeCampaignChannelRuns({
        workspace,
        campaign: campaignLocked,
        maxRetries: 1,
      });

      campaignLocked.status = "active";
      campaignLocked.lastRunAt = now;
      campaignLocked.lastRunSessionId = sessionId;
      campaignLocked.channelRuns = channelRuns;
      campaignLocked.executionPrompt = prompt;
      campaignLocked.updatedAt = now;

      const channelFailures = channelRuns.filter((r) => r.status === "failed").length;
      if (channelFailures > 0) {
        campaignLocked.status = "paused";
        campaignLocked.feedback.push({
          id: shortId(),
          outcome: "mixed",
          notes: `Learn-relaunch: ${channelFailures}/${channelRuns.length} channel(s) failed.`,
          createdAt: now,
        });
        campaignLocked.feedback = campaignLocked.feedback.slice(-100);
      }

      await writeAgentLabCampaigns(workspace.path, storeLocked);
      await recordAudit(workspace.path, {
        id: shortId(),
        workspaceId: workspace.id,
        actor: ctx.actor ?? { type: "remote" },
        action: "agentlab.campaigns.learn_relaunch",
        target: path,
        summary: `Learn and relaunched campaign ${campaignLocked.name}`,
        timestamp: now,
      });

      return {
        ok: true,
        campaignId: campaignLocked.id,
        status: campaignLocked.status,
        simulatedAt,
        ranAt: now,
        sessionId,
        channelRuns,
        channelFailureCount: channelFailures,
      };
    });

    if (idemKey) {
      agentLabIdempotencyStore.set(idemKey, { body: responseBody, at: Date.now() });
      pruneAgentLabIdempotencyStore();
    }
    return jsonResponse(responseBody);
  });

  addRoute(routes, "POST", "/workspace/:id/agentlab/campaigns/:campaignId/feedback", "client", async (ctx) => {
    ensureWritable(config);
    requireClientScope(ctx, "collaborator");
    const workspace = await resolveWorkspace(config, ctx.params.id);
    const campaignId = validateCampaignId(ctx.params.campaignId);
    const body = await readJsonBody(ctx.request);
    const outcome = typeof body.outcome === "string" ? body.outcome.trim().toLowerCase() : "";
    if (outcome !== "success" && outcome !== "failed" && outcome !== "mixed") {
      throw new ApiError(400, "invalid_payload", "outcome must be success, failed, or mixed");
    }
    const metrics = parseCampaignMetrics(body.metrics) ?? {};
    const notes = typeof body.notes === "string" ? body.notes.trim() : "";

    const path = resolveAgentLabCampaignsPath(workspace.path);
    await requireApproval(ctx, {
      workspaceId: workspace.id,
      action: "agentlab.campaigns.feedback",
      summary: `Append feedback for campaign ${campaignId}`,
      paths: [path],
    });

    const store = await readAgentLabCampaigns(workspace.path);
    const campaign = store.items.find((item) => item.id === campaignId);
    if (!campaign) {
      throw new ApiError(404, "campaign_not_found", "Campaign not found");
    }

    const now = Date.now();
    campaign.feedback.push({
      id: shortId(),
      outcome,
      ...(notes ? { notes } : {}),
      ...(Object.keys(metrics).length ? { metrics } : {}),
      createdAt: now,
    });
    campaign.feedback = campaign.feedback.slice(-100);
    if (Object.keys(metrics).length) {
      campaign.metrics = { ...(campaign.metrics ?? {}), ...metrics };
    }

    const guardrails = evaluateCampaignGuardrails(campaign);
    if (outcome === "failed" || guardrails.breached) {
      campaign.status = "paused";
    } else if (outcome === "success") {
      campaign.status = "active";
    }
    campaign.updatedAt = now;

    await writeAgentLabCampaigns(workspace.path, store);
    await recordAudit(workspace.path, {
      id: shortId(),
      workspaceId: workspace.id,
      actor: ctx.actor ?? { type: "remote" },
      action: "agentlab.campaigns.feedback",
      target: path,
      summary: `Recorded ${outcome} feedback for campaign ${campaign.name}`,
      timestamp: now,
    });
    return jsonResponse({
      ok: true,
      campaignId,
      status: campaign.status,
      roiGuardrailBreached: guardrails.breached,
      guardrailBreached: guardrails.breached,
      guardrailBreaches: guardrails.breaches,
      derivedMetrics: guardrails.derived,
      feedbackCount: campaign.feedback.length,
    });
  });

  addRoute(routes, "GET", "/workspace/:id/agentlab/campaigns/:campaignId/workflow", "client", async (ctx) => {
    const workspace = await resolveWorkspace(config, ctx.params.id);
    const campaignId = validateCampaignId(ctx.params.campaignId);
    const engine = (ctx.url.searchParams.get("engine") ?? "n8n").trim().toLowerCase();
    if (engine !== "n8n") {
      throw new ApiError(400, "invalid_engine", "engine must be n8n");
    }
    const store = await readAgentLabCampaigns(workspace.path);
    const campaign = store.items.find((item) => item.id === campaignId);
    if (!campaign) {
      throw new ApiError(404, "campaign_not_found", "Campaign not found");
    }
    const workflow = buildN8nWorkflowFromCampaign(campaign);
    return jsonResponse({
      ok: true,
      engine,
      campaignId: campaign.id,
      generatedAt: Date.now(),
      workflow,
    });
  });

  addRoute(routes, "POST", "/workspace/:id/agentlab/campaigns/:campaignId/workflow/mcp-run", "client", async (ctx) => {
    ensureWritable(config);
    requireClientScope(ctx, "collaborator");
    const workspace = await resolveWorkspace(config, ctx.params.id);
    const campaignId = validateCampaignId(ctx.params.campaignId);
    const body = await readJsonBody(ctx.request);
    const maxRetries = clampRetryCount((body as Record<string, unknown>)?.maxRetries, 3);
    const dryRun = (body as Record<string, unknown>)?.dryRun !== false;

    const store = await readAgentLabCampaigns(workspace.path);
    const campaign = store.items.find((item) => item.id === campaignId);
    if (!campaign) {
      throw new ApiError(404, "campaign_not_found", "Campaign not found");
    }

    if (!dryRun) {
      await requireApproval(ctx, {
        workspaceId: workspace.id,
        action: "agentlab.campaigns.workflow.mcp_run_live",
        summary: `Run MCP self-heal LIVE (publish) for campaign ${campaign.name}`,
        paths: [resolveAgentLabCampaignsPath(workspace.path)],
      });
    }

    const workflow = buildN8nWorkflowFromCampaign(campaign);
    const prompt = buildN8nMcpSelfHealPrompt({
      campaign,
      workflow,
      maxRetries,
      dryRun,
    });

    const now = Date.now();
    const created = await fetchOpencodeJson(workspace, "/session", {
      method: "POST",
      body: { title: `Workflow MCP: ${campaign.name}` },
    });
    const sessionId = typeof created?.id === "string" ? created.id : String(created?.id ?? "");
    if (!sessionId.trim()) {
      throw new ApiError(502, "opencode_failed", "OpenCode session did not return an id");
    }

    await fetchOpencodeJson(workspace, `/session/${encodeURIComponent(sessionId)}/prompt_async`, {
      method: "POST",
      body: {
        parts: [{ type: "text", text: prompt }],
      },
    });

    campaign.updatedAt = now;
    if (!config.readOnly) {
      await writeAgentLabCampaigns(workspace.path, store);
    }

    const runStore = await readAgentLabCampaignWorkflowRuns(workspace.path);
    const runId = `wf_run_${shortId().replace(/-/g, "")}`;
    runStore.items.unshift({
      id: runId,
      campaignId: campaign.id,
      engine: "n8n",
      mode: "mcp-self-heal",
      dryRun,
      maxRetries,
      sessionId,
      status: "running",
      errors: [],
      fixesApplied: [],
      timeline: [{ step: "started", at: now, status: "running", detail: "MCP self-heal session created" }],
      startedAt: now,
      updatedAt: now,
    });
    runStore.items = runStore.items.slice(0, 200);
    if (!config.readOnly) {
      await writeAgentLabCampaignWorkflowRuns(workspace.path, runStore);
    }

    await recordAudit(workspace.path, {
      id: shortId(),
      workspaceId: workspace.id,
      actor: ctx.actor ?? { type: "remote" },
      action: "agentlab.campaigns.workflow.mcp_run",
      target: resolveAgentLabCampaignsPath(workspace.path),
      summary: `Started MCP workflow self-heal run for campaign ${campaign.name}`,
      timestamp: now,
    });

    return jsonResponse({
      ok: true,
      campaignId: campaign.id,
      runId,
      sessionId,
      startedAt: now,
      maxRetries,
      dryRun,
      engine: "n8n",
      mode: "mcp-self-heal",
      status: "running",
    });
  });

  addRoute(routes, "GET", "/workspace/:id/agentlab/campaigns/:campaignId/workflow/runs", "client", async (ctx) => {
    const workspace = await resolveWorkspace(config, ctx.params.id);
    const campaignId = validateCampaignId(ctx.params.campaignId);
    const runStore = await readAgentLabCampaignWorkflowRuns(workspace.path);
    const items = runStore.items
      .filter((item) => item.campaignId === campaignId)
      .sort((a, b) => b.startedAt - a.startedAt)
      .slice(0, 50);
    return jsonResponse({ items, updatedAt: runStore.updatedAt });
  });

  addRoute(
    routes,
    "POST",
    "/workspace/:id/agentlab/campaigns/:campaignId/workflow/runs/:runId/sync",
    "client",
    async (ctx) => {
      ensureWritable(config);
      requireClientScope(ctx, "collaborator");
      const workspace = await resolveWorkspace(config, ctx.params.id);
      const campaignId = validateCampaignId(ctx.params.campaignId);
      const runId = validateCampaignWorkflowRunId(ctx.params.runId);

      const runStore = await readAgentLabCampaignWorkflowRuns(workspace.path);
      const run = runStore.items.find((item) => item.id === runId && item.campaignId === campaignId);
      if (!run) {
        throw new ApiError(404, "campaign_workflow_run_not_found", "Campaign workflow run not found");
      }

      const sessionPayload = await fetchOpencodeJson(workspace, `/session/${encodeURIComponent(run.sessionId)}`, {
        method: "GET",
      });
      const detected = detectCampaignRunResultFromSessionPayload(sessionPayload);
      const now = Date.now();
      run.status = detected.status;
      run.retriesUsed = detected.retriesUsed ?? run.retriesUsed;
      run.workflowId = detected.workflowId ?? run.workflowId;
      run.summary = detected.summary ?? run.summary;
      run.errors = detected.errors.length ? detected.errors : run.errors;
      run.fixesApplied = detected.fixesApplied.length ? detected.fixesApplied : run.fixesApplied;
      if (detected.timeline?.length) {
        const seen = new Set(run.timeline.map((t) => t.step));
        for (const t of detected.timeline) {
          if (!seen.has(t.step)) {
            run.timeline.push(t);
            seen.add(t.step);
          }
        }
      }
      if (detected.fixClassification) run.fixClassification = detected.fixClassification;
      run.lastCheckedAt = now;
      run.updatedAt = now;
      if (!config.readOnly) {
        await writeAgentLabCampaignWorkflowRuns(workspace.path, runStore);
      }

      if (detected.status === "passed" || detected.status === "failed") {
        const campaignStore = await readAgentLabCampaigns(workspace.path);
        const campaign = campaignStore.items.find((item) => item.id === campaignId);
        if (campaign) {
          campaign.status = detected.status === "passed" ? "active" : "paused";
          campaign.updatedAt = now;
          campaign.feedback.push({
            id: shortId(),
            outcome: detected.status === "passed" ? "success" : "failed",
            notes: `[workflow-run:${run.id}] ${run.summary ?? (detected.status === "passed" ? "Workflow validation passed." : "Workflow validation failed.")}`,
            metrics:
              detected.metrics.roiPct != null ||
              detected.metrics.spend != null ||
              detected.metrics.leads != null ||
              detected.metrics.revenue != null
                ? {
                    ...(detected.metrics.spend != null ? { spend: detected.metrics.spend } : {}),
                    ...(detected.metrics.leads != null ? { leads: detected.metrics.leads } : {}),
                    ...(detected.metrics.revenue != null ? { revenue: detected.metrics.revenue } : {}),
                    ...(detected.metrics.roiPct != null ? { roiPct: detected.metrics.roiPct } : {}),
                  }
                : undefined,
            createdAt: now,
          });
          campaign.feedback = campaign.feedback.slice(-100);
          const mergedMetrics = {
            ...(campaign.metrics ?? {}),
            ...(detected.metrics.spend != null ? { spend: detected.metrics.spend } : {}),
            ...(detected.metrics.leads != null ? { leads: detected.metrics.leads } : {}),
            ...(detected.metrics.revenue != null ? { revenue: detected.metrics.revenue } : {}),
            ...(detected.metrics.roiPct != null ? { roiPct: detected.metrics.roiPct } : {}),
          };
          campaign.metrics = Object.keys(mergedMetrics).length ? mergedMetrics : campaign.metrics;
          const guardrails = evaluateCampaignGuardrails(campaign);
          if (guardrails.breached) {
            campaign.status = "paused";
            campaign.feedback.push({
              id: shortId(),
              outcome: "mixed",
              notes: `[workflow-run:${run.id}] Guardrail breach: ${guardrails.breaches.map((b) => b.message).join(" | ")}`,
              createdAt: now,
            });
            campaign.feedback = campaign.feedback.slice(-100);
          }
          if (!config.readOnly) {
            await writeAgentLabCampaigns(workspace.path, campaignStore);
          }
        }
      }

      return jsonResponse({
        ok: true,
        campaignId,
        runId: run.id,
        status: run.status,
        lastCheckedAt: run.lastCheckedAt,
        summary: run.summary ?? null,
        errors: run.errors,
        fixesApplied: run.fixesApplied,
        timeline: run.timeline,
        fixClassification: run.fixClassification ?? null,
        workflowId: run.workflowId ?? null,
      });
    },
  );

  addRoute(routes, "GET", "/workspace/:id/scheduler/jobs", "client", async (ctx) => {
    const workspace = await resolveWorkspace(config, ctx.params.id);
    const items = await listScheduledJobs(workspace.path);
    return jsonResponse({ items });
  });

  addRoute(routes, "DELETE", "/workspace/:id/scheduler/jobs/:name", "client", async (ctx) => {
    ensureWritable(config);
    requireClientScope(ctx, "collaborator");
    const workspace = await resolveWorkspace(config, ctx.params.id);
    const name = ctx.params.name ?? "";
    const { job, jobFile, systemPaths } = await resolveScheduledJob(name, workspace.path);
    await requireApproval(ctx, {
      workspaceId: workspace.id,
      action: "scheduler.delete",
      summary: `Delete scheduled job ${job.name}`,
      paths: [jobFile, ...systemPaths],
    });
    await deleteScheduledJob(job, jobFile);
    await recordAudit(workspace.path, {
      id: shortId(),
      workspaceId: workspace.id,
      actor: ctx.actor ?? { type: "remote" },
      action: "scheduler.delete",
      target: jobFile,
      summary: `Deleted scheduled job ${job.name}`,
      timestamp: Date.now(),
    });
    return jsonResponse({ job });
  });

  addRoute(routes, "GET", "/workspace/:id/export", "client", async (ctx) => {
    const workspace = await resolveWorkspace(config, ctx.params.id);
    const exportPayload = await exportWorkspace(workspace);
    return jsonResponse(exportPayload);
  });

  addRoute(routes, "POST", "/workspace/:id/import", "client", async (ctx) => {
    ensureWritable(config);
    requireClientScope(ctx, "collaborator");
    const workspace = await resolveWorkspace(config, ctx.params.id);
    const body = await readJsonBody(ctx.request);
    await requireApproval(ctx, {
      workspaceId: workspace.id,
      action: "config.import",
      summary: "Import workspace config",
      paths: [opencodeConfigPath(workspace.path), openworkConfigPath(workspace.path)],
    });
    await importWorkspace(workspace, body);
    await recordAudit(workspace.path, {
      id: shortId(),
      workspaceId: workspace.id,
      actor: ctx.actor ?? { type: "remote" },
      action: "config.import",
      target: "workspace",
      summary: "Imported workspace config",
      timestamp: Date.now(),
    });
    emitReloadEvent(ctx.reloadEvents, workspace, "config", buildConfigTrigger(opencodeConfigPath(workspace.path)));
    return jsonResponse({ ok: true });
  });

  addRoute(routes, "GET", "/approvals", "host", async (ctx) => {
    return jsonResponse({ items: ctx.approvals.list() });
  });

  addRoute(routes, "POST", "/approvals/:id", "host", async (ctx) => {
    const body = await readJsonBody(ctx.request);
    const reply = body.reply === "allow" ? "allow" : "deny";
    const result = ctx.approvals.respond(ctx.params.id, reply);
    if (!result) {
      throw new ApiError(404, "approval_not_found", "Approval request not found");
    }
    return jsonResponse({ ok: true, allowed: result.allowed });
  });

  return routes;
}

async function resolveWorkspace(config: ServerConfig, id: string): Promise<WorkspaceInfo> {
  const workspace = config.workspaces.find((entry) => entry.id === id);
  if (!workspace) {
    throw new ApiError(404, "workspace_not_found", "Workspace not found");
  }
  const resolvedWorkspace = resolve(workspace.path);
  const authorized = await isAuthorizedRoot(resolvedWorkspace, config.authorizedRoots);
  if (!authorized) {
    throw new ApiError(403, "workspace_unauthorized", "Workspace is not authorized");
  }
  return { ...workspace, path: resolvedWorkspace };
}

async function isAuthorizedRoot(workspacePath: string, roots: string[]): Promise<boolean> {
  const resolvedWorkspace = resolve(workspacePath);
  for (const root of roots) {
    const resolvedRoot = resolve(root);
    if (resolvedWorkspace === resolvedRoot) return true;
    if (resolvedWorkspace.startsWith(resolvedRoot + sep)) return true;
  }
  return false;
}

function ensureWritable(config: ServerConfig): void {
  if (config.readOnly) {
    throw new ApiError(403, "read_only", "Server is read-only");
  }
}

function scopeRank(scope: TokenScope): number {
  if (scope === "viewer") return 1;
  if (scope === "collaborator") return 2;
  return 3;
}

function requireClientScope(ctx: RequestContext, required: TokenScope): void {
  const scope = ctx.actor?.scope;
  if (!scope) {
    throw new ApiError(401, "unauthorized", "Missing token scope");
  }
  if (scopeRank(scope) < scopeRank(required)) {
    throw new ApiError(403, "forbidden", "Insufficient token scope", { required, scope });
  }
}

async function readJsonBody(request: Request): Promise<Record<string, unknown>> {
  try {
    const json = await request.json();
    return json as Record<string, unknown>;
  } catch {
    throw new ApiError(400, "invalid_json", "Invalid JSON body");
  }
}

function parseInteger(value: string | undefined): number | null {
  if (!value) return null;
  const parsed = Number.parseInt(value, 10);
  return Number.isFinite(parsed) ? parsed : null;
}

function expandHome(value: string): string {
  if (value.startsWith("~/")) {
    return join(homedir(), value.slice(2));
  }
  return value;
}

function resolveOpenCodeRouterConfigPath(): string {
  const override = process.env.OPENCODE_ROUTER_CONFIG_PATH?.trim();
  if (override) return expandHome(override);
  const dataDir = process.env.OPENCODE_ROUTER_DATA_DIR?.trim() || join(homedir(), ".openwork", "opencode-router");
  return join(expandHome(dataDir), "opencode-router.json");
}

function resolveOpenCodeRouterHealthPort(): number {
  return parseInteger(process.env.OPENCODE_ROUTER_HEALTH_PORT) ?? 3005;
}

function parseJsonResponse(text: string): unknown {
  const trimmed = text.trim();
  if (!trimmed) return null;
  try {
    return JSON.parse(trimmed) as unknown;
  } catch {
    return trimmed;
  }
}

function normalizeHealthPort(value: unknown): number | null {
  if (typeof value !== "number" || !Number.isFinite(value)) return null;
  const port = Math.trunc(value);
  if (port <= 0 || port > 65535) return null;
  return port;
}

type OpenCodeRouterConfigFile = Record<string, unknown> & {
  version?: number;
  channels?: Record<string, unknown> & {
    telegram?: Record<string, unknown>;
    whatsapp?: Record<string, unknown>;
    discord?: Record<string, unknown>;
    matrix?: Record<string, unknown>;
    email?: Record<string, unknown>;
    webhooks?: Record<string, unknown>;
    signal?: Record<string, unknown>;
    teams?: Record<string, unknown>;
    mattermost?: Record<string, unknown>;
    googlechat?: Record<string, unknown>;
    webex?: Record<string, unknown>;
    feishu?: Record<string, unknown>;
    zulip?: Record<string, unknown>;
    line?: Record<string, unknown>;
    viber?: Record<string, unknown>;
    facebook?: Record<string, unknown>;
    mastodon?: Record<string, unknown>;
    bluesky?: Record<string, unknown>;
    reddit?: Record<string, unknown>;
    linkedin?: Record<string, unknown>;
    twitch?: Record<string, unknown>;
    irc?: Record<string, unknown>;
    xmpp?: Record<string, unknown>;
    guilded?: Record<string, unknown>;
    revolt?: Record<string, unknown>;
    keybase?: Record<string, unknown>;
    discourse?: Record<string, unknown>;
    gitter?: Record<string, unknown>;
    threema?: Record<string, unknown>;
    nostr?: Record<string, unknown>;
    mumble?: Record<string, unknown>;
    nextcloudtalk?: Record<string, unknown>;
    rocketchat?: Record<string, unknown>;
    ntfy?: Record<string, unknown>;
    gotify?: Record<string, unknown>;
    pumble?: Record<string, unknown>;
    flock?: Record<string, unknown>;
    twist?: Record<string, unknown>;
    dingtalk?: Record<string, unknown>;
    zalo?: Record<string, unknown>;
    slack?: Record<string, unknown>;
  };
};

type TelegramBotInfo = {
  id: number;
  username?: string;
  name?: string;
};

function ensurePlainObject(value: unknown): Record<string, unknown> {
  if (!value || typeof value !== "object" || Array.isArray(value)) return {};
  return value as Record<string, unknown>;
}

type OpenworkServerConfigFile = Record<string, unknown> & {
  workspaces?: Array<Record<string, unknown>>;
  authorizedRoots?: string[];
};

async function persistWorkspaceDeletion(configPath: string, workspaceId: string, workspacePath: string): Promise<boolean> {
  if (!configPath.trim()) return false;
  if (!(await exists(configPath))) {
    // If the server was started from CLI args/env, avoid implicitly creating server.json
    // because it can change token behavior on restart.
    return false;
  }

  let raw = "";
  try {
    raw = await readFile(configPath, "utf8");
  } catch (error) {
    throw new ApiError(500, "server_config_read_failed", "Failed to read server config", {
      path: configPath,
      error: String(error),
    });
  }

  let parsed: OpenworkServerConfigFile;
  try {
    parsed = ensurePlainObject(JSON.parse(raw)) as OpenworkServerConfigFile;
  } catch (error) {
    throw new ApiError(422, "invalid_json", "Failed to parse server config", {
      path: configPath,
      error: String(error),
    });
  }

  const configDir = dirname(configPath);
  const workspacesRaw = parsed.workspaces;
  const workspaces = Array.isArray(workspacesRaw) ? workspacesRaw : [];

  const nextWorkspaces = workspaces.filter((entry) => {
    const obj = ensurePlainObject(entry);
    const path = typeof obj.path === "string" ? obj.path.trim() : "";
    if (!path) return true;
    const id = workspaceIdForPath(resolve(configDir, path));
    return id !== workspaceId;
  });

  const rootsRaw = parsed.authorizedRoots;
  const roots = Array.isArray(rootsRaw) ? rootsRaw : [];
  const nextRoots = roots.filter((root) => {
    const value = typeof root === "string" ? root.trim() : "";
    if (!value) return false;
    return resolve(configDir, value) !== resolve(workspacePath);
  });

  const workspacesChanged = nextWorkspaces.length !== workspaces.length;
  const rootsChanged = nextRoots.length !== roots.length;
  if (!workspacesChanged && !rootsChanged) return false;

  const next: OpenworkServerConfigFile = {
    ...parsed,
    ...(workspacesChanged ? { workspaces: nextWorkspaces } : {}),
    ...(rootsChanged ? { authorizedRoots: nextRoots } : {}),
  };

  await ensureDir(dirname(configPath));
  const tmpPath = `${configPath}.tmp.${shortId()}`;
  try {
    await writeFile(tmpPath, `${JSON.stringify(next, null, 2)}\n`, "utf8");
    await rename(tmpPath, configPath);
    return true;
  } finally {
    try {
      await rm(tmpPath);
    } catch {
      // ignore
    }
  }
}

function normalizeOpenCodeRouterIdentityId(value: unknown): string {
  const trimmed = typeof value === "string" ? value.trim() : "";
  if (!trimmed) return "default";
  const safe = trimmed.replace(/[^a-zA-Z0-9_.-]+/g, "-");
  const cleaned = safe.replace(/^-+|-+$/g, "").slice(0, 48);
  return cleaned || "default";
}

type TelegramAccessMode = "public" | "private";

const TELEGRAM_PAIRING_CODE_HASH_PATTERN = /^[a-f0-9]{64}$/;
const TELEGRAM_PAIRING_CODE_ALPHABET = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";

function normalizeTelegramAccessMode(value: unknown, fallback: TelegramAccessMode = "public"): TelegramAccessMode {
  const raw = typeof value === "string" ? value.trim().toLowerCase() : "";
  if (raw === "private") return "private";
  if (raw === "public") return "public";
  return fallback;
}

function normalizeTelegramPairingCode(value: string): string {
  return value.trim().toUpperCase().replace(/[^A-Z0-9]/g, "");
}

function normalizeTelegramPairingCodeHash(value: unknown): string {
  const raw = typeof value === "string" ? value.trim().toLowerCase() : "";
  if (!TELEGRAM_PAIRING_CODE_HASH_PATTERN.test(raw)) return "";
  return raw;
}

function hashTelegramPairingCode(value: string): string {
  return createHash("sha256").update(normalizeTelegramPairingCode(value)).digest("hex");
}

function generateTelegramPairingCode(): string {
  let code = "";
  for (let index = 0; index < 8; index += 1) {
    code += TELEGRAM_PAIRING_CODE_ALPHABET[randomInt(0, TELEGRAM_PAIRING_CODE_ALPHABET.length)] ?? "";
  }
  if (code.length !== 8) {
    throw new ApiError(500, "pairing_code_generation_failed", "Failed to generate Telegram pairing code");
  }
  return `${code.slice(0, 4)}-${code.slice(4)}`;
}

function resolveTelegramAccessFromRecord(record: Record<string, unknown>): {
  access: TelegramAccessMode;
  pairingCodeHash: string;
} {
  const pairingCodeHash = normalizeTelegramPairingCodeHash(record.pairingCodeHash);
  const access = normalizeTelegramAccessMode(record.access, pairingCodeHash ? "private" : "public");
  return {
    access,
    pairingCodeHash: access === "private" ? pairingCodeHash : "",
  };
}

async function readOpenCodeRouterConfigFile(configPath: string): Promise<OpenCodeRouterConfigFile> {
  if (!(await exists(configPath))) {
    return { version: 1 };
  }

  let raw = "";
  try {
    raw = await readFile(configPath, "utf8");
  } catch (error) {
    throw new ApiError(500, "opencodeRouter_config_read_failed", "Failed to read opencode-router.json", {
      path: configPath,
      error: String(error),
    });
  }

  try {
    const parsed = JSON.parse(raw) as unknown;
    return ensurePlainObject(parsed) as OpenCodeRouterConfigFile;
  } catch (error) {
    throw new ApiError(422, "invalid_json", "Failed to parse opencode-router.json", {
      path: configPath,
      error: String(error),
    });
  }
}

async function writeOpenCodeRouterConfigFile(configPath: string, config: OpenCodeRouterConfigFile): Promise<void> {
  await ensureDir(dirname(configPath));
  const next: OpenCodeRouterConfigFile = {
    ...config,
    version: typeof config.version === "number" && Number.isFinite(config.version) ? config.version : 1,
  };
  const tmpPath = `${configPath}.tmp.${shortId()}`;
  try {
    await writeFile(tmpPath, `${JSON.stringify(next, null, 2)}\n`, "utf8");
    await rename(tmpPath, configPath);
  } finally {
    // Best-effort cleanup if rename failed.
    try {
      await rm(tmpPath);
    } catch {
      // ignore
    }
  }
}

async function persistOpenCodeRouterTelegramToken(token: string): Promise<void> {
  const configPath = resolveOpenCodeRouterConfigPath();
  const current = await readOpenCodeRouterConfigFile(configPath);
  const channels = ensurePlainObject(current.channels);
  const telegram = ensurePlainObject(channels.telegram);

  const botsRaw = (telegram as any).bots;
  const bots = Array.isArray(botsRaw) ? (botsRaw as unknown[]) : [];
  const nextBots: Array<Record<string, unknown>> = [];
  let found = false;
  for (const entry of bots) {
    if (!entry || typeof entry !== "object" || Array.isArray(entry)) continue;
    const record = entry as Record<string, unknown>;
    const id = typeof record.id === "string" ? record.id.trim() : "";
    if (id !== "default") {
      nextBots.push(record);
      continue;
    }
    found = true;
    nextBots.push({ id: "default", token, enabled: true });
  }
  if (!found) nextBots.push({ id: "default", token, enabled: true });

  const next: OpenCodeRouterConfigFile = {
    ...current,
    channels: {
      ...channels,
      telegram: {
        ...telegram,
        // New format (multi-identity)
        bots: nextBots,
        // Legacy (single-identity)
        token,
        enabled: true,
      },
    },
  };
  await writeOpenCodeRouterConfigFile(configPath, next);
}

async function persistOpenCodeRouterTelegramIdentity(identity: {
  id: string;
  token: string;
  enabled: boolean;
  directory?: string;
  access?: TelegramAccessMode;
  pairingCodeHash?: string;
}): Promise<void> {
  const configPath = resolveOpenCodeRouterConfigPath();
  const current = await readOpenCodeRouterConfigFile(configPath);
  const channels = ensurePlainObject(current.channels);
  const telegram = ensurePlainObject(channels.telegram);

  const id = normalizeOpenCodeRouterIdentityId(identity.id);
  const token = identity.token.trim();
  const directory = typeof identity.directory === "string" ? identity.directory.trim() : "";
  const requestedAccess = identity.access ? normalizeTelegramAccessMode(identity.access, "public") : undefined;
  const requestedPairingCodeHash = normalizeTelegramPairingCodeHash(identity.pairingCodeHash);
  if (!token) {
    throw new ApiError(400, "token_required", "Telegram token is required");
  }

  const botsRaw = (telegram as any).bots;
  const bots = Array.isArray(botsRaw) ? (botsRaw as unknown[]) : [];
  const nextBots: Array<Record<string, unknown>> = [];
  let found = false;
  for (const entry of bots) {
    if (!entry || typeof entry !== "object" || Array.isArray(entry)) continue;
    const record = entry as Record<string, unknown>;
    const entryId = normalizeOpenCodeRouterIdentityId(record.id);
    if (entryId !== id) {
      nextBots.push(record);
      continue;
    }
    found = true;
    const prevDir = typeof record.directory === "string" ? record.directory.trim() : "";
    const nextDir = directory || prevDir;
    const existingAccessState = resolveTelegramAccessFromRecord(record);
    const access = requestedAccess ?? existingAccessState.access;
    const pairingCodeHash = access === "private"
      ? (requestedPairingCodeHash || existingAccessState.pairingCodeHash)
      : "";
    if (access === "private" && !pairingCodeHash) {
      throw new ApiError(400, "pairing_code_required", "Telegram private access requires a pairing code hash");
    }
    nextBots.push({
      id,
      token,
      enabled: identity.enabled,
      ...(nextDir ? { directory: nextDir } : {}),
      access,
      ...(access === "private" ? { pairingCodeHash } : {}),
    });
  }
  if (!found) {
    const access = requestedAccess ?? "public";
    const pairingCodeHash = access === "private" ? requestedPairingCodeHash : "";
    if (access === "private" && !pairingCodeHash) {
      throw new ApiError(400, "pairing_code_required", "Telegram private access requires a pairing code hash");
    }
    nextBots.push({
      id,
      token,
      enabled: identity.enabled,
      ...(directory ? { directory } : {}),
      access,
      ...(access === "private" ? { pairingCodeHash } : {}),
    });
  }

  const nextTelegram: Record<string, unknown> = {
    ...telegram,
    enabled: true,
    bots: nextBots,
  };
  if (id === "default") {
    // Legacy fallback.
    nextTelegram.token = token;
  }

  const next: OpenCodeRouterConfigFile = {
    ...current,
    channels: {
      ...channels,
      telegram: nextTelegram,
    },
  };
  await writeOpenCodeRouterConfigFile(configPath, next);
}

async function deleteOpenCodeRouterTelegramIdentity(idRaw: string): Promise<boolean> {
  const id = normalizeOpenCodeRouterIdentityId(idRaw);
  const configPath = resolveOpenCodeRouterConfigPath();
  const current = await readOpenCodeRouterConfigFile(configPath);
  const channels = ensurePlainObject(current.channels);
  const telegram = ensurePlainObject(channels.telegram);

  const botsRaw = (telegram as any).bots;
  const bots = Array.isArray(botsRaw) ? (botsRaw as unknown[]) : [];
  const nextBots: Array<Record<string, unknown>> = [];
  let deleted = false;
  for (const entry of bots) {
    if (!entry || typeof entry !== "object" || Array.isArray(entry)) continue;
    const record = entry as Record<string, unknown>;
    const entryId = normalizeOpenCodeRouterIdentityId(record.id);
    if (entryId === id) {
      deleted = true;
      continue;
    }
    nextBots.push(record);
  }

  const nextTelegram: Record<string, unknown> = {
    ...telegram,
    bots: nextBots,
  };
  if (id === "default") {
    delete (nextTelegram as any).token;
  }

  const next: OpenCodeRouterConfigFile = {
    ...current,
    channels: {
      ...channels,
      telegram: nextTelegram,
    },
  };
  await writeOpenCodeRouterConfigFile(configPath, next);
  return deleted;
}

async function persistOpenCodeRouterTelegramEnabled(enabled: boolean, options?: { clearToken?: boolean }) {
  const configPath = resolveOpenCodeRouterConfigPath();
  const current = await readOpenCodeRouterConfigFile(configPath);
  const channels = ensurePlainObject(current.channels);
  const telegram = ensurePlainObject(channels.telegram);

  const botsRaw = (telegram as any).bots;
  const bots = Array.isArray(botsRaw) ? (botsRaw as unknown[]) : [];
  const nextBots: Array<Record<string, unknown>> = [];
  for (const entry of bots) {
    if (!entry || typeof entry !== "object" || Array.isArray(entry)) continue;
    const record = entry as Record<string, unknown>;
    const id = typeof record.id === "string" ? record.id.trim() : "";
    if (!id) {
      nextBots.push(record);
      continue;
    }
    // Leave per-bot enabled as-is; global channel enabled gates all identities.
    if (!enabled && options?.clearToken && id === "default") {
      const nextRecord = { ...record };
      delete (nextRecord as any).token;
      nextBots.push(nextRecord);
      continue;
    }
    nextBots.push(record);
  }

  const nextTelegram: Record<string, unknown> = {
    ...telegram,
    enabled,
    ...(bots.length ? { bots: nextBots } : {}),
  };
  if (!enabled && options?.clearToken) {
    delete nextTelegram.token;
  }

  const next: OpenCodeRouterConfigFile = {
    ...current,
    channels: {
      ...channels,
      telegram: nextTelegram,
    },
  };
  await writeOpenCodeRouterConfigFile(configPath, next);
}

async function fetchTelegramBotInfo(token: string): Promise<TelegramBotInfo | null> {
  const trimmed = token.trim();
  if (!trimmed) return null;
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 3_000);
  try {
    const response = await fetch(`https://api.telegram.org/bot${trimmed}/getMe`, {
      method: "GET",
      signal: controller.signal,
    });
    const json = (await response.json().catch(() => null)) as any;
    if (!response.ok || !json?.ok || !json?.result) return null;
    const result = json.result as Record<string, unknown>;
    const id = typeof result.id === "number" ? result.id : null;
    if (id == null) return null;
    const username = typeof result.username === "string" ? result.username : undefined;
    const name = typeof result.first_name === "string" ? result.first_name : undefined;
    return { id, username, name };
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
  }
}

async function readOpenCodeRouterTelegramInfo(): Promise<{
  configured: boolean;
  enabled: boolean;
  bot: TelegramBotInfo | null;
}> {
  const configPath = resolveOpenCodeRouterConfigPath();
  const current = await readOpenCodeRouterConfigFile(configPath);
  const channels = ensurePlainObject(current.channels);
  const telegram = ensurePlainObject(channels.telegram);

  const channelEnabled = telegram.enabled === undefined ? true : telegram.enabled === true || telegram.enabled === "true";

  const botsRaw = (telegram as any).bots;
  const bots = Array.isArray(botsRaw) ? (botsRaw as unknown[]) : [];
  let token = "";
  let identityEnabled = true;
  for (const entry of bots) {
    if (!entry || typeof entry !== "object" || Array.isArray(entry)) continue;
    const record = entry as Record<string, unknown>;
    const id = typeof record.id === "string" ? record.id.trim() : "";
    if (id !== "default") continue;
    token = typeof record.token === "string" ? record.token.trim() : "";
    identityEnabled = record.enabled === undefined ? true : record.enabled === true || record.enabled === "true";
    break;
  }
  if (!token) {
    // Legacy fallback.
    token = typeof telegram.token === "string" ? telegram.token.trim() : "";
  }

  const configured = Boolean(token);
  const bot = configured ? await fetchTelegramBotInfo(token) : null;
  const enabled = configured ? channelEnabled && identityEnabled : false;
  return { configured, enabled, bot };
}

async function persistOpenCodeRouterSlackTokens(botToken: string, appToken: string): Promise<void> {
  const configPath = resolveOpenCodeRouterConfigPath();
  const current = await readOpenCodeRouterConfigFile(configPath);
  const channels = ensurePlainObject(current.channels);
  const slack = ensurePlainObject(channels.slack);

  const appsRaw = (slack as any).apps;
  const apps = Array.isArray(appsRaw) ? (appsRaw as unknown[]) : [];
  const nextApps: Array<Record<string, unknown>> = [];
  let found = false;
  for (const entry of apps) {
    if (!entry || typeof entry !== "object" || Array.isArray(entry)) continue;
    const record = entry as Record<string, unknown>;
    const id = typeof record.id === "string" ? record.id.trim() : "";
    if (id !== "default") {
      nextApps.push(record);
      continue;
    }
    found = true;
    nextApps.push({ id: "default", botToken, appToken, enabled: true });
  }
  if (!found) nextApps.push({ id: "default", botToken, appToken, enabled: true });

  const next: OpenCodeRouterConfigFile = {
    ...current,
    channels: {
      ...channels,
      slack: {
        ...slack,
        // New format (multi-identity)
        apps: nextApps,
        // Legacy (single-identity)
        botToken,
        appToken,
        enabled: true,
      },
    },
  };
  await writeOpenCodeRouterConfigFile(configPath, next);
}

async function persistOpenCodeRouterSlackIdentity(identity: {
  id: string;
  botToken: string;
  appToken: string;
  enabled: boolean;
  directory?: string;
}): Promise<void> {
  const configPath = resolveOpenCodeRouterConfigPath();
  const current = await readOpenCodeRouterConfigFile(configPath);
  const channels = ensurePlainObject(current.channels);
  const slack = ensurePlainObject(channels.slack);

  const id = normalizeOpenCodeRouterIdentityId(identity.id);
  const botToken = identity.botToken.trim();
  const appToken = identity.appToken.trim();
  const directory = typeof identity.directory === "string" ? identity.directory.trim() : "";
  if (!botToken || !appToken) {
    throw new ApiError(400, "token_required", "Slack botToken and appToken are required");
  }

  const appsRaw = (slack as any).apps;
  const apps = Array.isArray(appsRaw) ? (appsRaw as unknown[]) : [];
  const nextApps: Array<Record<string, unknown>> = [];
  let found = false;
  for (const entry of apps) {
    if (!entry || typeof entry !== "object" || Array.isArray(entry)) continue;
    const record = entry as Record<string, unknown>;
    const entryId = normalizeOpenCodeRouterIdentityId(record.id);
    if (entryId !== id) {
      nextApps.push(record);
      continue;
    }
    found = true;
    const prevDir = typeof record.directory === "string" ? record.directory.trim() : "";
    const nextDir = directory || prevDir;
    nextApps.push({ id, botToken, appToken, enabled: identity.enabled, ...(nextDir ? { directory: nextDir } : {}) });
  }
  if (!found) {
    nextApps.push({ id, botToken, appToken, enabled: identity.enabled, ...(directory ? { directory } : {}) });
  }

  const nextSlack: Record<string, unknown> = {
    ...slack,
    enabled: true,
    apps: nextApps,
  };
  if (id === "default") {
    // Legacy fallback.
    nextSlack.botToken = botToken;
    nextSlack.appToken = appToken;
  }

  const next: OpenCodeRouterConfigFile = {
    ...current,
    channels: {
      ...channels,
      slack: nextSlack,
    },
  };
  await writeOpenCodeRouterConfigFile(configPath, next);
}

async function deleteOpenCodeRouterSlackIdentity(idRaw: string): Promise<boolean> {
  const id = normalizeOpenCodeRouterIdentityId(idRaw);
  const configPath = resolveOpenCodeRouterConfigPath();
  const current = await readOpenCodeRouterConfigFile(configPath);
  const channels = ensurePlainObject(current.channels);
  const slack = ensurePlainObject(channels.slack);

  const appsRaw = (slack as any).apps;
  const apps = Array.isArray(appsRaw) ? (appsRaw as unknown[]) : [];
  const nextApps: Array<Record<string, unknown>> = [];
  let deleted = false;
  for (const entry of apps) {
    if (!entry || typeof entry !== "object" || Array.isArray(entry)) continue;
    const record = entry as Record<string, unknown>;
    const entryId = normalizeOpenCodeRouterIdentityId(record.id);
    if (entryId === id) {
      deleted = true;
      continue;
    }
    nextApps.push(record);
  }

  const nextSlack: Record<string, unknown> = {
    ...slack,
    apps: nextApps,
  };
  if (id === "default") {
    delete (nextSlack as any).botToken;
    delete (nextSlack as any).appToken;
  }

  const next: OpenCodeRouterConfigFile = {
    ...current,
    channels: {
      ...channels,
      slack: nextSlack,
    },
  };
  await writeOpenCodeRouterConfigFile(configPath, next);
  return deleted;
}

async function persistOpenCodeRouterWhatsAppIdentity(identity: {
  id: string;
  enabled: boolean;
  directory?: string;
  authDir?: string;
}): Promise<void> {
  const configPath = resolveOpenCodeRouterConfigPath();
  const current = await readOpenCodeRouterConfigFile(configPath);
  const channels = ensurePlainObject(current.channels);
  const whatsapp = ensurePlainObject(channels.whatsapp);

  const id = normalizeOpenCodeRouterIdentityId(identity.id);
  const directory = typeof identity.directory === "string" ? identity.directory.trim() : "";
  const authDir = typeof identity.authDir === "string" ? identity.authDir.trim() : "";

  const accountsRaw = (whatsapp as any).accounts;
  const accounts = Array.isArray(accountsRaw) ? (accountsRaw as unknown[]) : [];
  const nextAccounts: Array<Record<string, unknown>> = [];
  let found = false;
  for (const entry of accounts) {
    if (!entry || typeof entry !== "object" || Array.isArray(entry)) continue;
    const record = entry as Record<string, unknown>;
    const entryId = normalizeOpenCodeRouterIdentityId(record.id);
    if (entryId !== id) {
      nextAccounts.push(record);
      continue;
    }
    found = true;
    const prevDir = typeof record.directory === "string" ? record.directory.trim() : "";
    const prevAuthDir = typeof record.authDir === "string" ? record.authDir.trim() : "";
    const nextDir = directory || prevDir;
    const nextAuthDir = authDir || prevAuthDir;
    nextAccounts.push({
      id,
      enabled: identity.enabled,
      ...(nextDir ? { directory: nextDir } : {}),
      ...(nextAuthDir ? { authDir: nextAuthDir } : {}),
    });
  }
  if (!found) {
    nextAccounts.push({
      id,
      enabled: identity.enabled,
      ...(directory ? { directory } : {}),
      ...(authDir ? { authDir } : {}),
    });
  }

  const next: OpenCodeRouterConfigFile = {
    ...current,
    channels: {
      ...channels,
      whatsapp: {
        ...whatsapp,
        enabled: true,
        accounts: nextAccounts,
      },
    },
  };
  await writeOpenCodeRouterConfigFile(configPath, next);
}

async function deleteOpenCodeRouterWhatsAppIdentity(idRaw: string): Promise<boolean> {
  const id = normalizeOpenCodeRouterIdentityId(idRaw);
  const configPath = resolveOpenCodeRouterConfigPath();
  const current = await readOpenCodeRouterConfigFile(configPath);
  const channels = ensurePlainObject(current.channels);
  const whatsapp = ensurePlainObject(channels.whatsapp);

  const accountsRaw = (whatsapp as any).accounts;
  const accounts = Array.isArray(accountsRaw) ? (accountsRaw as unknown[]) : [];
  const nextAccounts: Array<Record<string, unknown>> = [];
  let deleted = false;
  for (const entry of accounts) {
    if (!entry || typeof entry !== "object" || Array.isArray(entry)) continue;
    const record = entry as Record<string, unknown>;
    const entryId = normalizeOpenCodeRouterIdentityId(record.id);
    if (entryId === id) {
      deleted = true;
      continue;
    }
    nextAccounts.push(record);
  }

  const next: OpenCodeRouterConfigFile = {
    ...current,
    channels: {
      ...channels,
      whatsapp: {
        ...whatsapp,
        accounts: nextAccounts,
      },
    },
  };
  await writeOpenCodeRouterConfigFile(configPath, next);
  return deleted;
}

async function persistOpenCodeRouterDiscordIdentity(identity: {
  id: string;
  token: string;
  enabled: boolean;
  directory?: string;
}): Promise<void> {
  const configPath = resolveOpenCodeRouterConfigPath();
  const current = await readOpenCodeRouterConfigFile(configPath);
  const channels = ensurePlainObject(current.channels);
  const discord = ensurePlainObject(channels.discord);

  const id = normalizeOpenCodeRouterIdentityId(identity.id);
  const token = identity.token.trim();
  const directory = typeof identity.directory === "string" ? identity.directory.trim() : "";
  if (!token) {
    throw new ApiError(400, "token_required", "Discord token is required");
  }

  const botsRaw = (discord as any).bots;
  const bots = Array.isArray(botsRaw) ? (botsRaw as unknown[]) : [];
  const nextBots: Array<Record<string, unknown>> = [];
  let found = false;
  for (const entry of bots) {
    if (!entry || typeof entry !== "object" || Array.isArray(entry)) continue;
    const record = entry as Record<string, unknown>;
    const entryId = normalizeOpenCodeRouterIdentityId(record.id);
    if (entryId !== id) {
      nextBots.push(record);
      continue;
    }
    found = true;
    const prevDir = typeof record.directory === "string" ? record.directory.trim() : "";
    const nextDir = directory || prevDir;
    nextBots.push({ id, token, enabled: identity.enabled, ...(nextDir ? { directory: nextDir } : {}) });
  }
  if (!found) {
    nextBots.push({ id, token, enabled: identity.enabled, ...(directory ? { directory } : {}) });
  }

  const next: OpenCodeRouterConfigFile = {
    ...current,
    channels: {
      ...channels,
      discord: {
        ...discord,
        enabled: true,
        bots: nextBots,
      },
    },
  };
  await writeOpenCodeRouterConfigFile(configPath, next);
}

async function deleteOpenCodeRouterDiscordIdentity(idRaw: string): Promise<boolean> {
  const id = normalizeOpenCodeRouterIdentityId(idRaw);
  const configPath = resolveOpenCodeRouterConfigPath();
  const current = await readOpenCodeRouterConfigFile(configPath);
  const channels = ensurePlainObject(current.channels);
  const discord = ensurePlainObject(channels.discord);

  const botsRaw = (discord as any).bots;
  const bots = Array.isArray(botsRaw) ? (botsRaw as unknown[]) : [];
  const nextBots: Array<Record<string, unknown>> = [];
  let deleted = false;
  for (const entry of bots) {
    if (!entry || typeof entry !== "object" || Array.isArray(entry)) continue;
    const record = entry as Record<string, unknown>;
    const entryId = normalizeOpenCodeRouterIdentityId(record.id);
    if (entryId === id) {
      deleted = true;
      continue;
    }
    nextBots.push(record);
  }

  const next: OpenCodeRouterConfigFile = {
    ...current,
    channels: {
      ...channels,
      discord: {
        ...discord,
        bots: nextBots,
      },
    },
  };
  await writeOpenCodeRouterConfigFile(configPath, next);
  return deleted;
}

async function persistOpenCodeRouterMatrixIdentity(identity: {
  id: string;
  homeserverUrl: string;
  accessToken: string;
  userId?: string;
  enabled: boolean;
  directory?: string;
}): Promise<void> {
  const configPath = resolveOpenCodeRouterConfigPath();
  const current = await readOpenCodeRouterConfigFile(configPath);
  const channels = ensurePlainObject(current.channels);
  const matrix = ensurePlainObject(channels.matrix);

  const id = normalizeOpenCodeRouterIdentityId(identity.id);
  const homeserverUrl = identity.homeserverUrl.trim();
  const accessToken = identity.accessToken.trim();
  const userId = typeof identity.userId === "string" ? identity.userId.trim() : "";
  const directory = typeof identity.directory === "string" ? identity.directory.trim() : "";
  if (!homeserverUrl || !accessToken) {
    throw new ApiError(400, "token_required", "Matrix homeserverUrl and accessToken are required");
  }

  const accountsRaw = (matrix as any).accounts;
  const accounts = Array.isArray(accountsRaw) ? (accountsRaw as unknown[]) : [];
  const nextAccounts: Array<Record<string, unknown>> = [];
  let found = false;
  for (const entry of accounts) {
    if (!entry || typeof entry !== "object" || Array.isArray(entry)) continue;
    const record = entry as Record<string, unknown>;
    const entryId = normalizeOpenCodeRouterIdentityId(record.id);
    if (entryId !== id) {
      nextAccounts.push(record);
      continue;
    }
    found = true;
    const prevUserId = typeof record.userId === "string" ? record.userId.trim() : "";
    const prevDir = typeof record.directory === "string" ? record.directory.trim() : "";
    const nextUserId = userId || prevUserId;
    const nextDir = directory || prevDir;
    nextAccounts.push({
      id,
      homeserverUrl,
      accessToken,
      ...(nextUserId ? { userId: nextUserId } : {}),
      enabled: identity.enabled,
      ...(nextDir ? { directory: nextDir } : {}),
    });
  }
  if (!found) {
    nextAccounts.push({
      id,
      homeserverUrl,
      accessToken,
      ...(userId ? { userId } : {}),
      enabled: identity.enabled,
      ...(directory ? { directory } : {}),
    });
  }

  const next: OpenCodeRouterConfigFile = {
    ...current,
    channels: {
      ...channels,
      matrix: {
        ...matrix,
        enabled: true,
        accounts: nextAccounts,
      },
    },
  };
  await writeOpenCodeRouterConfigFile(configPath, next);
}

async function deleteOpenCodeRouterMatrixIdentity(idRaw: string): Promise<boolean> {
  const id = normalizeOpenCodeRouterIdentityId(idRaw);
  const configPath = resolveOpenCodeRouterConfigPath();
  const current = await readOpenCodeRouterConfigFile(configPath);
  const channels = ensurePlainObject(current.channels);
  const matrix = ensurePlainObject(channels.matrix);

  const accountsRaw = (matrix as any).accounts;
  const accounts = Array.isArray(accountsRaw) ? (accountsRaw as unknown[]) : [];
  const nextAccounts: Array<Record<string, unknown>> = [];
  let deleted = false;
  for (const entry of accounts) {
    if (!entry || typeof entry !== "object" || Array.isArray(entry)) continue;
    const record = entry as Record<string, unknown>;
    const entryId = normalizeOpenCodeRouterIdentityId(record.id);
    if (entryId === id) {
      deleted = true;
      continue;
    }
    nextAccounts.push(record);
  }

  const next: OpenCodeRouterConfigFile = {
    ...current,
    channels: {
      ...channels,
      matrix: {
        ...matrix,
        accounts: nextAccounts,
      },
    },
  };
  await writeOpenCodeRouterConfigFile(configPath, next);
  return deleted;
}

async function persistOpenCodeRouterEmailIdentity(identity: {
  id: string;
  smtpHost: string;
  smtpPort: number;
  smtpSecure?: boolean;
  smtpUser: string;
  smtpPass: string;
  fromAddress: string;
  imapHost?: string;
  imapPort?: number;
  imapSecure?: boolean;
  imapUser?: string;
  imapPass?: string;
  enabled: boolean;
  directory?: string;
}): Promise<void> {
  const configPath = resolveOpenCodeRouterConfigPath();
  const current = await readOpenCodeRouterConfigFile(configPath);
  const channels = ensurePlainObject(current.channels);
  const email = ensurePlainObject(channels.email);

  const id = normalizeOpenCodeRouterIdentityId(identity.id);
  const smtpHost = identity.smtpHost.trim();
  const smtpPort = Math.trunc(Number(identity.smtpPort ?? 0));
  const smtpUser = identity.smtpUser.trim();
  const smtpPass = identity.smtpPass.trim();
  const fromAddress = identity.fromAddress.trim();
  const imapHost = typeof identity.imapHost === "string" ? identity.imapHost.trim() : "";
  const imapPort = identity.imapPort === undefined ? undefined : Math.trunc(Number(identity.imapPort));
  const imapUser = typeof identity.imapUser === "string" ? identity.imapUser.trim() : "";
  const imapPass = typeof identity.imapPass === "string" ? identity.imapPass.trim() : "";
  const directory = typeof identity.directory === "string" ? identity.directory.trim() : "";
  if (!smtpHost || !smtpPort || !smtpUser || !smtpPass || !fromAddress) {
    throw new ApiError(400, "token_required", "Email smtpHost, smtpPort, smtpUser, smtpPass and fromAddress are required");
  }

  const accountsRaw = (email as any).accounts;
  const accounts = Array.isArray(accountsRaw) ? (accountsRaw as unknown[]) : [];
  const nextAccounts: Array<Record<string, unknown>> = [];
  let found = false;
  for (const entry of accounts) {
    if (!entry || typeof entry !== "object" || Array.isArray(entry)) continue;
    const record = entry as Record<string, unknown>;
    const entryId = normalizeOpenCodeRouterIdentityId(record.id);
    if (entryId !== id) {
      nextAccounts.push(record);
      continue;
    }
    found = true;
    const prevDir = typeof record.directory === "string" ? record.directory.trim() : "";
    const nextDir = directory || prevDir;
    nextAccounts.push({
      id,
      smtpHost,
      smtpPort,
      smtpSecure: identity.smtpSecure === true,
      smtpUser,
      smtpPass,
      fromAddress,
      ...(imapHost ? { imapHost } : {}),
      ...(imapPort ? { imapPort } : {}),
      ...(imapHost ? { imapSecure: identity.imapSecure === true } : {}),
      ...(imapUser ? { imapUser } : {}),
      ...(imapPass ? { imapPass } : {}),
      enabled: identity.enabled,
      ...(nextDir ? { directory: nextDir } : {}),
    });
  }
  if (!found) {
    nextAccounts.push({
      id,
      smtpHost,
      smtpPort,
      smtpSecure: identity.smtpSecure === true,
      smtpUser,
      smtpPass,
      fromAddress,
      ...(imapHost ? { imapHost } : {}),
      ...(imapPort ? { imapPort } : {}),
      ...(imapHost ? { imapSecure: identity.imapSecure === true } : {}),
      ...(imapUser ? { imapUser } : {}),
      ...(imapPass ? { imapPass } : {}),
      enabled: identity.enabled,
      ...(directory ? { directory } : {}),
    });
  }

  const next: OpenCodeRouterConfigFile = {
    ...current,
    channels: {
      ...channels,
      email: {
        ...email,
        enabled: true,
        accounts: nextAccounts,
      },
    },
  };
  await writeOpenCodeRouterConfigFile(configPath, next);
}

async function deleteOpenCodeRouterEmailIdentity(idRaw: string): Promise<boolean> {
  const id = normalizeOpenCodeRouterIdentityId(idRaw);
  const configPath = resolveOpenCodeRouterConfigPath();
  const current = await readOpenCodeRouterConfigFile(configPath);
  const channels = ensurePlainObject(current.channels);
  const email = ensurePlainObject(channels.email);

  const accountsRaw = (email as any).accounts;
  const accounts = Array.isArray(accountsRaw) ? (accountsRaw as unknown[]) : [];
  const nextAccounts: Array<Record<string, unknown>> = [];
  let deleted = false;
  for (const entry of accounts) {
    if (!entry || typeof entry !== "object" || Array.isArray(entry)) continue;
    const record = entry as Record<string, unknown>;
    const entryId = normalizeOpenCodeRouterIdentityId(record.id);
    if (entryId === id) {
      deleted = true;
      continue;
    }
    nextAccounts.push(record);
  }

  const next: OpenCodeRouterConfigFile = {
    ...current,
    channels: {
      ...channels,
      email: {
        ...email,
        accounts: nextAccounts,
      },
    },
  };
  await writeOpenCodeRouterConfigFile(configPath, next);
  return deleted;
}

async function persistOpenCodeRouterWebhooksIdentity(identity: {
  id: string;
  endpointUrl: string;
  authHeader?: string;
  enabled: boolean;
  directory?: string;
}): Promise<void> {
  const configPath = resolveOpenCodeRouterConfigPath();
  const current = await readOpenCodeRouterConfigFile(configPath);
  const channels = ensurePlainObject(current.channels);
  const webhooks = ensurePlainObject(channels.webhooks);

  const id = normalizeOpenCodeRouterIdentityId(identity.id);
  const endpointUrl = identity.endpointUrl.trim();
  const authHeader = typeof identity.authHeader === "string" ? identity.authHeader.trim() : "";
  const directory = typeof identity.directory === "string" ? identity.directory.trim() : "";
  if (!endpointUrl) {
    throw new ApiError(400, "token_required", "Webhooks endpointUrl is required");
  }

  const accountsRaw = (webhooks as any).accounts;
  const accounts = Array.isArray(accountsRaw) ? (accountsRaw as unknown[]) : [];
  const nextAccounts: Array<Record<string, unknown>> = [];
  let found = false;
  for (const entry of accounts) {
    if (!entry || typeof entry !== "object" || Array.isArray(entry)) continue;
    const record = entry as Record<string, unknown>;
    const entryId = normalizeOpenCodeRouterIdentityId(record.id);
    if (entryId !== id) {
      nextAccounts.push(record);
      continue;
    }
    found = true;
    const prevDir = typeof record.directory === "string" ? record.directory.trim() : "";
    const nextDir = directory || prevDir;
    nextAccounts.push({
      id,
      endpointUrl,
      ...(authHeader ? { authHeader } : {}),
      enabled: identity.enabled,
      ...(nextDir ? { directory: nextDir } : {}),
    });
  }
  if (!found) {
    nextAccounts.push({
      id,
      endpointUrl,
      ...(authHeader ? { authHeader } : {}),
      enabled: identity.enabled,
      ...(directory ? { directory } : {}),
    });
  }

  const next: OpenCodeRouterConfigFile = {
    ...current,
    channels: {
      ...channels,
      webhooks: {
        ...webhooks,
        enabled: true,
        accounts: nextAccounts,
      },
    },
  };
  await writeOpenCodeRouterConfigFile(configPath, next);
}

async function deleteOpenCodeRouterWebhooksIdentity(idRaw: string): Promise<boolean> {
  const id = normalizeOpenCodeRouterIdentityId(idRaw);
  const configPath = resolveOpenCodeRouterConfigPath();
  const current = await readOpenCodeRouterConfigFile(configPath);
  const channels = ensurePlainObject(current.channels);
  const webhooks = ensurePlainObject(channels.webhooks);

  const accountsRaw = (webhooks as any).accounts;
  const accounts = Array.isArray(accountsRaw) ? (accountsRaw as unknown[]) : [];
  const nextAccounts: Array<Record<string, unknown>> = [];
  let deleted = false;
  for (const entry of accounts) {
    if (!entry || typeof entry !== "object" || Array.isArray(entry)) continue;
    const record = entry as Record<string, unknown>;
    const entryId = normalizeOpenCodeRouterIdentityId(record.id);
    if (entryId === id) {
      deleted = true;
      continue;
    }
    nextAccounts.push(record);
  }

  const next: OpenCodeRouterConfigFile = {
    ...current,
    channels: {
      ...channels,
      webhooks: {
        ...webhooks,
        accounts: nextAccounts,
      },
    },
  };
  await writeOpenCodeRouterConfigFile(configPath, next);
  return deleted;
}

async function persistOpenCodeRouterSignalIdentity(identity: {
  id: string;
  endpointUrl: string;
  number: string;
  authToken?: string;
  enabled: boolean;
  directory?: string;
}): Promise<void> {
  const configPath = resolveOpenCodeRouterConfigPath();
  const current = await readOpenCodeRouterConfigFile(configPath);
  const channels = ensurePlainObject(current.channels);
  const signal = ensurePlainObject(channels.signal);

  const id = normalizeOpenCodeRouterIdentityId(identity.id);
  const endpointUrl = identity.endpointUrl.trim();
  const number = identity.number.trim();
  const authToken = typeof identity.authToken === "string" ? identity.authToken.trim() : "";
  const directory = typeof identity.directory === "string" ? identity.directory.trim() : "";
  if (!endpointUrl || !number) {
    throw new ApiError(400, "token_required", "Signal endpointUrl and number are required");
  }

  const accountsRaw = (signal as any).accounts;
  const accounts = Array.isArray(accountsRaw) ? (accountsRaw as unknown[]) : [];
  const nextAccounts: Array<Record<string, unknown>> = [];
  let found = false;
  for (const entry of accounts) {
    if (!entry || typeof entry !== "object" || Array.isArray(entry)) continue;
    const record = entry as Record<string, unknown>;
    const entryId = normalizeOpenCodeRouterIdentityId(record.id);
    if (entryId !== id) {
      nextAccounts.push(record);
      continue;
    }
    found = true;
    const prevDir = typeof record.directory === "string" ? record.directory.trim() : "";
    const nextDir = directory || prevDir;
    nextAccounts.push({
      id,
      endpointUrl,
      number,
      ...(authToken ? { authToken } : {}),
      enabled: identity.enabled,
      ...(nextDir ? { directory: nextDir } : {}),
    });
  }
  if (!found) {
    nextAccounts.push({
      id,
      endpointUrl,
      number,
      ...(authToken ? { authToken } : {}),
      enabled: identity.enabled,
      ...(directory ? { directory } : {}),
    });
  }

  const next: OpenCodeRouterConfigFile = {
    ...current,
    channels: {
      ...channels,
      signal: {
        ...signal,
        enabled: true,
        accounts: nextAccounts,
      },
    },
  };
  await writeOpenCodeRouterConfigFile(configPath, next);
}

async function deleteOpenCodeRouterSignalIdentity(idRaw: string): Promise<boolean> {
  const id = normalizeOpenCodeRouterIdentityId(idRaw);
  const configPath = resolveOpenCodeRouterConfigPath();
  const current = await readOpenCodeRouterConfigFile(configPath);
  const channels = ensurePlainObject(current.channels);
  const signal = ensurePlainObject(channels.signal);

  const accountsRaw = (signal as any).accounts;
  const accounts = Array.isArray(accountsRaw) ? (accountsRaw as unknown[]) : [];
  const nextAccounts: Array<Record<string, unknown>> = [];
  let deleted = false;
  for (const entry of accounts) {
    if (!entry || typeof entry !== "object" || Array.isArray(entry)) continue;
    const record = entry as Record<string, unknown>;
    const entryId = normalizeOpenCodeRouterIdentityId(record.id);
    if (entryId === id) {
      deleted = true;
      continue;
    }
    nextAccounts.push(record);
  }

  const next: OpenCodeRouterConfigFile = {
    ...current,
    channels: {
      ...channels,
      signal: {
        ...signal,
        accounts: nextAccounts,
      },
    },
  };
  await writeOpenCodeRouterConfigFile(configPath, next);
  return deleted;
}

async function persistOpenCodeRouterTeamsIdentity(identity: {
  id: string;
  webhookUrl: string;
  enabled: boolean;
  directory?: string;
}): Promise<void> {
  const configPath = resolveOpenCodeRouterConfigPath();
  const current = await readOpenCodeRouterConfigFile(configPath);
  const channels = ensurePlainObject(current.channels);
  const teams = ensurePlainObject(channels.teams);

  const id = normalizeOpenCodeRouterIdentityId(identity.id);
  const webhookUrl = identity.webhookUrl.trim();
  const directory = typeof identity.directory === "string" ? identity.directory.trim() : "";
  if (!webhookUrl) {
    throw new ApiError(400, "token_required", "Teams webhookUrl is required");
  }

  const accountsRaw = (teams as any).accounts;
  const accounts = Array.isArray(accountsRaw) ? (accountsRaw as unknown[]) : [];
  const nextAccounts: Array<Record<string, unknown>> = [];
  let found = false;
  for (const entry of accounts) {
    if (!entry || typeof entry !== "object" || Array.isArray(entry)) continue;
    const record = entry as Record<string, unknown>;
    const entryId = normalizeOpenCodeRouterIdentityId(record.id);
    if (entryId !== id) {
      nextAccounts.push(record);
      continue;
    }
    found = true;
    const prevDir = typeof record.directory === "string" ? record.directory.trim() : "";
    const nextDir = directory || prevDir;
    nextAccounts.push({
      id,
      webhookUrl,
      enabled: identity.enabled,
      ...(nextDir ? { directory: nextDir } : {}),
    });
  }
  if (!found) {
    nextAccounts.push({
      id,
      webhookUrl,
      enabled: identity.enabled,
      ...(directory ? { directory } : {}),
    });
  }

  const next: OpenCodeRouterConfigFile = {
    ...current,
    channels: {
      ...channels,
      teams: {
        ...teams,
        enabled: true,
        accounts: nextAccounts,
      },
    },
  };
  await writeOpenCodeRouterConfigFile(configPath, next);
}

async function deleteOpenCodeRouterTeamsIdentity(idRaw: string): Promise<boolean> {
  const id = normalizeOpenCodeRouterIdentityId(idRaw);
  const configPath = resolveOpenCodeRouterConfigPath();
  const current = await readOpenCodeRouterConfigFile(configPath);
  const channels = ensurePlainObject(current.channels);
  const teams = ensurePlainObject(channels.teams);

  const accountsRaw = (teams as any).accounts;
  const accounts = Array.isArray(accountsRaw) ? (accountsRaw as unknown[]) : [];
  const nextAccounts: Array<Record<string, unknown>> = [];
  let deleted = false;
  for (const entry of accounts) {
    if (!entry || typeof entry !== "object" || Array.isArray(entry)) continue;
    const record = entry as Record<string, unknown>;
    const entryId = normalizeOpenCodeRouterIdentityId(record.id);
    if (entryId === id) {
      deleted = true;
      continue;
    }
    nextAccounts.push(record);
  }

  const next: OpenCodeRouterConfigFile = {
    ...current,
    channels: {
      ...channels,
      teams: {
        ...teams,
        accounts: nextAccounts,
      },
    },
  };
  await writeOpenCodeRouterConfigFile(configPath, next);
  return deleted;
}

async function persistOpenCodeRouterMattermostIdentity(identity: {
  id: string;
  webhookUrl: string;
  enabled: boolean;
  directory?: string;
}): Promise<void> {
  const configPath = resolveOpenCodeRouterConfigPath();
  const current = await readOpenCodeRouterConfigFile(configPath);
  const channels = ensurePlainObject(current.channels);
  const mattermost = ensurePlainObject(channels.mattermost);

  const id = normalizeOpenCodeRouterIdentityId(identity.id);
  const webhookUrl = identity.webhookUrl.trim();
  const directory = typeof identity.directory === "string" ? identity.directory.trim() : "";
  if (!webhookUrl) {
    throw new ApiError(400, "token_required", "Mattermost webhookUrl is required");
  }

  const accountsRaw = (mattermost as any).accounts;
  const accounts = Array.isArray(accountsRaw) ? (accountsRaw as unknown[]) : [];
  const nextAccounts: Array<Record<string, unknown>> = [];
  let found = false;
  for (const entry of accounts) {
    if (!entry || typeof entry !== "object" || Array.isArray(entry)) continue;
    const record = entry as Record<string, unknown>;
    const entryId = normalizeOpenCodeRouterIdentityId(record.id);
    if (entryId !== id) {
      nextAccounts.push(record);
      continue;
    }
    found = true;
    const prevDir = typeof record.directory === "string" ? record.directory.trim() : "";
    const nextDir = directory || prevDir;
    nextAccounts.push({
      id,
      webhookUrl,
      enabled: identity.enabled,
      ...(nextDir ? { directory: nextDir } : {}),
    });
  }
  if (!found) {
    nextAccounts.push({
      id,
      webhookUrl,
      enabled: identity.enabled,
      ...(directory ? { directory } : {}),
    });
  }

  const next: OpenCodeRouterConfigFile = {
    ...current,
    channels: {
      ...channels,
      mattermost: {
        ...mattermost,
        enabled: true,
        accounts: nextAccounts,
      },
    },
  };
  await writeOpenCodeRouterConfigFile(configPath, next);
}

async function deleteOpenCodeRouterMattermostIdentity(idRaw: string): Promise<boolean> {
  const id = normalizeOpenCodeRouterIdentityId(idRaw);
  const configPath = resolveOpenCodeRouterConfigPath();
  const current = await readOpenCodeRouterConfigFile(configPath);
  const channels = ensurePlainObject(current.channels);
  const mattermost = ensurePlainObject(channels.mattermost);

  const accountsRaw = (mattermost as any).accounts;
  const accounts = Array.isArray(accountsRaw) ? (accountsRaw as unknown[]) : [];
  const nextAccounts: Array<Record<string, unknown>> = [];
  let deleted = false;
  for (const entry of accounts) {
    if (!entry || typeof entry !== "object" || Array.isArray(entry)) continue;
    const record = entry as Record<string, unknown>;
    const entryId = normalizeOpenCodeRouterIdentityId(record.id);
    if (entryId === id) {
      deleted = true;
      continue;
    }
    nextAccounts.push(record);
  }

  const next: OpenCodeRouterConfigFile = {
    ...current,
    channels: {
      ...channels,
      mattermost: {
        ...mattermost,
        accounts: nextAccounts,
      },
    },
  };
  await writeOpenCodeRouterConfigFile(configPath, next);
  return deleted;
}

async function persistOpenCodeRouterGoogleChatIdentity(identity: {
  id: string;
  webhookUrl: string;
  enabled: boolean;
  directory?: string;
}): Promise<void> {
  const configPath = resolveOpenCodeRouterConfigPath();
  const current = await readOpenCodeRouterConfigFile(configPath);
  const channels = ensurePlainObject(current.channels);
  const googlechat = ensurePlainObject(channels.googlechat);

  const id = normalizeOpenCodeRouterIdentityId(identity.id);
  const webhookUrl = identity.webhookUrl.trim();
  const directory = typeof identity.directory === "string" ? identity.directory.trim() : "";
  if (!webhookUrl) {
    throw new ApiError(400, "token_required", "Google Chat webhookUrl is required");
  }

  const accountsRaw = (googlechat as any).accounts;
  const accounts = Array.isArray(accountsRaw) ? (accountsRaw as unknown[]) : [];
  const nextAccounts: Array<Record<string, unknown>> = [];
  let found = false;
  for (const entry of accounts) {
    if (!entry || typeof entry !== "object" || Array.isArray(entry)) continue;
    const record = entry as Record<string, unknown>;
    const entryId = normalizeOpenCodeRouterIdentityId(record.id);
    if (entryId !== id) {
      nextAccounts.push(record);
      continue;
    }
    found = true;
    const prevDir = typeof record.directory === "string" ? record.directory.trim() : "";
    const nextDir = directory || prevDir;
    nextAccounts.push({
      id,
      webhookUrl,
      enabled: identity.enabled,
      ...(nextDir ? { directory: nextDir } : {}),
    });
  }
  if (!found) {
    nextAccounts.push({
      id,
      webhookUrl,
      enabled: identity.enabled,
      ...(directory ? { directory } : {}),
    });
  }

  const next: OpenCodeRouterConfigFile = {
    ...current,
    channels: {
      ...channels,
      googlechat: {
        ...googlechat,
        enabled: true,
        accounts: nextAccounts,
      },
    },
  };
  await writeOpenCodeRouterConfigFile(configPath, next);
}

async function deleteOpenCodeRouterGoogleChatIdentity(idRaw: string): Promise<boolean> {
  const id = normalizeOpenCodeRouterIdentityId(idRaw);
  const configPath = resolveOpenCodeRouterConfigPath();
  const current = await readOpenCodeRouterConfigFile(configPath);
  const channels = ensurePlainObject(current.channels);
  const googlechat = ensurePlainObject(channels.googlechat);

  const accountsRaw = (googlechat as any).accounts;
  const accounts = Array.isArray(accountsRaw) ? (accountsRaw as unknown[]) : [];
  const nextAccounts: Array<Record<string, unknown>> = [];
  let deleted = false;
  for (const entry of accounts) {
    if (!entry || typeof entry !== "object" || Array.isArray(entry)) continue;
    const record = entry as Record<string, unknown>;
    const entryId = normalizeOpenCodeRouterIdentityId(record.id);
    if (entryId === id) {
      deleted = true;
      continue;
    }
    nextAccounts.push(record);
  }

  const next: OpenCodeRouterConfigFile = {
    ...current,
    channels: {
      ...channels,
      googlechat: {
        ...googlechat,
        accounts: nextAccounts,
      },
    },
  };
  await writeOpenCodeRouterConfigFile(configPath, next);
  return deleted;
}

async function persistOpenCodeRouterWebexIdentity(identity: {
  id: string;
  webhookUrl: string;
  enabled: boolean;
  directory?: string;
}): Promise<void> {
  const configPath = resolveOpenCodeRouterConfigPath();
  const current = await readOpenCodeRouterConfigFile(configPath);
  const channels = ensurePlainObject(current.channels);
  const webex = ensurePlainObject(channels.webex);

  const id = normalizeOpenCodeRouterIdentityId(identity.id);
  const webhookUrl = identity.webhookUrl.trim();
  const directory = typeof identity.directory === "string" ? identity.directory.trim() : "";
  if (!webhookUrl) {
    throw new ApiError(400, "token_required", "Webex webhookUrl is required");
  }
  const accountsRaw = (webex as any).accounts;
  const accounts = Array.isArray(accountsRaw) ? (accountsRaw as unknown[]) : [];
  const nextAccounts: Array<Record<string, unknown>> = [];
  let found = false;
  for (const entry of accounts) {
    if (!entry || typeof entry !== "object" || Array.isArray(entry)) continue;
    const record = entry as Record<string, unknown>;
    const entryId = normalizeOpenCodeRouterIdentityId(record.id);
    if (entryId !== id) {
      nextAccounts.push(record);
      continue;
    }
    found = true;
    const prevDir = typeof record.directory === "string" ? record.directory.trim() : "";
    const nextDir = directory || prevDir;
    nextAccounts.push({ id, webhookUrl, enabled: identity.enabled, ...(nextDir ? { directory: nextDir } : {}) });
  }
  if (!found) {
    nextAccounts.push({ id, webhookUrl, enabled: identity.enabled, ...(directory ? { directory } : {}) });
  }
  const next: OpenCodeRouterConfigFile = {
    ...current,
    channels: {
      ...channels,
      webex: {
        ...webex,
        enabled: true,
        accounts: nextAccounts,
      },
    },
  };
  await writeOpenCodeRouterConfigFile(configPath, next);
}

async function deleteOpenCodeRouterWebexIdentity(idRaw: string): Promise<boolean> {
  const id = normalizeOpenCodeRouterIdentityId(idRaw);
  const configPath = resolveOpenCodeRouterConfigPath();
  const current = await readOpenCodeRouterConfigFile(configPath);
  const channels = ensurePlainObject(current.channels);
  const webex = ensurePlainObject(channels.webex);
  const accountsRaw = (webex as any).accounts;
  const accounts = Array.isArray(accountsRaw) ? (accountsRaw as unknown[]) : [];
  const nextAccounts: Array<Record<string, unknown>> = [];
  let deleted = false;
  for (const entry of accounts) {
    if (!entry || typeof entry !== "object" || Array.isArray(entry)) continue;
    const record = entry as Record<string, unknown>;
    const entryId = normalizeOpenCodeRouterIdentityId(record.id);
    if (entryId === id) {
      deleted = true;
      continue;
    }
    nextAccounts.push(record);
  }
  const next: OpenCodeRouterConfigFile = {
    ...current,
    channels: {
      ...channels,
      webex: {
        ...webex,
        accounts: nextAccounts,
      },
    },
  };
  await writeOpenCodeRouterConfigFile(configPath, next);
  return deleted;
}

async function persistOpenCodeRouterFeishuIdentity(identity: {
  id: string;
  webhookUrl: string;
  enabled: boolean;
  directory?: string;
}): Promise<void> {
  const configPath = resolveOpenCodeRouterConfigPath();
  const current = await readOpenCodeRouterConfigFile(configPath);
  const channels = ensurePlainObject(current.channels);
  const feishu = ensurePlainObject(channels.feishu);

  const id = normalizeOpenCodeRouterIdentityId(identity.id);
  const webhookUrl = identity.webhookUrl.trim();
  const directory = typeof identity.directory === "string" ? identity.directory.trim() : "";
  if (!webhookUrl) {
    throw new ApiError(400, "token_required", "Feishu webhookUrl is required");
  }
  const accountsRaw = (feishu as any).accounts;
  const accounts = Array.isArray(accountsRaw) ? (accountsRaw as unknown[]) : [];
  const nextAccounts: Array<Record<string, unknown>> = [];
  let found = false;
  for (const entry of accounts) {
    if (!entry || typeof entry !== "object" || Array.isArray(entry)) continue;
    const record = entry as Record<string, unknown>;
    const entryId = normalizeOpenCodeRouterIdentityId(record.id);
    if (entryId !== id) {
      nextAccounts.push(record);
      continue;
    }
    found = true;
    const prevDir = typeof record.directory === "string" ? record.directory.trim() : "";
    const nextDir = directory || prevDir;
    nextAccounts.push({ id, webhookUrl, enabled: identity.enabled, ...(nextDir ? { directory: nextDir } : {}) });
  }
  if (!found) {
    nextAccounts.push({ id, webhookUrl, enabled: identity.enabled, ...(directory ? { directory } : {}) });
  }
  const next: OpenCodeRouterConfigFile = {
    ...current,
    channels: {
      ...channels,
      feishu: {
        ...feishu,
        enabled: true,
        accounts: nextAccounts,
      },
    },
  };
  await writeOpenCodeRouterConfigFile(configPath, next);
}

async function deleteOpenCodeRouterFeishuIdentity(idRaw: string): Promise<boolean> {
  const id = normalizeOpenCodeRouterIdentityId(idRaw);
  const configPath = resolveOpenCodeRouterConfigPath();
  const current = await readOpenCodeRouterConfigFile(configPath);
  const channels = ensurePlainObject(current.channels);
  const feishu = ensurePlainObject(channels.feishu);
  const accountsRaw = (feishu as any).accounts;
  const accounts = Array.isArray(accountsRaw) ? (accountsRaw as unknown[]) : [];
  const nextAccounts: Array<Record<string, unknown>> = [];
  let deleted = false;
  for (const entry of accounts) {
    if (!entry || typeof entry !== "object" || Array.isArray(entry)) continue;
    const record = entry as Record<string, unknown>;
    const entryId = normalizeOpenCodeRouterIdentityId(record.id);
    if (entryId === id) {
      deleted = true;
      continue;
    }
    nextAccounts.push(record);
  }
  const next: OpenCodeRouterConfigFile = {
    ...current,
    channels: {
      ...channels,
      feishu: {
        ...feishu,
        accounts: nextAccounts,
      },
    },
  };
  await writeOpenCodeRouterConfigFile(configPath, next);
  return deleted;
}

async function persistOpenCodeRouterZulipIdentity(identity: {
  id: string;
  webhookUrl: string;
  enabled: boolean;
  directory?: string;
}): Promise<void> {
  const configPath = resolveOpenCodeRouterConfigPath();
  const current = await readOpenCodeRouterConfigFile(configPath);
  const channels = ensurePlainObject(current.channels);
  const zulip = ensurePlainObject(channels.zulip);

  const id = normalizeOpenCodeRouterIdentityId(identity.id);
  const webhookUrl = identity.webhookUrl.trim();
  const directory = typeof identity.directory === "string" ? identity.directory.trim() : "";
  if (!webhookUrl) {
    throw new ApiError(400, "token_required", "Zulip webhookUrl is required");
  }
  const accountsRaw = (zulip as any).accounts;
  const accounts = Array.isArray(accountsRaw) ? (accountsRaw as unknown[]) : [];
  const nextAccounts: Array<Record<string, unknown>> = [];
  let found = false;
  for (const entry of accounts) {
    if (!entry || typeof entry !== "object" || Array.isArray(entry)) continue;
    const record = entry as Record<string, unknown>;
    const entryId = normalizeOpenCodeRouterIdentityId(record.id);
    if (entryId !== id) {
      nextAccounts.push(record);
      continue;
    }
    found = true;
    const prevDir = typeof record.directory === "string" ? record.directory.trim() : "";
    const nextDir = directory || prevDir;
    nextAccounts.push({ id, webhookUrl, enabled: identity.enabled, ...(nextDir ? { directory: nextDir } : {}) });
  }
  if (!found) {
    nextAccounts.push({ id, webhookUrl, enabled: identity.enabled, ...(directory ? { directory } : {}) });
  }
  const next: OpenCodeRouterConfigFile = {
    ...current,
    channels: {
      ...channels,
      zulip: {
        ...zulip,
        enabled: true,
        accounts: nextAccounts,
      },
    },
  };
  await writeOpenCodeRouterConfigFile(configPath, next);
}

async function deleteOpenCodeRouterZulipIdentity(idRaw: string): Promise<boolean> {
  const id = normalizeOpenCodeRouterIdentityId(idRaw);
  const configPath = resolveOpenCodeRouterConfigPath();
  const current = await readOpenCodeRouterConfigFile(configPath);
  const channels = ensurePlainObject(current.channels);
  const zulip = ensurePlainObject(channels.zulip);
  const accountsRaw = (zulip as any).accounts;
  const accounts = Array.isArray(accountsRaw) ? (accountsRaw as unknown[]) : [];
  const nextAccounts: Array<Record<string, unknown>> = [];
  let deleted = false;
  for (const entry of accounts) {
    if (!entry || typeof entry !== "object" || Array.isArray(entry)) continue;
    const record = entry as Record<string, unknown>;
    const entryId = normalizeOpenCodeRouterIdentityId(record.id);
    if (entryId === id) {
      deleted = true;
      continue;
    }
    nextAccounts.push(record);
  }
  const next: OpenCodeRouterConfigFile = {
    ...current,
    channels: {
      ...channels,
      zulip: {
        ...zulip,
        accounts: nextAccounts,
      },
    },
  };
  await writeOpenCodeRouterConfigFile(configPath, next);
  return deleted;
}

async function persistOpenCodeRouterLineIdentity(identity: {
  id: string;
  webhookUrl: string;
  enabled: boolean;
  directory?: string;
}): Promise<void> {
  const configPath = resolveOpenCodeRouterConfigPath();
  const current = await readOpenCodeRouterConfigFile(configPath);
  const channels = ensurePlainObject(current.channels);
  const line = ensurePlainObject(channels.line);

  const id = normalizeOpenCodeRouterIdentityId(identity.id);
  const webhookUrl = identity.webhookUrl.trim();
  const directory = typeof identity.directory === "string" ? identity.directory.trim() : "";
  if (!webhookUrl) {
    throw new ApiError(400, "token_required", "LINE webhookUrl is required");
  }
  const accountsRaw = (line as any).accounts;
  const accounts = Array.isArray(accountsRaw) ? (accountsRaw as unknown[]) : [];
  const nextAccounts: Array<Record<string, unknown>> = [];
  let found = false;
  for (const entry of accounts) {
    if (!entry || typeof entry !== "object" || Array.isArray(entry)) continue;
    const record = entry as Record<string, unknown>;
    const entryId = normalizeOpenCodeRouterIdentityId(record.id);
    if (entryId !== id) {
      nextAccounts.push(record);
      continue;
    }
    found = true;
    const prevDir = typeof record.directory === "string" ? record.directory.trim() : "";
    const nextDir = directory || prevDir;
    nextAccounts.push({ id, webhookUrl, enabled: identity.enabled, ...(nextDir ? { directory: nextDir } : {}) });
  }
  if (!found) {
    nextAccounts.push({ id, webhookUrl, enabled: identity.enabled, ...(directory ? { directory } : {}) });
  }
  const next: OpenCodeRouterConfigFile = {
    ...current,
    channels: {
      ...channels,
      line: {
        ...line,
        enabled: true,
        accounts: nextAccounts,
      },
    },
  };
  await writeOpenCodeRouterConfigFile(configPath, next);
}

async function deleteOpenCodeRouterLineIdentity(idRaw: string): Promise<boolean> {
  const id = normalizeOpenCodeRouterIdentityId(idRaw);
  const configPath = resolveOpenCodeRouterConfigPath();
  const current = await readOpenCodeRouterConfigFile(configPath);
  const channels = ensurePlainObject(current.channels);
  const line = ensurePlainObject(channels.line);
  const accountsRaw = (line as any).accounts;
  const accounts = Array.isArray(accountsRaw) ? (accountsRaw as unknown[]) : [];
  const nextAccounts: Array<Record<string, unknown>> = [];
  let deleted = false;
  for (const entry of accounts) {
    if (!entry || typeof entry !== "object" || Array.isArray(entry)) continue;
    const record = entry as Record<string, unknown>;
    const entryId = normalizeOpenCodeRouterIdentityId(record.id);
    if (entryId === id) {
      deleted = true;
      continue;
    }
    nextAccounts.push(record);
  }
  const next: OpenCodeRouterConfigFile = {
    ...current,
    channels: {
      ...channels,
      line: {
        ...line,
        accounts: nextAccounts,
      },
    },
  };
  await writeOpenCodeRouterConfigFile(configPath, next);
  return deleted;
}

async function persistOpenCodeRouterViberIdentity(identity: {
  id: string;
  webhookUrl: string;
  enabled: boolean;
  directory?: string;
}): Promise<void> {
  const configPath = resolveOpenCodeRouterConfigPath();
  const current = await readOpenCodeRouterConfigFile(configPath);
  const channels = ensurePlainObject(current.channels);
  const viber = ensurePlainObject(channels.viber);

  const id = normalizeOpenCodeRouterIdentityId(identity.id);
  const webhookUrl = identity.webhookUrl.trim();
  const directory = typeof identity.directory === "string" ? identity.directory.trim() : "";
  if (!webhookUrl) {
    throw new ApiError(400, "token_required", "Viber webhookUrl is required");
  }
  const accountsRaw = (viber as any).accounts;
  const accounts = Array.isArray(accountsRaw) ? (accountsRaw as unknown[]) : [];
  const nextAccounts: Array<Record<string, unknown>> = [];
  let found = false;
  for (const entry of accounts) {
    if (!entry || typeof entry !== "object" || Array.isArray(entry)) continue;
    const record = entry as Record<string, unknown>;
    const entryId = normalizeOpenCodeRouterIdentityId(record.id);
    if (entryId !== id) {
      nextAccounts.push(record);
      continue;
    }
    found = true;
    const prevDir = typeof record.directory === "string" ? record.directory.trim() : "";
    const nextDir = directory || prevDir;
    nextAccounts.push({ id, webhookUrl, enabled: identity.enabled, ...(nextDir ? { directory: nextDir } : {}) });
  }
  if (!found) {
    nextAccounts.push({ id, webhookUrl, enabled: identity.enabled, ...(directory ? { directory } : {}) });
  }
  const next: OpenCodeRouterConfigFile = {
    ...current,
    channels: {
      ...channels,
      viber: {
        ...viber,
        enabled: true,
        accounts: nextAccounts,
      },
    },
  };
  await writeOpenCodeRouterConfigFile(configPath, next);
}

async function deleteOpenCodeRouterViberIdentity(idRaw: string): Promise<boolean> {
  const id = normalizeOpenCodeRouterIdentityId(idRaw);
  const configPath = resolveOpenCodeRouterConfigPath();
  const current = await readOpenCodeRouterConfigFile(configPath);
  const channels = ensurePlainObject(current.channels);
  const viber = ensurePlainObject(channels.viber);
  const accountsRaw = (viber as any).accounts;
  const accounts = Array.isArray(accountsRaw) ? (accountsRaw as unknown[]) : [];
  const nextAccounts: Array<Record<string, unknown>> = [];
  let deleted = false;
  for (const entry of accounts) {
    if (!entry || typeof entry !== "object" || Array.isArray(entry)) continue;
    const record = entry as Record<string, unknown>;
    const entryId = normalizeOpenCodeRouterIdentityId(record.id);
    if (entryId === id) {
      deleted = true;
      continue;
    }
    nextAccounts.push(record);
  }
  const next: OpenCodeRouterConfigFile = {
    ...current,
    channels: {
      ...channels,
      viber: {
        ...viber,
        accounts: nextAccounts,
      },
    },
  };
  await writeOpenCodeRouterConfigFile(configPath, next);
  return deleted;
}

async function persistOpenCodeRouterFacebookIdentity(identity: {
  id: string;
  webhookUrl: string;
  enabled: boolean;
  directory?: string;
}): Promise<void> {
  const configPath = resolveOpenCodeRouterConfigPath();
  const current = await readOpenCodeRouterConfigFile(configPath);
  const channels = ensurePlainObject(current.channels);
  const facebook = ensurePlainObject(channels.facebook);

  const id = normalizeOpenCodeRouterIdentityId(identity.id);
  const webhookUrl = identity.webhookUrl.trim();
  const directory = typeof identity.directory === "string" ? identity.directory.trim() : "";
  if (!webhookUrl) {
    throw new ApiError(400, "token_required", "Facebook webhookUrl is required");
  }
  const accountsRaw = (facebook as any).accounts;
  const accounts = Array.isArray(accountsRaw) ? (accountsRaw as unknown[]) : [];
  const nextAccounts: Array<Record<string, unknown>> = [];
  let found = false;
  for (const entry of accounts) {
    if (!entry || typeof entry !== "object" || Array.isArray(entry)) continue;
    const record = entry as Record<string, unknown>;
    const entryId = normalizeOpenCodeRouterIdentityId(record.id);
    if (entryId !== id) {
      nextAccounts.push(record);
      continue;
    }
    found = true;
    const prevDir = typeof record.directory === "string" ? record.directory.trim() : "";
    const nextDir = directory || prevDir;
    nextAccounts.push({ id, webhookUrl, enabled: identity.enabled, ...(nextDir ? { directory: nextDir } : {}) });
  }
  if (!found) {
    nextAccounts.push({ id, webhookUrl, enabled: identity.enabled, ...(directory ? { directory } : {}) });
  }
  const next: OpenCodeRouterConfigFile = {
    ...current,
    channels: {
      ...channels,
      facebook: {
        ...facebook,
        enabled: true,
        accounts: nextAccounts,
      },
    },
  };
  await writeOpenCodeRouterConfigFile(configPath, next);
}

async function deleteOpenCodeRouterFacebookIdentity(idRaw: string): Promise<boolean> {
  const id = normalizeOpenCodeRouterIdentityId(idRaw);
  const configPath = resolveOpenCodeRouterConfigPath();
  const current = await readOpenCodeRouterConfigFile(configPath);
  const channels = ensurePlainObject(current.channels);
  const facebook = ensurePlainObject(channels.facebook);
  const accountsRaw = (facebook as any).accounts;
  const accounts = Array.isArray(accountsRaw) ? (accountsRaw as unknown[]) : [];
  const nextAccounts: Array<Record<string, unknown>> = [];
  let deleted = false;
  for (const entry of accounts) {
    if (!entry || typeof entry !== "object" || Array.isArray(entry)) continue;
    const record = entry as Record<string, unknown>;
    const entryId = normalizeOpenCodeRouterIdentityId(record.id);
    if (entryId === id) {
      deleted = true;
      continue;
    }
    nextAccounts.push(record);
  }
  const next: OpenCodeRouterConfigFile = {
    ...current,
    channels: {
      ...channels,
      facebook: {
        ...facebook,
        accounts: nextAccounts,
      },
    },
  };
  await writeOpenCodeRouterConfigFile(configPath, next);
  return deleted;
}

async function persistOpenCodeRouterMastodonIdentity(identity: {
  id: string;
  webhookUrl: string;
  enabled: boolean;
  directory?: string;
}): Promise<void> {
  const configPath = resolveOpenCodeRouterConfigPath();
  const current = await readOpenCodeRouterConfigFile(configPath);
  const channels = ensurePlainObject(current.channels);
  const mastodon = ensurePlainObject(channels.mastodon);

  const id = normalizeOpenCodeRouterIdentityId(identity.id);
  const webhookUrl = identity.webhookUrl.trim();
  const directory = typeof identity.directory === "string" ? identity.directory.trim() : "";
  if (!webhookUrl) {
    throw new ApiError(400, "token_required", "Mastodon webhookUrl is required");
  }
  const accountsRaw = (mastodon as any).accounts;
  const accounts = Array.isArray(accountsRaw) ? (accountsRaw as unknown[]) : [];
  const nextAccounts: Array<Record<string, unknown>> = [];
  let found = false;
  for (const entry of accounts) {
    if (!entry || typeof entry !== "object" || Array.isArray(entry)) continue;
    const record = entry as Record<string, unknown>;
    const entryId = normalizeOpenCodeRouterIdentityId(record.id);
    if (entryId !== id) {
      nextAccounts.push(record);
      continue;
    }
    found = true;
    const prevDir = typeof record.directory === "string" ? record.directory.trim() : "";
    const nextDir = directory || prevDir;
    nextAccounts.push({ id, webhookUrl, enabled: identity.enabled, ...(nextDir ? { directory: nextDir } : {}) });
  }
  if (!found) {
    nextAccounts.push({ id, webhookUrl, enabled: identity.enabled, ...(directory ? { directory } : {}) });
  }
  const next: OpenCodeRouterConfigFile = {
    ...current,
    channels: {
      ...channels,
      mastodon: {
        ...mastodon,
        enabled: true,
        accounts: nextAccounts,
      },
    },
  };
  await writeOpenCodeRouterConfigFile(configPath, next);
}

async function deleteOpenCodeRouterMastodonIdentity(idRaw: string): Promise<boolean> {
  const id = normalizeOpenCodeRouterIdentityId(idRaw);
  const configPath = resolveOpenCodeRouterConfigPath();
  const current = await readOpenCodeRouterConfigFile(configPath);
  const channels = ensurePlainObject(current.channels);
  const mastodon = ensurePlainObject(channels.mastodon);
  const accountsRaw = (mastodon as any).accounts;
  const accounts = Array.isArray(accountsRaw) ? (accountsRaw as unknown[]) : [];
  const nextAccounts: Array<Record<string, unknown>> = [];
  let deleted = false;
  for (const entry of accounts) {
    if (!entry || typeof entry !== "object" || Array.isArray(entry)) continue;
    const record = entry as Record<string, unknown>;
    const entryId = normalizeOpenCodeRouterIdentityId(record.id);
    if (entryId === id) {
      deleted = true;
      continue;
    }
    nextAccounts.push(record);
  }
  const next: OpenCodeRouterConfigFile = {
    ...current,
    channels: {
      ...channels,
      mastodon: {
        ...mastodon,
        accounts: nextAccounts,
      },
    },
  };
  await writeOpenCodeRouterConfigFile(configPath, next);
  return deleted;
}

async function persistOpenCodeRouterBlueskyIdentity(identity: {
  id: string;
  webhookUrl: string;
  enabled: boolean;
  directory?: string;
}): Promise<void> {
  const configPath = resolveOpenCodeRouterConfigPath();
  const current = await readOpenCodeRouterConfigFile(configPath);
  const channels = ensurePlainObject(current.channels);
  const bluesky = ensurePlainObject(channels.bluesky);

  const id = normalizeOpenCodeRouterIdentityId(identity.id);
  const webhookUrl = identity.webhookUrl.trim();
  const directory = typeof identity.directory === "string" ? identity.directory.trim() : "";
  if (!webhookUrl) {
    throw new ApiError(400, "token_required", "Bluesky webhookUrl is required");
  }
  const accountsRaw = (bluesky as any).accounts;
  const accounts = Array.isArray(accountsRaw) ? (accountsRaw as unknown[]) : [];
  const nextAccounts: Array<Record<string, unknown>> = [];
  let found = false;
  for (const entry of accounts) {
    if (!entry || typeof entry !== "object" || Array.isArray(entry)) continue;
    const record = entry as Record<string, unknown>;
    const entryId = normalizeOpenCodeRouterIdentityId(record.id);
    if (entryId !== id) {
      nextAccounts.push(record);
      continue;
    }
    found = true;
    const prevDir = typeof record.directory === "string" ? record.directory.trim() : "";
    const nextDir = directory || prevDir;
    nextAccounts.push({ id, webhookUrl, enabled: identity.enabled, ...(nextDir ? { directory: nextDir } : {}) });
  }
  if (!found) {
    nextAccounts.push({ id, webhookUrl, enabled: identity.enabled, ...(directory ? { directory } : {}) });
  }
  const next: OpenCodeRouterConfigFile = {
    ...current,
    channels: {
      ...channels,
      bluesky: {
        ...bluesky,
        enabled: true,
        accounts: nextAccounts,
      },
    },
  };
  await writeOpenCodeRouterConfigFile(configPath, next);
}

async function deleteOpenCodeRouterBlueskyIdentity(idRaw: string): Promise<boolean> {
  const id = normalizeOpenCodeRouterIdentityId(idRaw);
  const configPath = resolveOpenCodeRouterConfigPath();
  const current = await readOpenCodeRouterConfigFile(configPath);
  const channels = ensurePlainObject(current.channels);
  const bluesky = ensurePlainObject(channels.bluesky);
  const accountsRaw = (bluesky as any).accounts;
  const accounts = Array.isArray(accountsRaw) ? (accountsRaw as unknown[]) : [];
  const nextAccounts: Array<Record<string, unknown>> = [];
  let deleted = false;
  for (const entry of accounts) {
    if (!entry || typeof entry !== "object" || Array.isArray(entry)) continue;
    const record = entry as Record<string, unknown>;
    const entryId = normalizeOpenCodeRouterIdentityId(record.id);
    if (entryId === id) {
      deleted = true;
      continue;
    }
    nextAccounts.push(record);
  }
  const next: OpenCodeRouterConfigFile = {
    ...current,
    channels: {
      ...channels,
      bluesky: {
        ...bluesky,
        accounts: nextAccounts,
      },
    },
  };
  await writeOpenCodeRouterConfigFile(configPath, next);
  return deleted;
}

async function persistOpenCodeRouterRedditIdentity(identity: {
  id: string;
  webhookUrl: string;
  enabled: boolean;
  directory?: string;
}): Promise<void> {
  const configPath = resolveOpenCodeRouterConfigPath();
  const current = await readOpenCodeRouterConfigFile(configPath);
  const channels = ensurePlainObject(current.channels);
  const reddit = ensurePlainObject(channels.reddit);

  const id = normalizeOpenCodeRouterIdentityId(identity.id);
  const webhookUrl = identity.webhookUrl.trim();
  const directory = typeof identity.directory === "string" ? identity.directory.trim() : "";
  if (!webhookUrl) {
    throw new ApiError(400, "token_required", "Reddit webhookUrl is required");
  }
  const accountsRaw = (reddit as any).accounts;
  const accounts = Array.isArray(accountsRaw) ? (accountsRaw as unknown[]) : [];
  const nextAccounts: Array<Record<string, unknown>> = [];
  let found = false;
  for (const entry of accounts) {
    if (!entry || typeof entry !== "object" || Array.isArray(entry)) continue;
    const record = entry as Record<string, unknown>;
    const entryId = normalizeOpenCodeRouterIdentityId(record.id);
    if (entryId !== id) {
      nextAccounts.push(record);
      continue;
    }
    found = true;
    const prevDir = typeof record.directory === "string" ? record.directory.trim() : "";
    const nextDir = directory || prevDir;
    nextAccounts.push({ id, webhookUrl, enabled: identity.enabled, ...(nextDir ? { directory: nextDir } : {}) });
  }
  if (!found) {
    nextAccounts.push({ id, webhookUrl, enabled: identity.enabled, ...(directory ? { directory } : {}) });
  }
  const next: OpenCodeRouterConfigFile = {
    ...current,
    channels: {
      ...channels,
      reddit: {
        ...reddit,
        enabled: true,
        accounts: nextAccounts,
      },
    },
  };
  await writeOpenCodeRouterConfigFile(configPath, next);
}

async function deleteOpenCodeRouterRedditIdentity(idRaw: string): Promise<boolean> {
  const id = normalizeOpenCodeRouterIdentityId(idRaw);
  const configPath = resolveOpenCodeRouterConfigPath();
  const current = await readOpenCodeRouterConfigFile(configPath);
  const channels = ensurePlainObject(current.channels);
  const reddit = ensurePlainObject(channels.reddit);
  const accountsRaw = (reddit as any).accounts;
  const accounts = Array.isArray(accountsRaw) ? (accountsRaw as unknown[]) : [];
  const nextAccounts: Array<Record<string, unknown>> = [];
  let deleted = false;
  for (const entry of accounts) {
    if (!entry || typeof entry !== "object" || Array.isArray(entry)) continue;
    const record = entry as Record<string, unknown>;
    const entryId = normalizeOpenCodeRouterIdentityId(record.id);
    if (entryId === id) {
      deleted = true;
      continue;
    }
    nextAccounts.push(record);
  }
  const next: OpenCodeRouterConfigFile = {
    ...current,
    channels: {
      ...channels,
      reddit: {
        ...reddit,
        accounts: nextAccounts,
      },
    },
  };
  await writeOpenCodeRouterConfigFile(configPath, next);
  return deleted;
}

async function persistOpenCodeRouterLinkedInIdentity(identity: {
  id: string;
  webhookUrl: string;
  enabled: boolean;
  directory?: string;
}): Promise<void> {
  const configPath = resolveOpenCodeRouterConfigPath();
  const current = await readOpenCodeRouterConfigFile(configPath);
  const channels = ensurePlainObject(current.channels);
  const linkedin = ensurePlainObject(channels.linkedin);

  const id = normalizeOpenCodeRouterIdentityId(identity.id);
  const webhookUrl = identity.webhookUrl.trim();
  const directory = typeof identity.directory === "string" ? identity.directory.trim() : "";
  if (!webhookUrl) {
    throw new ApiError(400, "token_required", "LinkedIn webhookUrl is required");
  }
  const accountsRaw = (linkedin as any).accounts;
  const accounts = Array.isArray(accountsRaw) ? (accountsRaw as unknown[]) : [];
  const nextAccounts: Array<Record<string, unknown>> = [];
  let found = false;
  for (const entry of accounts) {
    if (!entry || typeof entry !== "object" || Array.isArray(entry)) continue;
    const record = entry as Record<string, unknown>;
    const entryId = normalizeOpenCodeRouterIdentityId(record.id);
    if (entryId !== id) {
      nextAccounts.push(record);
      continue;
    }
    found = true;
    const prevDir = typeof record.directory === "string" ? record.directory.trim() : "";
    const nextDir = directory || prevDir;
    nextAccounts.push({ id, webhookUrl, enabled: identity.enabled, ...(nextDir ? { directory: nextDir } : {}) });
  }
  if (!found) {
    nextAccounts.push({ id, webhookUrl, enabled: identity.enabled, ...(directory ? { directory } : {}) });
  }
  const next: OpenCodeRouterConfigFile = {
    ...current,
    channels: {
      ...channels,
      linkedin: {
        ...linkedin,
        enabled: true,
        accounts: nextAccounts,
      },
    },
  };
  await writeOpenCodeRouterConfigFile(configPath, next);
}

async function deleteOpenCodeRouterLinkedInIdentity(idRaw: string): Promise<boolean> {
  const id = normalizeOpenCodeRouterIdentityId(idRaw);
  const configPath = resolveOpenCodeRouterConfigPath();
  const current = await readOpenCodeRouterConfigFile(configPath);
  const channels = ensurePlainObject(current.channels);
  const linkedin = ensurePlainObject(channels.linkedin);
  const accountsRaw = (linkedin as any).accounts;
  const accounts = Array.isArray(accountsRaw) ? (accountsRaw as unknown[]) : [];
  const nextAccounts: Array<Record<string, unknown>> = [];
  let deleted = false;
  for (const entry of accounts) {
    if (!entry || typeof entry !== "object" || Array.isArray(entry)) continue;
    const record = entry as Record<string, unknown>;
    const entryId = normalizeOpenCodeRouterIdentityId(record.id);
    if (entryId === id) {
      deleted = true;
      continue;
    }
    nextAccounts.push(record);
  }
  const next: OpenCodeRouterConfigFile = {
    ...current,
    channels: {
      ...channels,
      linkedin: {
        ...linkedin,
        accounts: nextAccounts,
      },
    },
  };
  await writeOpenCodeRouterConfigFile(configPath, next);
  return deleted;
}

async function persistOpenCodeRouterTwitchIdentity(identity: {
  id: string;
  webhookUrl: string;
  enabled: boolean;
  directory?: string;
}): Promise<void> {
  const configPath = resolveOpenCodeRouterConfigPath();
  const current = await readOpenCodeRouterConfigFile(configPath);
  const channels = ensurePlainObject(current.channels);
  const twitch = ensurePlainObject(channels.twitch);

  const id = normalizeOpenCodeRouterIdentityId(identity.id);
  const webhookUrl = identity.webhookUrl.trim();
  const directory = typeof identity.directory === "string" ? identity.directory.trim() : "";
  if (!webhookUrl) {
    throw new ApiError(400, "token_required", "Twitch webhookUrl is required");
  }
  const accountsRaw = (twitch as any).accounts;
  const accounts = Array.isArray(accountsRaw) ? (accountsRaw as unknown[]) : [];
  const nextAccounts: Array<Record<string, unknown>> = [];
  let found = false;
  for (const entry of accounts) {
    if (!entry || typeof entry !== "object" || Array.isArray(entry)) continue;
    const record = entry as Record<string, unknown>;
    const entryId = normalizeOpenCodeRouterIdentityId(record.id);
    if (entryId !== id) {
      nextAccounts.push(record);
      continue;
    }
    found = true;
    const prevDir = typeof record.directory === "string" ? record.directory.trim() : "";
    const nextDir = directory || prevDir;
    nextAccounts.push({ id, webhookUrl, enabled: identity.enabled, ...(nextDir ? { directory: nextDir } : {}) });
  }
  if (!found) {
    nextAccounts.push({ id, webhookUrl, enabled: identity.enabled, ...(directory ? { directory } : {}) });
  }
  const next: OpenCodeRouterConfigFile = {
    ...current,
    channels: {
      ...channels,
      twitch: {
        ...twitch,
        enabled: true,
        accounts: nextAccounts,
      },
    },
  };
  await writeOpenCodeRouterConfigFile(configPath, next);
}

async function deleteOpenCodeRouterTwitchIdentity(idRaw: string): Promise<boolean> {
  const id = normalizeOpenCodeRouterIdentityId(idRaw);
  const configPath = resolveOpenCodeRouterConfigPath();
  const current = await readOpenCodeRouterConfigFile(configPath);
  const channels = ensurePlainObject(current.channels);
  const twitch = ensurePlainObject(channels.twitch);
  const accountsRaw = (twitch as any).accounts;
  const accounts = Array.isArray(accountsRaw) ? (accountsRaw as unknown[]) : [];
  const nextAccounts: Array<Record<string, unknown>> = [];
  let deleted = false;
  for (const entry of accounts) {
    if (!entry || typeof entry !== "object" || Array.isArray(entry)) continue;
    const record = entry as Record<string, unknown>;
    const entryId = normalizeOpenCodeRouterIdentityId(record.id);
    if (entryId === id) {
      deleted = true;
      continue;
    }
    nextAccounts.push(record);
  }
  const next: OpenCodeRouterConfigFile = {
    ...current,
    channels: {
      ...channels,
      twitch: {
        ...twitch,
        accounts: nextAccounts,
      },
    },
  };
  await writeOpenCodeRouterConfigFile(configPath, next);
  return deleted;
}

async function persistOpenCodeRouterIrcIdentity(identity: {
  id: string;
  webhookUrl: string;
  enabled: boolean;
  directory?: string;
}): Promise<void> {
  const configPath = resolveOpenCodeRouterConfigPath();
  const current = await readOpenCodeRouterConfigFile(configPath);
  const channels = ensurePlainObject(current.channels);
  const irc = ensurePlainObject(channels.irc);
  const id = normalizeOpenCodeRouterIdentityId(identity.id);
  const webhookUrl = identity.webhookUrl.trim();
  const directory = typeof identity.directory === "string" ? identity.directory.trim() : "";
  if (!webhookUrl) throw new ApiError(400, "token_required", "IRC webhookUrl is required");
  const accountsRaw = (irc as any).accounts;
  const accounts = Array.isArray(accountsRaw) ? (accountsRaw as unknown[]) : [];
  const nextAccounts: Array<Record<string, unknown>> = [];
  let found = false;
  for (const entry of accounts) {
    if (!entry || typeof entry !== "object" || Array.isArray(entry)) continue;
    const record = entry as Record<string, unknown>;
    const entryId = normalizeOpenCodeRouterIdentityId(record.id);
    if (entryId !== id) { nextAccounts.push(record); continue; }
    found = true;
    const prevDir = typeof record.directory === "string" ? record.directory.trim() : "";
    const nextDir = directory || prevDir;
    nextAccounts.push({ id, webhookUrl, enabled: identity.enabled, ...(nextDir ? { directory: nextDir } : {}) });
  }
  if (!found) nextAccounts.push({ id, webhookUrl, enabled: identity.enabled, ...(directory ? { directory } : {}) });
  const next: OpenCodeRouterConfigFile = { ...current, channels: { ...channels, irc: { ...irc, enabled: true, accounts: nextAccounts } } };
  await writeOpenCodeRouterConfigFile(configPath, next);
}

async function deleteOpenCodeRouterIrcIdentity(idRaw: string): Promise<boolean> {
  const id = normalizeOpenCodeRouterIdentityId(idRaw);
  const configPath = resolveOpenCodeRouterConfigPath();
  const current = await readOpenCodeRouterConfigFile(configPath);
  const channels = ensurePlainObject(current.channels);
  const irc = ensurePlainObject(channels.irc);
  const accountsRaw = (irc as any).accounts;
  const accounts = Array.isArray(accountsRaw) ? (accountsRaw as unknown[]) : [];
  const nextAccounts: Array<Record<string, unknown>> = [];
  let deleted = false;
  for (const entry of accounts) {
    if (!entry || typeof entry !== "object" || Array.isArray(entry)) continue;
    const record = entry as Record<string, unknown>;
    const entryId = normalizeOpenCodeRouterIdentityId(record.id);
    if (entryId === id) { deleted = true; continue; }
    nextAccounts.push(record);
  }
  const next: OpenCodeRouterConfigFile = { ...current, channels: { ...channels, irc: { ...irc, accounts: nextAccounts } } };
  await writeOpenCodeRouterConfigFile(configPath, next);
  return deleted;
}

async function persistOpenCodeRouterXmppIdentity(identity: {
  id: string;
  webhookUrl: string;
  enabled: boolean;
  directory?: string;
}): Promise<void> {
  const configPath = resolveOpenCodeRouterConfigPath();
  const current = await readOpenCodeRouterConfigFile(configPath);
  const channels = ensurePlainObject(current.channels);
  const xmpp = ensurePlainObject(channels.xmpp);
  const id = normalizeOpenCodeRouterIdentityId(identity.id);
  const webhookUrl = identity.webhookUrl.trim();
  const directory = typeof identity.directory === "string" ? identity.directory.trim() : "";
  if (!webhookUrl) throw new ApiError(400, "token_required", "XMPP webhookUrl is required");
  const accountsRaw = (xmpp as any).accounts;
  const accounts = Array.isArray(accountsRaw) ? (accountsRaw as unknown[]) : [];
  const nextAccounts: Array<Record<string, unknown>> = [];
  let found = false;
  for (const entry of accounts) {
    if (!entry || typeof entry !== "object" || Array.isArray(entry)) continue;
    const record = entry as Record<string, unknown>;
    const entryId = normalizeOpenCodeRouterIdentityId(record.id);
    if (entryId !== id) { nextAccounts.push(record); continue; }
    found = true;
    const prevDir = typeof record.directory === "string" ? record.directory.trim() : "";
    const nextDir = directory || prevDir;
    nextAccounts.push({ id, webhookUrl, enabled: identity.enabled, ...(nextDir ? { directory: nextDir } : {}) });
  }
  if (!found) nextAccounts.push({ id, webhookUrl, enabled: identity.enabled, ...(directory ? { directory } : {}) });
  const next: OpenCodeRouterConfigFile = { ...current, channels: { ...channels, xmpp: { ...xmpp, enabled: true, accounts: nextAccounts } } };
  await writeOpenCodeRouterConfigFile(configPath, next);
}

async function deleteOpenCodeRouterXmppIdentity(idRaw: string): Promise<boolean> {
  const id = normalizeOpenCodeRouterIdentityId(idRaw);
  const configPath = resolveOpenCodeRouterConfigPath();
  const current = await readOpenCodeRouterConfigFile(configPath);
  const channels = ensurePlainObject(current.channels);
  const xmpp = ensurePlainObject(channels.xmpp);
  const accountsRaw = (xmpp as any).accounts;
  const accounts = Array.isArray(accountsRaw) ? (accountsRaw as unknown[]) : [];
  const nextAccounts: Array<Record<string, unknown>> = [];
  let deleted = false;
  for (const entry of accounts) {
    if (!entry || typeof entry !== "object" || Array.isArray(entry)) continue;
    const record = entry as Record<string, unknown>;
    const entryId = normalizeOpenCodeRouterIdentityId(record.id);
    if (entryId === id) { deleted = true; continue; }
    nextAccounts.push(record);
  }
  const next: OpenCodeRouterConfigFile = { ...current, channels: { ...channels, xmpp: { ...xmpp, accounts: nextAccounts } } };
  await writeOpenCodeRouterConfigFile(configPath, next);
  return deleted;
}

async function persistOpenCodeRouterGuildedIdentity(identity: {
  id: string;
  webhookUrl: string;
  enabled: boolean;
  directory?: string;
}): Promise<void> {
  const configPath = resolveOpenCodeRouterConfigPath();
  const current = await readOpenCodeRouterConfigFile(configPath);
  const channels = ensurePlainObject(current.channels);
  const guilded = ensurePlainObject(channels.guilded);
  const id = normalizeOpenCodeRouterIdentityId(identity.id);
  const webhookUrl = identity.webhookUrl.trim();
  const directory = typeof identity.directory === "string" ? identity.directory.trim() : "";
  if (!webhookUrl) throw new ApiError(400, "token_required", "Guilded webhookUrl is required");
  const accountsRaw = (guilded as any).accounts;
  const accounts = Array.isArray(accountsRaw) ? (accountsRaw as unknown[]) : [];
  const nextAccounts: Array<Record<string, unknown>> = [];
  let found = false;
  for (const entry of accounts) {
    if (!entry || typeof entry !== "object" || Array.isArray(entry)) continue;
    const record = entry as Record<string, unknown>;
    const entryId = normalizeOpenCodeRouterIdentityId(record.id);
    if (entryId !== id) { nextAccounts.push(record); continue; }
    found = true;
    const prevDir = typeof record.directory === "string" ? record.directory.trim() : "";
    const nextDir = directory || prevDir;
    nextAccounts.push({ id, webhookUrl, enabled: identity.enabled, ...(nextDir ? { directory: nextDir } : {}) });
  }
  if (!found) nextAccounts.push({ id, webhookUrl, enabled: identity.enabled, ...(directory ? { directory } : {}) });
  const next: OpenCodeRouterConfigFile = { ...current, channels: { ...channels, guilded: { ...guilded, enabled: true, accounts: nextAccounts } } };
  await writeOpenCodeRouterConfigFile(configPath, next);
}

async function deleteOpenCodeRouterGuildedIdentity(idRaw: string): Promise<boolean> {
  const id = normalizeOpenCodeRouterIdentityId(idRaw);
  const configPath = resolveOpenCodeRouterConfigPath();
  const current = await readOpenCodeRouterConfigFile(configPath);
  const channels = ensurePlainObject(current.channels);
  const guilded = ensurePlainObject(channels.guilded);
  const accountsRaw = (guilded as any).accounts;
  const accounts = Array.isArray(accountsRaw) ? (accountsRaw as unknown[]) : [];
  const nextAccounts: Array<Record<string, unknown>> = [];
  let deleted = false;
  for (const entry of accounts) {
    if (!entry || typeof entry !== "object" || Array.isArray(entry)) continue;
    const record = entry as Record<string, unknown>;
    const entryId = normalizeOpenCodeRouterIdentityId(record.id);
    if (entryId === id) { deleted = true; continue; }
    nextAccounts.push(record);
  }
  const next: OpenCodeRouterConfigFile = { ...current, channels: { ...channels, guilded: { ...guilded, accounts: nextAccounts } } };
  await writeOpenCodeRouterConfigFile(configPath, next);
  return deleted;
}

async function persistOpenCodeRouterRevoltIdentity(identity: {
  id: string;
  webhookUrl: string;
  enabled: boolean;
  directory?: string;
}): Promise<void> {
  const configPath = resolveOpenCodeRouterConfigPath();
  const current = await readOpenCodeRouterConfigFile(configPath);
  const channels = ensurePlainObject(current.channels);
  const revolt = ensurePlainObject(channels.revolt);
  const id = normalizeOpenCodeRouterIdentityId(identity.id);
  const webhookUrl = identity.webhookUrl.trim();
  const directory = typeof identity.directory === "string" ? identity.directory.trim() : "";
  if (!webhookUrl) throw new ApiError(400, "token_required", "Revolt webhookUrl is required");
  const accountsRaw = (revolt as any).accounts;
  const accounts = Array.isArray(accountsRaw) ? (accountsRaw as unknown[]) : [];
  const nextAccounts: Array<Record<string, unknown>> = [];
  let found = false;
  for (const entry of accounts) {
    if (!entry || typeof entry !== "object" || Array.isArray(entry)) continue;
    const record = entry as Record<string, unknown>;
    const entryId = normalizeOpenCodeRouterIdentityId(record.id);
    if (entryId !== id) { nextAccounts.push(record); continue; }
    found = true;
    const prevDir = typeof record.directory === "string" ? record.directory.trim() : "";
    const nextDir = directory || prevDir;
    nextAccounts.push({ id, webhookUrl, enabled: identity.enabled, ...(nextDir ? { directory: nextDir } : {}) });
  }
  if (!found) nextAccounts.push({ id, webhookUrl, enabled: identity.enabled, ...(directory ? { directory } : {}) });
  const next: OpenCodeRouterConfigFile = { ...current, channels: { ...channels, revolt: { ...revolt, enabled: true, accounts: nextAccounts } } };
  await writeOpenCodeRouterConfigFile(configPath, next);
}

async function deleteOpenCodeRouterRevoltIdentity(idRaw: string): Promise<boolean> {
  const id = normalizeOpenCodeRouterIdentityId(idRaw);
  const configPath = resolveOpenCodeRouterConfigPath();
  const current = await readOpenCodeRouterConfigFile(configPath);
  const channels = ensurePlainObject(current.channels);
  const revolt = ensurePlainObject(channels.revolt);
  const accountsRaw = (revolt as any).accounts;
  const accounts = Array.isArray(accountsRaw) ? (accountsRaw as unknown[]) : [];
  const nextAccounts: Array<Record<string, unknown>> = [];
  let deleted = false;
  for (const entry of accounts) {
    if (!entry || typeof entry !== "object" || Array.isArray(entry)) continue;
    const record = entry as Record<string, unknown>;
    const entryId = normalizeOpenCodeRouterIdentityId(record.id);
    if (entryId === id) { deleted = true; continue; }
    nextAccounts.push(record);
  }
  const next: OpenCodeRouterConfigFile = { ...current, channels: { ...channels, revolt: { ...revolt, accounts: nextAccounts } } };
  await writeOpenCodeRouterConfigFile(configPath, next);
  return deleted;
}

async function persistOpenCodeRouterKeybaseIdentity(identity: {
  id: string;
  webhookUrl: string;
  enabled: boolean;
  directory?: string;
}): Promise<void> {
  const configPath = resolveOpenCodeRouterConfigPath();
  const current = await readOpenCodeRouterConfigFile(configPath);
  const channels = ensurePlainObject(current.channels);
  const keybase = ensurePlainObject(channels.keybase);
  const id = normalizeOpenCodeRouterIdentityId(identity.id);
  const webhookUrl = identity.webhookUrl.trim();
  const directory = typeof identity.directory === "string" ? identity.directory.trim() : "";
  if (!webhookUrl) throw new ApiError(400, "token_required", "Keybase webhookUrl is required");
  const accountsRaw = (keybase as any).accounts;
  const accounts = Array.isArray(accountsRaw) ? (accountsRaw as unknown[]) : [];
  const nextAccounts: Array<Record<string, unknown>> = [];
  let found = false;
  for (const entry of accounts) {
    if (!entry || typeof entry !== "object" || Array.isArray(entry)) continue;
    const record = entry as Record<string, unknown>;
    const entryId = normalizeOpenCodeRouterIdentityId(record.id);
    if (entryId !== id) { nextAccounts.push(record); continue; }
    found = true;
    const prevDir = typeof record.directory === "string" ? record.directory.trim() : "";
    const nextDir = directory || prevDir;
    nextAccounts.push({ id, webhookUrl, enabled: identity.enabled, ...(nextDir ? { directory: nextDir } : {}) });
  }
  if (!found) nextAccounts.push({ id, webhookUrl, enabled: identity.enabled, ...(directory ? { directory } : {}) });
  const next: OpenCodeRouterConfigFile = { ...current, channels: { ...channels, keybase: { ...keybase, enabled: true, accounts: nextAccounts } } };
  await writeOpenCodeRouterConfigFile(configPath, next);
}

async function deleteOpenCodeRouterKeybaseIdentity(idRaw: string): Promise<boolean> {
  const id = normalizeOpenCodeRouterIdentityId(idRaw);
  const configPath = resolveOpenCodeRouterConfigPath();
  const current = await readOpenCodeRouterConfigFile(configPath);
  const channels = ensurePlainObject(current.channels);
  const keybase = ensurePlainObject(channels.keybase);
  const accountsRaw = (keybase as any).accounts;
  const accounts = Array.isArray(accountsRaw) ? (accountsRaw as unknown[]) : [];
  const nextAccounts: Array<Record<string, unknown>> = [];
  let deleted = false;
  for (const entry of accounts) {
    if (!entry || typeof entry !== "object" || Array.isArray(entry)) continue;
    const record = entry as Record<string, unknown>;
    const entryId = normalizeOpenCodeRouterIdentityId(record.id);
    if (entryId === id) { deleted = true; continue; }
    nextAccounts.push(record);
  }
  const next: OpenCodeRouterConfigFile = { ...current, channels: { ...channels, keybase: { ...keybase, accounts: nextAccounts } } };
  await writeOpenCodeRouterConfigFile(configPath, next);
  return deleted;
}

async function persistOpenCodeRouterDiscourseIdentity(identity: {
  id: string;
  webhookUrl: string;
  enabled: boolean;
  directory?: string;
}): Promise<void> {
  const configPath = resolveOpenCodeRouterConfigPath();
  const current = await readOpenCodeRouterConfigFile(configPath);
  const channels = ensurePlainObject(current.channels);
  const discourse = ensurePlainObject(channels.discourse);
  const id = normalizeOpenCodeRouterIdentityId(identity.id);
  const webhookUrl = identity.webhookUrl.trim();
  const directory = typeof identity.directory === "string" ? identity.directory.trim() : "";
  if (!webhookUrl) throw new ApiError(400, "token_required", "Discourse webhookUrl is required");
  const accountsRaw = (discourse as any).accounts;
  const accounts = Array.isArray(accountsRaw) ? (accountsRaw as unknown[]) : [];
  const nextAccounts: Array<Record<string, unknown>> = [];
  let found = false;
  for (const entry of accounts) {
    if (!entry || typeof entry !== "object" || Array.isArray(entry)) continue;
    const record = entry as Record<string, unknown>;
    const entryId = normalizeOpenCodeRouterIdentityId(record.id);
    if (entryId !== id) { nextAccounts.push(record); continue; }
    found = true;
    const prevDir = typeof record.directory === "string" ? record.directory.trim() : "";
    const nextDir = directory || prevDir;
    nextAccounts.push({ id, webhookUrl, enabled: identity.enabled, ...(nextDir ? { directory: nextDir } : {}) });
  }
  if (!found) nextAccounts.push({ id, webhookUrl, enabled: identity.enabled, ...(directory ? { directory } : {}) });
  const next: OpenCodeRouterConfigFile = { ...current, channels: { ...channels, discourse: { ...discourse, enabled: true, accounts: nextAccounts } } };
  await writeOpenCodeRouterConfigFile(configPath, next);
}

async function deleteOpenCodeRouterDiscourseIdentity(idRaw: string): Promise<boolean> {
  const id = normalizeOpenCodeRouterIdentityId(idRaw);
  const configPath = resolveOpenCodeRouterConfigPath();
  const current = await readOpenCodeRouterConfigFile(configPath);
  const channels = ensurePlainObject(current.channels);
  const discourse = ensurePlainObject(channels.discourse);
  const accountsRaw = (discourse as any).accounts;
  const accounts = Array.isArray(accountsRaw) ? (accountsRaw as unknown[]) : [];
  const nextAccounts: Array<Record<string, unknown>> = [];
  let deleted = false;
  for (const entry of accounts) {
    if (!entry || typeof entry !== "object" || Array.isArray(entry)) continue;
    const record = entry as Record<string, unknown>;
    const entryId = normalizeOpenCodeRouterIdentityId(record.id);
    if (entryId === id) { deleted = true; continue; }
    nextAccounts.push(record);
  }
  const next: OpenCodeRouterConfigFile = { ...current, channels: { ...channels, discourse: { ...discourse, accounts: nextAccounts } } };
  await writeOpenCodeRouterConfigFile(configPath, next);
  return deleted;
}

async function persistOpenCodeRouterGitterIdentity(identity: {
  id: string;
  webhookUrl: string;
  enabled: boolean;
  directory?: string;
}): Promise<void> {
  const configPath = resolveOpenCodeRouterConfigPath();
  const current = await readOpenCodeRouterConfigFile(configPath);
  const channels = ensurePlainObject(current.channels);
  const gitter = ensurePlainObject(channels.gitter);
  const id = normalizeOpenCodeRouterIdentityId(identity.id);
  const webhookUrl = identity.webhookUrl.trim();
  const directory = typeof identity.directory === "string" ? identity.directory.trim() : "";
  if (!webhookUrl) throw new ApiError(400, "token_required", "Gitter webhookUrl is required");
  const accountsRaw = (gitter as any).accounts;
  const accounts = Array.isArray(accountsRaw) ? (accountsRaw as unknown[]) : [];
  const nextAccounts: Array<Record<string, unknown>> = [];
  let found = false;
  for (const entry of accounts) {
    if (!entry || typeof entry !== "object" || Array.isArray(entry)) continue;
    const record = entry as Record<string, unknown>;
    const entryId = normalizeOpenCodeRouterIdentityId(record.id);
    if (entryId !== id) { nextAccounts.push(record); continue; }
    found = true;
    const prevDir = typeof record.directory === "string" ? record.directory.trim() : "";
    const nextDir = directory || prevDir;
    nextAccounts.push({ id, webhookUrl, enabled: identity.enabled, ...(nextDir ? { directory: nextDir } : {}) });
  }
  if (!found) nextAccounts.push({ id, webhookUrl, enabled: identity.enabled, ...(directory ? { directory } : {}) });
  const next: OpenCodeRouterConfigFile = { ...current, channels: { ...channels, gitter: { ...gitter, enabled: true, accounts: nextAccounts } } };
  await writeOpenCodeRouterConfigFile(configPath, next);
}

async function deleteOpenCodeRouterGitterIdentity(idRaw: string): Promise<boolean> {
  const id = normalizeOpenCodeRouterIdentityId(idRaw);
  const configPath = resolveOpenCodeRouterConfigPath();
  const current = await readOpenCodeRouterConfigFile(configPath);
  const channels = ensurePlainObject(current.channels);
  const gitter = ensurePlainObject(channels.gitter);
  const accountsRaw = (gitter as any).accounts;
  const accounts = Array.isArray(accountsRaw) ? (accountsRaw as unknown[]) : [];
  const nextAccounts: Array<Record<string, unknown>> = [];
  let deleted = false;
  for (const entry of accounts) {
    if (!entry || typeof entry !== "object" || Array.isArray(entry)) continue;
    const record = entry as Record<string, unknown>;
    const entryId = normalizeOpenCodeRouterIdentityId(record.id);
    if (entryId === id) { deleted = true; continue; }
    nextAccounts.push(record);
  }
  const next: OpenCodeRouterConfigFile = { ...current, channels: { ...channels, gitter: { ...gitter, accounts: nextAccounts } } };
  await writeOpenCodeRouterConfigFile(configPath, next);
  return deleted;
}

async function persistOpenCodeRouterThreemaIdentity(identity: {
  id: string;
  webhookUrl: string;
  enabled: boolean;
  directory?: string;
}): Promise<void> {
  const configPath = resolveOpenCodeRouterConfigPath();
  const current = await readOpenCodeRouterConfigFile(configPath);
  const channels = ensurePlainObject(current.channels);
  const threema = ensurePlainObject(channels.threema);
  const id = normalizeOpenCodeRouterIdentityId(identity.id);
  const webhookUrl = identity.webhookUrl.trim();
  const directory = typeof identity.directory === "string" ? identity.directory.trim() : "";
  if (!webhookUrl) throw new ApiError(400, "token_required", "Threema webhookUrl is required");
  const accountsRaw = (threema as any).accounts;
  const accounts = Array.isArray(accountsRaw) ? (accountsRaw as unknown[]) : [];
  const nextAccounts: Array<Record<string, unknown>> = [];
  let found = false;
  for (const entry of accounts) {
    if (!entry || typeof entry !== "object" || Array.isArray(entry)) continue;
    const record = entry as Record<string, unknown>;
    const entryId = normalizeOpenCodeRouterIdentityId(record.id);
    if (entryId !== id) { nextAccounts.push(record); continue; }
    found = true;
    const prevDir = typeof record.directory === "string" ? record.directory.trim() : "";
    const nextDir = directory || prevDir;
    nextAccounts.push({ id, webhookUrl, enabled: identity.enabled, ...(nextDir ? { directory: nextDir } : {}) });
  }
  if (!found) nextAccounts.push({ id, webhookUrl, enabled: identity.enabled, ...(directory ? { directory } : {}) });
  const next: OpenCodeRouterConfigFile = { ...current, channels: { ...channels, threema: { ...threema, enabled: true, accounts: nextAccounts } } };
  await writeOpenCodeRouterConfigFile(configPath, next);
}

async function deleteOpenCodeRouterThreemaIdentity(idRaw: string): Promise<boolean> {
  const id = normalizeOpenCodeRouterIdentityId(idRaw);
  const configPath = resolveOpenCodeRouterConfigPath();
  const current = await readOpenCodeRouterConfigFile(configPath);
  const channels = ensurePlainObject(current.channels);
  const threema = ensurePlainObject(channels.threema);
  const accountsRaw = (threema as any).accounts;
  const accounts = Array.isArray(accountsRaw) ? (accountsRaw as unknown[]) : [];
  const nextAccounts: Array<Record<string, unknown>> = [];
  let deleted = false;
  for (const entry of accounts) {
    if (!entry || typeof entry !== "object" || Array.isArray(entry)) continue;
    const record = entry as Record<string, unknown>;
    const entryId = normalizeOpenCodeRouterIdentityId(record.id);
    if (entryId === id) { deleted = true; continue; }
    nextAccounts.push(record);
  }
  const next: OpenCodeRouterConfigFile = { ...current, channels: { ...channels, threema: { ...threema, accounts: nextAccounts } } };
  await writeOpenCodeRouterConfigFile(configPath, next);
  return deleted;
}

async function persistOpenCodeRouterNostrIdentity(identity: {
  id: string;
  webhookUrl: string;
  enabled: boolean;
  directory?: string;
}): Promise<void> {
  const configPath = resolveOpenCodeRouterConfigPath();
  const current = await readOpenCodeRouterConfigFile(configPath);
  const channels = ensurePlainObject(current.channels);
  const nostr = ensurePlainObject(channels.nostr);
  const id = normalizeOpenCodeRouterIdentityId(identity.id);
  const webhookUrl = identity.webhookUrl.trim();
  const directory = typeof identity.directory === "string" ? identity.directory.trim() : "";
  if (!webhookUrl) throw new ApiError(400, "token_required", "Nostr webhookUrl is required");
  const accountsRaw = (nostr as any).accounts;
  const accounts = Array.isArray(accountsRaw) ? (accountsRaw as unknown[]) : [];
  const nextAccounts: Array<Record<string, unknown>> = [];
  let found = false;
  for (const entry of accounts) {
    if (!entry || typeof entry !== "object" || Array.isArray(entry)) continue;
    const record = entry as Record<string, unknown>;
    const entryId = normalizeOpenCodeRouterIdentityId(record.id);
    if (entryId !== id) { nextAccounts.push(record); continue; }
    found = true;
    const prevDir = typeof record.directory === "string" ? record.directory.trim() : "";
    const nextDir = directory || prevDir;
    nextAccounts.push({ id, webhookUrl, enabled: identity.enabled, ...(nextDir ? { directory: nextDir } : {}) });
  }
  if (!found) nextAccounts.push({ id, webhookUrl, enabled: identity.enabled, ...(directory ? { directory } : {}) });
  const next: OpenCodeRouterConfigFile = { ...current, channels: { ...channels, nostr: { ...nostr, enabled: true, accounts: nextAccounts } } };
  await writeOpenCodeRouterConfigFile(configPath, next);
}

async function deleteOpenCodeRouterNostrIdentity(idRaw: string): Promise<boolean> {
  const id = normalizeOpenCodeRouterIdentityId(idRaw);
  const configPath = resolveOpenCodeRouterConfigPath();
  const current = await readOpenCodeRouterConfigFile(configPath);
  const channels = ensurePlainObject(current.channels);
  const nostr = ensurePlainObject(channels.nostr);
  const accountsRaw = (nostr as any).accounts;
  const accounts = Array.isArray(accountsRaw) ? (accountsRaw as unknown[]) : [];
  const nextAccounts: Array<Record<string, unknown>> = [];
  let deleted = false;
  for (const entry of accounts) {
    if (!entry || typeof entry !== "object" || Array.isArray(entry)) continue;
    const record = entry as Record<string, unknown>;
    const entryId = normalizeOpenCodeRouterIdentityId(record.id);
    if (entryId === id) { deleted = true; continue; }
    nextAccounts.push(record);
  }
  const next: OpenCodeRouterConfigFile = { ...current, channels: { ...channels, nostr: { ...nostr, accounts: nextAccounts } } };
  await writeOpenCodeRouterConfigFile(configPath, next);
  return deleted;
}

async function persistOpenCodeRouterMumbleIdentity(identity: {
  id: string;
  webhookUrl: string;
  enabled: boolean;
  directory?: string;
}): Promise<void> {
  const configPath = resolveOpenCodeRouterConfigPath();
  const current = await readOpenCodeRouterConfigFile(configPath);
  const channels = ensurePlainObject(current.channels);
  const mumble = ensurePlainObject(channels.mumble);
  const id = normalizeOpenCodeRouterIdentityId(identity.id);
  const webhookUrl = identity.webhookUrl.trim();
  const directory = typeof identity.directory === "string" ? identity.directory.trim() : "";
  if (!webhookUrl) throw new ApiError(400, "token_required", "Mumble webhookUrl is required");
  const accountsRaw = (mumble as any).accounts;
  const accounts = Array.isArray(accountsRaw) ? (accountsRaw as unknown[]) : [];
  const nextAccounts: Array<Record<string, unknown>> = [];
  let found = false;
  for (const entry of accounts) {
    if (!entry || typeof entry !== "object" || Array.isArray(entry)) continue;
    const record = entry as Record<string, unknown>;
    const entryId = normalizeOpenCodeRouterIdentityId(record.id);
    if (entryId !== id) { nextAccounts.push(record); continue; }
    found = true;
    const prevDir = typeof record.directory === "string" ? record.directory.trim() : "";
    const nextDir = directory || prevDir;
    nextAccounts.push({ id, webhookUrl, enabled: identity.enabled, ...(nextDir ? { directory: nextDir } : {}) });
  }
  if (!found) nextAccounts.push({ id, webhookUrl, enabled: identity.enabled, ...(directory ? { directory } : {}) });
  const next: OpenCodeRouterConfigFile = { ...current, channels: { ...channels, mumble: { ...mumble, enabled: true, accounts: nextAccounts } } };
  await writeOpenCodeRouterConfigFile(configPath, next);
}

async function deleteOpenCodeRouterMumbleIdentity(idRaw: string): Promise<boolean> {
  const id = normalizeOpenCodeRouterIdentityId(idRaw);
  const configPath = resolveOpenCodeRouterConfigPath();
  const current = await readOpenCodeRouterConfigFile(configPath);
  const channels = ensurePlainObject(current.channels);
  const mumble = ensurePlainObject(channels.mumble);
  const accountsRaw = (mumble as any).accounts;
  const accounts = Array.isArray(accountsRaw) ? (accountsRaw as unknown[]) : [];
  const nextAccounts: Array<Record<string, unknown>> = [];
  let deleted = false;
  for (const entry of accounts) {
    if (!entry || typeof entry !== "object" || Array.isArray(entry)) continue;
    const record = entry as Record<string, unknown>;
    const entryId = normalizeOpenCodeRouterIdentityId(record.id);
    if (entryId === id) { deleted = true; continue; }
    nextAccounts.push(record);
  }
  const next: OpenCodeRouterConfigFile = { ...current, channels: { ...channels, mumble: { ...mumble, accounts: nextAccounts } } };
  await writeOpenCodeRouterConfigFile(configPath, next);
  return deleted;
}

async function persistOpenCodeRouterNextcloudTalkIdentity(identity: {
  id: string;
  webhookUrl: string;
  enabled: boolean;
  directory?: string;
}): Promise<void> {
  const configPath = resolveOpenCodeRouterConfigPath();
  const current = await readOpenCodeRouterConfigFile(configPath);
  const channels = ensurePlainObject(current.channels);
  const nextcloudtalk = ensurePlainObject(channels.nextcloudtalk);
  const id = normalizeOpenCodeRouterIdentityId(identity.id);
  const webhookUrl = identity.webhookUrl.trim();
  const directory = typeof identity.directory === "string" ? identity.directory.trim() : "";
  if (!webhookUrl) throw new ApiError(400, "token_required", "Nextcloud Talk webhookUrl is required");
  const accountsRaw = (nextcloudtalk as any).accounts;
  const accounts = Array.isArray(accountsRaw) ? (accountsRaw as unknown[]) : [];
  const nextAccounts: Array<Record<string, unknown>> = [];
  let found = false;
  for (const entry of accounts) {
    if (!entry || typeof entry !== "object" || Array.isArray(entry)) continue;
    const record = entry as Record<string, unknown>;
    const entryId = normalizeOpenCodeRouterIdentityId(record.id);
    if (entryId !== id) { nextAccounts.push(record); continue; }
    found = true;
    const prevDir = typeof record.directory === "string" ? record.directory.trim() : "";
    const nextDir = directory || prevDir;
    nextAccounts.push({ id, webhookUrl, enabled: identity.enabled, ...(nextDir ? { directory: nextDir } : {}) });
  }
  if (!found) nextAccounts.push({ id, webhookUrl, enabled: identity.enabled, ...(directory ? { directory } : {}) });
  const next: OpenCodeRouterConfigFile = { ...current, channels: { ...channels, nextcloudtalk: { ...nextcloudtalk, enabled: true, accounts: nextAccounts } } };
  await writeOpenCodeRouterConfigFile(configPath, next);
}

async function deleteOpenCodeRouterNextcloudTalkIdentity(idRaw: string): Promise<boolean> {
  const id = normalizeOpenCodeRouterIdentityId(idRaw);
  const configPath = resolveOpenCodeRouterConfigPath();
  const current = await readOpenCodeRouterConfigFile(configPath);
  const channels = ensurePlainObject(current.channels);
  const nextcloudtalk = ensurePlainObject(channels.nextcloudtalk);
  const accountsRaw = (nextcloudtalk as any).accounts;
  const accounts = Array.isArray(accountsRaw) ? (accountsRaw as unknown[]) : [];
  const nextAccounts: Array<Record<string, unknown>> = [];
  let deleted = false;
  for (const entry of accounts) {
    if (!entry || typeof entry !== "object" || Array.isArray(entry)) continue;
    const record = entry as Record<string, unknown>;
    const entryId = normalizeOpenCodeRouterIdentityId(record.id);
    if (entryId === id) { deleted = true; continue; }
    nextAccounts.push(record);
  }
  const next: OpenCodeRouterConfigFile = { ...current, channels: { ...channels, nextcloudtalk: { ...nextcloudtalk, accounts: nextAccounts } } };
  await writeOpenCodeRouterConfigFile(configPath, next);
  return deleted;
}

async function persistOpenCodeRouterRocketChatIdentity(identity: {
  id: string;
  webhookUrl: string;
  enabled: boolean;
  directory?: string;
}): Promise<void> {
  const configPath = resolveOpenCodeRouterConfigPath();
  const current = await readOpenCodeRouterConfigFile(configPath);
  const channels = ensurePlainObject(current.channels);
  const rocketchat = ensurePlainObject(channels.rocketchat);
  const id = normalizeOpenCodeRouterIdentityId(identity.id);
  const webhookUrl = identity.webhookUrl.trim();
  const directory = typeof identity.directory === "string" ? identity.directory.trim() : "";
  if (!webhookUrl) throw new ApiError(400, "token_required", "Rocket.Chat webhookUrl is required");
  const accountsRaw = (rocketchat as any).accounts;
  const accounts = Array.isArray(accountsRaw) ? (accountsRaw as unknown[]) : [];
  const nextAccounts: Array<Record<string, unknown>> = [];
  let found = false;
  for (const entry of accounts) {
    if (!entry || typeof entry !== "object" || Array.isArray(entry)) continue;
    const record = entry as Record<string, unknown>;
    const entryId = normalizeOpenCodeRouterIdentityId(record.id);
    if (entryId !== id) { nextAccounts.push(record); continue; }
    found = true;
    const prevDir = typeof record.directory === "string" ? record.directory.trim() : "";
    const nextDir = directory || prevDir;
    nextAccounts.push({ id, webhookUrl, enabled: identity.enabled, ...(nextDir ? { directory: nextDir } : {}) });
  }
  if (!found) nextAccounts.push({ id, webhookUrl, enabled: identity.enabled, ...(directory ? { directory } : {}) });
  const next: OpenCodeRouterConfigFile = { ...current, channels: { ...channels, rocketchat: { ...rocketchat, enabled: true, accounts: nextAccounts } } };
  await writeOpenCodeRouterConfigFile(configPath, next);
}

async function deleteOpenCodeRouterRocketChatIdentity(idRaw: string): Promise<boolean> {
  const id = normalizeOpenCodeRouterIdentityId(idRaw);
  const configPath = resolveOpenCodeRouterConfigPath();
  const current = await readOpenCodeRouterConfigFile(configPath);
  const channels = ensurePlainObject(current.channels);
  const rocketchat = ensurePlainObject(channels.rocketchat);
  const accountsRaw = (rocketchat as any).accounts;
  const accounts = Array.isArray(accountsRaw) ? (accountsRaw as unknown[]) : [];
  const nextAccounts: Array<Record<string, unknown>> = [];
  let deleted = false;
  for (const entry of accounts) {
    if (!entry || typeof entry !== "object" || Array.isArray(entry)) continue;
    const record = entry as Record<string, unknown>;
    const entryId = normalizeOpenCodeRouterIdentityId(record.id);
    if (entryId === id) { deleted = true; continue; }
    nextAccounts.push(record);
  }
  const next: OpenCodeRouterConfigFile = { ...current, channels: { ...channels, rocketchat: { ...rocketchat, accounts: nextAccounts } } };
  await writeOpenCodeRouterConfigFile(configPath, next);
  return deleted;
}

async function persistOpenCodeRouterNtfyIdentity(identity: { id: string; webhookUrl: string; enabled: boolean; directory?: string; }): Promise<void> {
  const configPath = resolveOpenCodeRouterConfigPath(); const current = await readOpenCodeRouterConfigFile(configPath); const channels = ensurePlainObject(current.channels); const ntfy = ensurePlainObject(channels.ntfy);
  const id = normalizeOpenCodeRouterIdentityId(identity.id); const webhookUrl = identity.webhookUrl.trim(); const directory = typeof identity.directory === "string" ? identity.directory.trim() : ""; if (!webhookUrl) throw new ApiError(400, "token_required", "Ntfy webhookUrl is required");
  const accountsRaw = (ntfy as any).accounts; const accounts = Array.isArray(accountsRaw) ? (accountsRaw as unknown[]) : []; const nextAccounts: Array<Record<string, unknown>> = []; let found = false;
  for (const entry of accounts) { if (!entry || typeof entry !== "object" || Array.isArray(entry)) continue; const record = entry as Record<string, unknown>; const entryId = normalizeOpenCodeRouterIdentityId(record.id); if (entryId !== id) { nextAccounts.push(record); continue; } found = true; const prevDir = typeof record.directory === "string" ? record.directory.trim() : ""; const nextDir = directory || prevDir; nextAccounts.push({ id, webhookUrl, enabled: identity.enabled, ...(nextDir ? { directory: nextDir } : {}) }); }
  if (!found) nextAccounts.push({ id, webhookUrl, enabled: identity.enabled, ...(directory ? { directory } : {}) });
  const next: OpenCodeRouterConfigFile = { ...current, channels: { ...channels, ntfy: { ...ntfy, enabled: true, accounts: nextAccounts } } }; await writeOpenCodeRouterConfigFile(configPath, next);
}
async function deleteOpenCodeRouterNtfyIdentity(idRaw: string): Promise<boolean> {
  const id = normalizeOpenCodeRouterIdentityId(idRaw); const configPath = resolveOpenCodeRouterConfigPath(); const current = await readOpenCodeRouterConfigFile(configPath); const channels = ensurePlainObject(current.channels); const ntfy = ensurePlainObject(channels.ntfy);
  const accountsRaw = (ntfy as any).accounts; const accounts = Array.isArray(accountsRaw) ? (accountsRaw as unknown[]) : []; const nextAccounts: Array<Record<string, unknown>> = []; let deleted = false;
  for (const entry of accounts) { if (!entry || typeof entry !== "object" || Array.isArray(entry)) continue; const record = entry as Record<string, unknown>; const entryId = normalizeOpenCodeRouterIdentityId(record.id); if (entryId === id) { deleted = true; continue; } nextAccounts.push(record); }
  const next: OpenCodeRouterConfigFile = { ...current, channels: { ...channels, ntfy: { ...ntfy, accounts: nextAccounts } } }; await writeOpenCodeRouterConfigFile(configPath, next); return deleted;
}

async function persistOpenCodeRouterGotifyIdentity(identity: { id: string; webhookUrl: string; enabled: boolean; directory?: string; }): Promise<void> {
  const configPath = resolveOpenCodeRouterConfigPath(); const current = await readOpenCodeRouterConfigFile(configPath); const channels = ensurePlainObject(current.channels); const gotify = ensurePlainObject(channels.gotify);
  const id = normalizeOpenCodeRouterIdentityId(identity.id); const webhookUrl = identity.webhookUrl.trim(); const directory = typeof identity.directory === "string" ? identity.directory.trim() : ""; if (!webhookUrl) throw new ApiError(400, "token_required", "Gotify webhookUrl is required");
  const accountsRaw = (gotify as any).accounts; const accounts = Array.isArray(accountsRaw) ? (accountsRaw as unknown[]) : []; const nextAccounts: Array<Record<string, unknown>> = []; let found = false;
  for (const entry of accounts) { if (!entry || typeof entry !== "object" || Array.isArray(entry)) continue; const record = entry as Record<string, unknown>; const entryId = normalizeOpenCodeRouterIdentityId(record.id); if (entryId !== id) { nextAccounts.push(record); continue; } found = true; const prevDir = typeof record.directory === "string" ? record.directory.trim() : ""; const nextDir = directory || prevDir; nextAccounts.push({ id, webhookUrl, enabled: identity.enabled, ...(nextDir ? { directory: nextDir } : {}) }); }
  if (!found) nextAccounts.push({ id, webhookUrl, enabled: identity.enabled, ...(directory ? { directory } : {}) });
  const next: OpenCodeRouterConfigFile = { ...current, channels: { ...channels, gotify: { ...gotify, enabled: true, accounts: nextAccounts } } }; await writeOpenCodeRouterConfigFile(configPath, next);
}
async function deleteOpenCodeRouterGotifyIdentity(idRaw: string): Promise<boolean> {
  const id = normalizeOpenCodeRouterIdentityId(idRaw); const configPath = resolveOpenCodeRouterConfigPath(); const current = await readOpenCodeRouterConfigFile(configPath); const channels = ensurePlainObject(current.channels); const gotify = ensurePlainObject(channels.gotify);
  const accountsRaw = (gotify as any).accounts; const accounts = Array.isArray(accountsRaw) ? (accountsRaw as unknown[]) : []; const nextAccounts: Array<Record<string, unknown>> = []; let deleted = false;
  for (const entry of accounts) { if (!entry || typeof entry !== "object" || Array.isArray(entry)) continue; const record = entry as Record<string, unknown>; const entryId = normalizeOpenCodeRouterIdentityId(record.id); if (entryId === id) { deleted = true; continue; } nextAccounts.push(record); }
  const next: OpenCodeRouterConfigFile = { ...current, channels: { ...channels, gotify: { ...gotify, accounts: nextAccounts } } }; await writeOpenCodeRouterConfigFile(configPath, next); return deleted;
}

async function persistOpenCodeRouterPumbleIdentity(identity: { id: string; webhookUrl: string; enabled: boolean; directory?: string; }): Promise<void> {
  const configPath = resolveOpenCodeRouterConfigPath(); const current = await readOpenCodeRouterConfigFile(configPath); const channels = ensurePlainObject(current.channels); const pumble = ensurePlainObject(channels.pumble);
  const id = normalizeOpenCodeRouterIdentityId(identity.id); const webhookUrl = identity.webhookUrl.trim(); const directory = typeof identity.directory === "string" ? identity.directory.trim() : ""; if (!webhookUrl) throw new ApiError(400, "token_required", "Pumble webhookUrl is required");
  const accountsRaw = (pumble as any).accounts; const accounts = Array.isArray(accountsRaw) ? (accountsRaw as unknown[]) : []; const nextAccounts: Array<Record<string, unknown>> = []; let found = false;
  for (const entry of accounts) { if (!entry || typeof entry !== "object" || Array.isArray(entry)) continue; const record = entry as Record<string, unknown>; const entryId = normalizeOpenCodeRouterIdentityId(record.id); if (entryId !== id) { nextAccounts.push(record); continue; } found = true; const prevDir = typeof record.directory === "string" ? record.directory.trim() : ""; const nextDir = directory || prevDir; nextAccounts.push({ id, webhookUrl, enabled: identity.enabled, ...(nextDir ? { directory: nextDir } : {}) }); }
  if (!found) nextAccounts.push({ id, webhookUrl, enabled: identity.enabled, ...(directory ? { directory } : {}) });
  const next: OpenCodeRouterConfigFile = { ...current, channels: { ...channels, pumble: { ...pumble, enabled: true, accounts: nextAccounts } } }; await writeOpenCodeRouterConfigFile(configPath, next);
}
async function deleteOpenCodeRouterPumbleIdentity(idRaw: string): Promise<boolean> {
  const id = normalizeOpenCodeRouterIdentityId(idRaw); const configPath = resolveOpenCodeRouterConfigPath(); const current = await readOpenCodeRouterConfigFile(configPath); const channels = ensurePlainObject(current.channels); const pumble = ensurePlainObject(channels.pumble);
  const accountsRaw = (pumble as any).accounts; const accounts = Array.isArray(accountsRaw) ? (accountsRaw as unknown[]) : []; const nextAccounts: Array<Record<string, unknown>> = []; let deleted = false;
  for (const entry of accounts) { if (!entry || typeof entry !== "object" || Array.isArray(entry)) continue; const record = entry as Record<string, unknown>; const entryId = normalizeOpenCodeRouterIdentityId(record.id); if (entryId === id) { deleted = true; continue; } nextAccounts.push(record); }
  const next: OpenCodeRouterConfigFile = { ...current, channels: { ...channels, pumble: { ...pumble, accounts: nextAccounts } } }; await writeOpenCodeRouterConfigFile(configPath, next); return deleted;
}

async function persistOpenCodeRouterFlockIdentity(identity: { id: string; webhookUrl: string; enabled: boolean; directory?: string; }): Promise<void> {
  const configPath = resolveOpenCodeRouterConfigPath(); const current = await readOpenCodeRouterConfigFile(configPath); const channels = ensurePlainObject(current.channels); const flock = ensurePlainObject(channels.flock);
  const id = normalizeOpenCodeRouterIdentityId(identity.id); const webhookUrl = identity.webhookUrl.trim(); const directory = typeof identity.directory === "string" ? identity.directory.trim() : ""; if (!webhookUrl) throw new ApiError(400, "token_required", "Flock webhookUrl is required");
  const accountsRaw = (flock as any).accounts; const accounts = Array.isArray(accountsRaw) ? (accountsRaw as unknown[]) : []; const nextAccounts: Array<Record<string, unknown>> = []; let found = false;
  for (const entry of accounts) { if (!entry || typeof entry !== "object" || Array.isArray(entry)) continue; const record = entry as Record<string, unknown>; const entryId = normalizeOpenCodeRouterIdentityId(record.id); if (entryId !== id) { nextAccounts.push(record); continue; } found = true; const prevDir = typeof record.directory === "string" ? record.directory.trim() : ""; const nextDir = directory || prevDir; nextAccounts.push({ id, webhookUrl, enabled: identity.enabled, ...(nextDir ? { directory: nextDir } : {}) }); }
  if (!found) nextAccounts.push({ id, webhookUrl, enabled: identity.enabled, ...(directory ? { directory } : {}) });
  const next: OpenCodeRouterConfigFile = { ...current, channels: { ...channels, flock: { ...flock, enabled: true, accounts: nextAccounts } } }; await writeOpenCodeRouterConfigFile(configPath, next);
}
async function deleteOpenCodeRouterFlockIdentity(idRaw: string): Promise<boolean> {
  const id = normalizeOpenCodeRouterIdentityId(idRaw); const configPath = resolveOpenCodeRouterConfigPath(); const current = await readOpenCodeRouterConfigFile(configPath); const channels = ensurePlainObject(current.channels); const flock = ensurePlainObject(channels.flock);
  const accountsRaw = (flock as any).accounts; const accounts = Array.isArray(accountsRaw) ? (accountsRaw as unknown[]) : []; const nextAccounts: Array<Record<string, unknown>> = []; let deleted = false;
  for (const entry of accounts) { if (!entry || typeof entry !== "object" || Array.isArray(entry)) continue; const record = entry as Record<string, unknown>; const entryId = normalizeOpenCodeRouterIdentityId(record.id); if (entryId === id) { deleted = true; continue; } nextAccounts.push(record); }
  const next: OpenCodeRouterConfigFile = { ...current, channels: { ...channels, flock: { ...flock, accounts: nextAccounts } } }; await writeOpenCodeRouterConfigFile(configPath, next); return deleted;
}

async function persistOpenCodeRouterTwistIdentity(identity: { id: string; webhookUrl: string; enabled: boolean; directory?: string; }): Promise<void> {
  const configPath = resolveOpenCodeRouterConfigPath(); const current = await readOpenCodeRouterConfigFile(configPath); const channels = ensurePlainObject(current.channels); const twist = ensurePlainObject(channels.twist);
  const id = normalizeOpenCodeRouterIdentityId(identity.id); const webhookUrl = identity.webhookUrl.trim(); const directory = typeof identity.directory === "string" ? identity.directory.trim() : ""; if (!webhookUrl) throw new ApiError(400, "token_required", "Twist webhookUrl is required");
  const accountsRaw = (twist as any).accounts; const accounts = Array.isArray(accountsRaw) ? (accountsRaw as unknown[]) : []; const nextAccounts: Array<Record<string, unknown>> = []; let found = false;
  for (const entry of accounts) { if (!entry || typeof entry !== "object" || Array.isArray(entry)) continue; const record = entry as Record<string, unknown>; const entryId = normalizeOpenCodeRouterIdentityId(record.id); if (entryId !== id) { nextAccounts.push(record); continue; } found = true; const prevDir = typeof record.directory === "string" ? record.directory.trim() : ""; const nextDir = directory || prevDir; nextAccounts.push({ id, webhookUrl, enabled: identity.enabled, ...(nextDir ? { directory: nextDir } : {}) }); }
  if (!found) nextAccounts.push({ id, webhookUrl, enabled: identity.enabled, ...(directory ? { directory } : {}) });
  const next: OpenCodeRouterConfigFile = { ...current, channels: { ...channels, twist: { ...twist, enabled: true, accounts: nextAccounts } } }; await writeOpenCodeRouterConfigFile(configPath, next);
}
async function deleteOpenCodeRouterTwistIdentity(idRaw: string): Promise<boolean> {
  const id = normalizeOpenCodeRouterIdentityId(idRaw); const configPath = resolveOpenCodeRouterConfigPath(); const current = await readOpenCodeRouterConfigFile(configPath); const channels = ensurePlainObject(current.channels); const twist = ensurePlainObject(channels.twist);
  const accountsRaw = (twist as any).accounts; const accounts = Array.isArray(accountsRaw) ? (accountsRaw as unknown[]) : []; const nextAccounts: Array<Record<string, unknown>> = []; let deleted = false;
  for (const entry of accounts) { if (!entry || typeof entry !== "object" || Array.isArray(entry)) continue; const record = entry as Record<string, unknown>; const entryId = normalizeOpenCodeRouterIdentityId(record.id); if (entryId === id) { deleted = true; continue; } nextAccounts.push(record); }
  const next: OpenCodeRouterConfigFile = { ...current, channels: { ...channels, twist: { ...twist, accounts: nextAccounts } } }; await writeOpenCodeRouterConfigFile(configPath, next); return deleted;
}

async function persistOpenCodeRouterDingTalkIdentity(identity: { id: string; webhookUrl: string; enabled: boolean; directory?: string; }): Promise<void> {
  const configPath = resolveOpenCodeRouterConfigPath(); const current = await readOpenCodeRouterConfigFile(configPath); const channels = ensurePlainObject(current.channels); const dingtalk = ensurePlainObject(channels.dingtalk);
  const id = normalizeOpenCodeRouterIdentityId(identity.id); const webhookUrl = identity.webhookUrl.trim(); const directory = typeof identity.directory === "string" ? identity.directory.trim() : ""; if (!webhookUrl) throw new ApiError(400, "token_required", "DingTalk webhookUrl is required");
  const accountsRaw = (dingtalk as any).accounts; const accounts = Array.isArray(accountsRaw) ? (accountsRaw as unknown[]) : []; const nextAccounts: Array<Record<string, unknown>> = []; let found = false;
  for (const entry of accounts) { if (!entry || typeof entry !== "object" || Array.isArray(entry)) continue; const record = entry as Record<string, unknown>; const entryId = normalizeOpenCodeRouterIdentityId(record.id); if (entryId !== id) { nextAccounts.push(record); continue; } found = true; const prevDir = typeof record.directory === "string" ? record.directory.trim() : ""; const nextDir = directory || prevDir; nextAccounts.push({ id, webhookUrl, enabled: identity.enabled, ...(nextDir ? { directory: nextDir } : {}) }); }
  if (!found) nextAccounts.push({ id, webhookUrl, enabled: identity.enabled, ...(directory ? { directory } : {}) });
  const next: OpenCodeRouterConfigFile = { ...current, channels: { ...channels, dingtalk: { ...dingtalk, enabled: true, accounts: nextAccounts } } }; await writeOpenCodeRouterConfigFile(configPath, next);
}
async function deleteOpenCodeRouterDingTalkIdentity(idRaw: string): Promise<boolean> {
  const id = normalizeOpenCodeRouterIdentityId(idRaw); const configPath = resolveOpenCodeRouterConfigPath(); const current = await readOpenCodeRouterConfigFile(configPath); const channels = ensurePlainObject(current.channels); const dingtalk = ensurePlainObject(channels.dingtalk);
  const accountsRaw = (dingtalk as any).accounts; const accounts = Array.isArray(accountsRaw) ? (accountsRaw as unknown[]) : []; const nextAccounts: Array<Record<string, unknown>> = []; let deleted = false;
  for (const entry of accounts) { if (!entry || typeof entry !== "object" || Array.isArray(entry)) continue; const record = entry as Record<string, unknown>; const entryId = normalizeOpenCodeRouterIdentityId(record.id); if (entryId === id) { deleted = true; continue; } nextAccounts.push(record); }
  const next: OpenCodeRouterConfigFile = { ...current, channels: { ...channels, dingtalk: { ...dingtalk, accounts: nextAccounts } } }; await writeOpenCodeRouterConfigFile(configPath, next); return deleted;
}

async function persistOpenCodeRouterZaloIdentity(identity: { id: string; webhookUrl: string; enabled: boolean; directory?: string; }): Promise<void> {
  const configPath = resolveOpenCodeRouterConfigPath(); const current = await readOpenCodeRouterConfigFile(configPath); const channels = ensurePlainObject(current.channels); const zalo = ensurePlainObject(channels.zalo);
  const id = normalizeOpenCodeRouterIdentityId(identity.id); const webhookUrl = identity.webhookUrl.trim(); const directory = typeof identity.directory === "string" ? identity.directory.trim() : ""; if (!webhookUrl) throw new ApiError(400, "token_required", "Zalo webhookUrl is required");
  const accountsRaw = (zalo as any).accounts; const accounts = Array.isArray(accountsRaw) ? (accountsRaw as unknown[]) : []; const nextAccounts: Array<Record<string, unknown>> = []; let found = false;
  for (const entry of accounts) { if (!entry || typeof entry !== "object" || Array.isArray(entry)) continue; const record = entry as Record<string, unknown>; const entryId = normalizeOpenCodeRouterIdentityId(record.id); if (entryId !== id) { nextAccounts.push(record); continue; } found = true; const prevDir = typeof record.directory === "string" ? record.directory.trim() : ""; const nextDir = directory || prevDir; nextAccounts.push({ id, webhookUrl, enabled: identity.enabled, ...(nextDir ? { directory: nextDir } : {}) }); }
  if (!found) nextAccounts.push({ id, webhookUrl, enabled: identity.enabled, ...(directory ? { directory } : {}) });
  const next: OpenCodeRouterConfigFile = { ...current, channels: { ...channels, zalo: { ...zalo, enabled: true, accounts: nextAccounts } } }; await writeOpenCodeRouterConfigFile(configPath, next);
}
async function deleteOpenCodeRouterZaloIdentity(idRaw: string): Promise<boolean> {
  const id = normalizeOpenCodeRouterIdentityId(idRaw); const configPath = resolveOpenCodeRouterConfigPath(); const current = await readOpenCodeRouterConfigFile(configPath); const channels = ensurePlainObject(current.channels); const zalo = ensurePlainObject(channels.zalo);
  const accountsRaw = (zalo as any).accounts; const accounts = Array.isArray(accountsRaw) ? (accountsRaw as unknown[]) : []; const nextAccounts: Array<Record<string, unknown>> = []; let deleted = false;
  for (const entry of accounts) { if (!entry || typeof entry !== "object" || Array.isArray(entry)) continue; const record = entry as Record<string, unknown>; const entryId = normalizeOpenCodeRouterIdentityId(record.id); if (entryId === id) { deleted = true; continue; } nextAccounts.push(record); }
  const next: OpenCodeRouterConfigFile = { ...current, channels: { ...channels, zalo: { ...zalo, accounts: nextAccounts } } }; await writeOpenCodeRouterConfigFile(configPath, next); return deleted;
}

type OpenCodeRouterApplyAttempt = {
  applied: boolean;
  port: number;
  hosts: string[];
  host?: string;
  status?: number;
  error?: string;
  body?: unknown;
};

async function tryPostOpenCodeRouterHealth(
  pathname: string,
  payload: unknown,
  options: { port: number; requestHost?: string | null; timeoutMs: number },
): Promise<OpenCodeRouterApplyAttempt> {
  const candidates = Array.from(
    new Set(
      ["127.0.0.1", options.requestHost].filter(
        (host): host is string => Boolean(host && host.trim()),
      ),
    ),
  );
  const port = options.port;

  let lastError: OpenCodeRouterApplyAttempt | null = null;
  for (const host of candidates) {
    const url = `http://${host}:${port}${pathname}`;
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), options.timeoutMs);
    try {
      const response = await fetch(url, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload),
        signal: controller.signal,
      });
      clearTimeout(timer);

      const text = await response.text();
      const parsed = parseJsonResponse(text);

      if (response.ok) {
        return {
          applied: true,
          port,
          hosts: candidates,
          host,
          status: response.status,
          body: parsed,
        };
      }

      const detail =
        typeof parsed === "object" && parsed && "error" in parsed
          ? String((parsed as Record<string, unknown>).error)
          : response.statusText || "OpenCodeRouter request failed";
      lastError = {
        applied: false,
        port,
        hosts: candidates,
        host,
        status: response.status,
        error: detail,
        body: parsed,
      };
    } catch (error) {
      clearTimeout(timer);
      const message =
        error instanceof Error && error.name === "AbortError"
          ? `Timeout after ${options.timeoutMs}ms`
          : String(error);
      lastError = {
        applied: false,
        port,
        hosts: candidates,
        host,
        error: message,
      };
    }
  }

  return (
    lastError ?? {
      applied: false,
      port,
      hosts: candidates,
      error: "OpenCodeRouter health server is unavailable",
    }
  );
}

async function tryFetchOpenCodeRouterHealth(
  method: "GET" | "DELETE",
  pathname: string,
  options: { port: number; requestHost?: string | null; timeoutMs: number },
): Promise<OpenCodeRouterApplyAttempt> {
  const candidates = Array.from(
    new Set(
      ["127.0.0.1", options.requestHost].filter(
        (host): host is string => Boolean(host && host.trim()),
      ),
    ),
  );
  const port = options.port;

  let lastError: OpenCodeRouterApplyAttempt | null = null;
  for (const host of candidates) {
    const url = `http://${host}:${port}${pathname}`;
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), options.timeoutMs);
    try {
      const response = await fetch(url, {
        method,
        headers: { "Content-Type": "application/json" },
        signal: controller.signal,
      });
      clearTimeout(timer);

      const text = await response.text();
      const parsed = parseJsonResponse(text);

      if (response.ok) {
        return {
          applied: true,
          port,
          hosts: candidates,
          host,
          status: response.status,
          body: parsed,
        };
      }

      const detail =
        typeof parsed === "object" && parsed && "error" in parsed
          ? String((parsed as Record<string, unknown>).error)
          : response.statusText || "OpenCodeRouter request failed";
      lastError = {
        applied: false,
        port,
        hosts: candidates,
        host,
        status: response.status,
        error: detail,
        body: parsed,
      };
    } catch (error) {
      clearTimeout(timer);
      const message =
        error instanceof Error && error.name === "AbortError"
          ? `Timeout after ${options.timeoutMs}ms`
          : String(error);
      lastError = {
        applied: false,
        port,
        hosts: candidates,
        host,
        error: message,
      };
    }
  }

  return (
    lastError ?? {
      applied: false,
      port,
      hosts: candidates,
      error: "OpenCodeRouter health server is unavailable",
    }
  );
}

async function updateOpenCodeRouterTelegramToken(
  token: string,
  healthPortOverride?: number | null,
  requestHost?: string | null,
): Promise<Record<string, unknown>> {
  // Always persist first so the token is saved even if opencodeRouter is offline.
  await persistOpenCodeRouterTelegramToken(token);

  const port = healthPortOverride ?? resolveOpenCodeRouterHealthPort();
  const apply = await tryPostOpenCodeRouterHealth(
    "/config/telegram-token",
    { token },
    { port, requestHost, timeoutMs: 3_000 },
  );

  const response: Record<string, unknown> = {
    ok: true,
    persisted: true,
    applied: apply.applied,
    telegram: { configured: true, enabled: true },
  };

  const bot = await fetchTelegramBotInfo(token);
  if (bot) {
    (response.telegram as Record<string, unknown>).bot = bot;
  }

  // Prefer opencodeRouter's response payload when available.
  if (apply.body && typeof apply.body === "object") {
    const record = apply.body as Record<string, unknown>;
    if (record.telegram && typeof record.telegram === "object") {
      response.telegram = record.telegram;
    }
  }

  // If opencodeRouter reports apply status, reflect it at the top-level.
  let telegramStarting = false;
  if (response.telegram && typeof response.telegram === "object") {
    const telegram = response.telegram as Record<string, unknown>;
    if (typeof telegram.applied === "boolean") {
      response.applied = telegram.applied;
    }
    if (typeof telegram.starting === "boolean") {
      telegramStarting = telegram.starting;
    }
    if (!response.applyError && typeof telegram.error === "string" && telegram.error.trim()) {
      response.applyError = telegram.error;
    }
  }

  if (!apply.applied) {
    response.applyError = (typeof response.applyError === "string" && response.applyError.trim())
      ? response.applyError
      : apply.error ?? "OpenCodeRouter did not apply the update";
    if (typeof apply.status === "number") response.applyStatus = apply.status;
  } else if (response.applied === false && !telegramStarting && !response.applyError) {
    response.applyError = "OpenCodeRouter did not apply the update";
  }

  return response;
}

function getRuntimeControlConfig(): { baseUrl: string; token: string } | null {
  const baseUrl = process.env.OPENWORK_CONTROL_BASE_URL?.trim() ?? "";
  const token = process.env.OPENWORK_CONTROL_TOKEN?.trim() ?? "";
  if (!baseUrl || !token) return null;
  return { baseUrl: baseUrl.replace(/\/+$/, ""), token };
}

async function fetchRuntimeControl(path: string, init?: { method?: string; body?: unknown }) {
  const control = getRuntimeControlConfig();
  if (!control) {
    throw new ApiError(501, "runtime_upgrade_unavailable", "Worker runtime control is not configured on this host");
  }
  const response = await fetch(`${control.baseUrl}${path}`, {
    method: init?.method ?? "GET",
    headers: {
      "Content-Type": "application/json",
      Authorization: `Bearer ${control.token}`,
    },
    body: init?.body === undefined ? undefined : JSON.stringify(init.body),
  });
  const text = await response.text();
  const json = text ? JSON.parse(text) : null;
  if (!response.ok) {
    throw new ApiError(response.status, "runtime_upgrade_failed", "Worker runtime control request failed", json);
  }
  return json;
}

async function updateOpenCodeRouterSlackTokens(
  botToken: string,
  appToken: string,
  healthPortOverride?: number | null,
  requestHost?: string | null,
): Promise<Record<string, unknown>> {
  await persistOpenCodeRouterSlackTokens(botToken, appToken);

  const port = healthPortOverride ?? resolveOpenCodeRouterHealthPort();
  const apply = await tryPostOpenCodeRouterHealth(
    "/config/slack-tokens",
    { botToken, appToken },
    { port, requestHost, timeoutMs: 3_000 },
  );

  const response: Record<string, unknown> = {
    ok: true,
    persisted: true,
    applied: apply.applied,
    slack: { configured: true, enabled: true },
  };

  if (apply.body && typeof apply.body === "object") {
    const record = apply.body as Record<string, unknown>;
    if (record.slack && typeof record.slack === "object") {
      response.slack = record.slack;
    }
  }

  let slackStarting = false;
  if (response.slack && typeof response.slack === "object") {
    const slack = response.slack as Record<string, unknown>;
    if (typeof slack.applied === "boolean") {
      response.applied = slack.applied;
    }
    if (typeof slack.starting === "boolean") {
      slackStarting = slack.starting;
    }
    if (!response.applyError && typeof slack.error === "string" && slack.error.trim()) {
      response.applyError = slack.error;
    }
  }

  if (!apply.applied) {
    response.applyError = (typeof response.applyError === "string" && response.applyError.trim())
      ? response.applyError
      : apply.error ?? "OpenCodeRouter did not apply the update";
    if (typeof apply.status === "number") response.applyStatus = apply.status;
  } else if (response.applied === false && !slackStarting && !response.applyError) {
    response.applyError = "OpenCodeRouter did not apply the update";
  }

  return response;
}

async function readOpencodeConfig(workspaceRoot: string): Promise<Record<string, unknown>> {
  const { data } = await readJsoncFile(opencodeConfigPath(workspaceRoot), {} as Record<string, unknown>);
  return data;
}

async function readOpenworkConfig(workspaceRoot: string): Promise<Record<string, unknown>> {
  const path = openworkConfigPath(workspaceRoot);
  if (!(await exists(path))) return {};
  try {
    const raw = await readFile(path, "utf8");
    return JSON.parse(raw) as Record<string, unknown>;
  } catch {
    throw new ApiError(422, "invalid_json", "Failed to parse openwork.json");
  }
}

function resolveOpencodeDirectory(workspace: WorkspaceInfo): string | null {
  const explicit = workspace.directory?.trim() ?? "";
  if (explicit) return explicit;
  if (workspace.workspaceType === "local") return workspace.path;
  return null;
}

function buildOpencodeReloadUrl(baseUrl: string, directory?: string | null): string {
  try {
    const url = new URL(baseUrl);
    url.pathname = "/instance/dispose";
    url.search = "";
    if (directory) {
      url.searchParams.set("directory", directory);
    }
    return url.toString();
  } catch {
    throw new ApiError(400, "opencode_url_invalid", "OpenCode base URL is invalid");
  }
}

function buildOpencodeAuthHeader(workspace: WorkspaceInfo): string | null {
  const username = workspace.opencodeUsername?.trim() ?? "";
  const password = workspace.opencodePassword?.trim() ?? "";
  if (!username || !password) return null;
  return `Basic ${Buffer.from(`${username}:${password}`).toString("base64")}`;
}

function parseOpencodeErrorBody(input: string): unknown {
  const trimmed = input.trim();
  if (!trimmed) return null;
  try {
    return JSON.parse(trimmed) as unknown;
  } catch {
    return trimmed;
  }
}

async function reloadOpencodeEngine(workspace: WorkspaceInfo): Promise<void> {
  const baseUrl = workspace.baseUrl?.trim() ?? "";
  if (!baseUrl) {
    throw new ApiError(400, "opencode_unconfigured", "OpenCode base URL is missing for this workspace");
  }

  const directory = resolveOpencodeDirectory(workspace);
  const targetUrl = buildOpencodeReloadUrl(baseUrl, directory);
  const headers: Record<string, string> = {};
  const auth = buildOpencodeAuthHeader(workspace);
  if (auth) headers.Authorization = auth;

  const response = await fetch(targetUrl, { method: "POST", headers });
  if (response.ok) return;
  const body = parseOpencodeErrorBody(await response.text());
  throw new ApiError(502, "opencode_reload_failed", "OpenCode reload failed", {
    status: response.status,
    body,
  });
}

async function writeOpenworkConfig(workspaceRoot: string, payload: Record<string, unknown>, merge: boolean): Promise<void> {
  const path = openworkConfigPath(workspaceRoot);
  const next = merge ? { ...(await readOpenworkConfig(workspaceRoot)), ...payload } : payload;
  await ensureDir(join(workspaceRoot, ".opencode"));
  await writeFile(path, JSON.stringify(next, null, 2) + "\n", "utf8");
}

async function requireApproval(
  ctx: RequestContext,
  input: Omit<ApprovalRequest, "id" | "createdAt" | "actor">,
): Promise<void> {
  const actor = ctx.actor ?? { type: "remote" };
  const result = await ctx.approvals.requestApproval({ ...input, actor });
  if (!result.allowed) {
    throw new ApiError(403, "write_denied", "Write request denied", {
      requestId: result.id,
      reason: result.reason,
    });
  }
}

async function exportWorkspace(workspace: WorkspaceInfo) {
  const opencode = await readOpencodeConfig(workspace.path);
  const openwork = await readOpenworkConfig(workspace.path);
  const skills = await listSkills(workspace.path, false);
  const commands = await listCommands(workspace.path, "workspace");
  const skillContents = await Promise.all(
    skills.map(async (skill) => ({
      name: skill.name,
      description: skill.description,
      content: await readFile(skill.path, "utf8"),
    })),
  );
  const commandContents = await Promise.all(
    commands.map(async (command) => ({
      name: command.name,
      description: command.description,
      template: command.template,
    })),
  );

  return {
    workspaceId: workspace.id,
    exportedAt: Date.now(),
    opencode,
    openwork,
    skills: skillContents,
    commands: commandContents,
  };
}

async function importWorkspace(workspace: WorkspaceInfo, payload: Record<string, unknown>): Promise<void> {
  const modes = (payload.mode as Record<string, string> | undefined) ?? {};
  const opencode = payload.opencode as Record<string, unknown> | undefined;
  const openwork = payload.openwork as Record<string, unknown> | undefined;
  const skills = (payload.skills as { name: string; content: string; description?: string }[] | undefined) ?? [];
  const commands = (payload.commands as { name: string; content?: string; description?: string; template?: string; agent?: string; model?: string | null; subtask?: boolean }[] | undefined) ?? [];

  if (opencode) {
    if (modes.opencode === "replace") {
      await writeJsoncFile(opencodeConfigPath(workspace.path), opencode);
    } else {
      await updateJsoncTopLevel(opencodeConfigPath(workspace.path), opencode);
    }
  }

  if (openwork) {
    if (modes.openwork === "replace") {
      await writeOpenworkConfig(workspace.path, openwork, false);
    } else {
      await writeOpenworkConfig(workspace.path, openwork, true);
    }
  }

  if (skills.length > 0) {
    if (modes.skills === "replace") {
      await rm(projectSkillsDir(workspace.path), { recursive: true, force: true });
    }
    for (const skill of skills) {
      await upsertSkill(workspace.path, skill);
    }
  }

  if (commands.length > 0) {
    if (modes.commands === "replace") {
      await rm(projectCommandsDir(workspace.path), { recursive: true, force: true });
    }
    for (const command of commands) {
      if (command.content) {
        const parsed = parseFrontmatter(command.content);
        const name = command.name || (typeof parsed.data.name === "string" ? parsed.data.name : "");
        const description = command.description || (typeof parsed.data.description === "string" ? parsed.data.description : undefined);
        if (!name) {
          throw new ApiError(400, "invalid_command", "Command name is required");
        }
        const template = parsed.body.trim();
        await upsertCommand(workspace.path, {
          name,
          description,
          template,
          agent: typeof parsed.data.agent === "string" ? parsed.data.agent : undefined,
          model: typeof parsed.data.model === "string" ? parsed.data.model : undefined,
          subtask: typeof parsed.data.subtask === "boolean" ? parsed.data.subtask : undefined,
        });
      } else {
        const name = command.name ?? "";
        const template = command.template ?? "";
        await upsertCommand(workspace.path, {
          name,
          description: command.description,
          template,
          agent: command.agent,
          model: command.model,
          subtask: command.subtask,
        });
      }
    }
  }
}
