import { parseFrontmatter } from "./frontmatter.js";
import { ApiError } from "./errors.js";
import { listSkills, upsertSkill } from "./skills.js";
import { validateSkillName } from "./validators.js";

type ResolvedLink =
  | {
      kind: "github-repo";
      owner: string;
      repo: string;
      ref: string;
      basePath: string;
      normalizedUrl: string;
      source: string;
    }
  | {
      kind: "raw-skill";
      normalizedUrl: string;
      source: string;
      pathHint: string;
    };

type LinkedSkillCandidate = {
  name: string;
  description: string;
  trigger?: string;
  sourcePath: string;
  content: string;
};

export type SkillLinkPreviewItem = {
  name: string;
  description: string;
  trigger?: string;
  sourcePath: string;
};

export type SkillLinkPreviewResult = {
  kind: "github-repo" | "raw-skill";
  normalizedUrl: string;
  source: string;
  items: SkillLinkPreviewItem[];
};

export type SkillLinkImportResult = {
  kind: "github-repo" | "raw-skill";
  normalizedUrl: string;
  source: string;
  imported: Array<{
    name: string;
    sourceName: string;
    sourcePath: string;
    path: string;
    action: "added" | "updated";
  }>;
  skipped: number;
};

function extractTriggerFromBody(body: string): string {
  const lines = body.split(/\r?\n/);
  let inWhenSection = false;
  for (const line of lines) {
    const trimmed = line.trim();
    if (!trimmed) continue;
    if (/^#{1,6}\s+/.test(trimmed)) {
      const heading = trimmed.replace(/^#{1,6}\s+/, "").trim();
      inWhenSection = /^when to use$/i.test(heading);
      continue;
    }
    if (!inWhenSection) continue;
    const cleaned = trimmed
      .replace(/^[-*+]\s+/, "")
      .replace(/^\d+[.)]\s+/, "")
      .trim();
    if (cleaned) return cleaned;
  }
  return "";
}

async function fetchText(url: string, accept = "text/plain"): Promise<string> {
  const response = await fetch(url, {
    headers: {
      Accept: accept,
      "User-Agent": "openwork-server",
    },
  });
  if (!response.ok) {
    const text = (await response.text().catch(() => "")).trim();
    throw new ApiError(
      502,
      "link_fetch_failed",
      `Failed to fetch link content (${response.status})${text ? `: ${text}` : ""}`,
    );
  }
  return response.text();
}

async function fetchJson(url: string): Promise<any> {
  const text = await fetchText(url, "application/vnd.github+json");
  try {
    return JSON.parse(text);
  } catch {
    throw new ApiError(502, "link_fetch_failed", "Failed to parse upstream response");
  }
}

function normalizeGithubPath(pathname: string): string[] {
  return pathname
    .split("/")
    .map((part) => part.trim())
    .filter(Boolean);
}

function trimSlashes(value: string): string {
  return value.replace(/^\/+/, "").replace(/\/+$/, "");
}

function resolveLink(rawUrl: string): ResolvedLink {
  let parsed: URL;
  try {
    parsed = new URL(rawUrl.trim());
  } catch {
    throw new ApiError(400, "invalid_link_url", "Invalid URL");
  }
  if (!["https:", "http:"].includes(parsed.protocol)) {
    throw new ApiError(400, "invalid_link_url", "Only http(s) links are supported");
  }

  const hostname = parsed.hostname.toLowerCase();
  if (hostname === "raw.githubusercontent.com") {
    const parts = normalizeGithubPath(parsed.pathname);
    if (parts.length < 5) {
      throw new ApiError(400, "unsupported_link", "Unsupported raw GitHub link");
    }
    const owner = parts[0]!;
    const repo = parts[1]!;
    const ref = parts[2]!;
    const path = parts.slice(3).join("/");
    if (!/\/SKILL\.md$/i.test(path)) {
      throw new ApiError(400, "unsupported_link", "Raw link must point to a SKILL.md file");
    }
    return {
      kind: "raw-skill",
      normalizedUrl: `https://raw.githubusercontent.com/${owner}/${repo}/${ref}/${path}`,
      source: `${owner}/${repo}@${ref}`,
      pathHint: path,
    };
  }

  if (hostname !== "github.com") {
    throw new ApiError(400, "unsupported_link", "Only GitHub links are supported");
  }

  const parts = normalizeGithubPath(parsed.pathname);
  if (parts.length < 2) {
    throw new ApiError(400, "unsupported_link", "GitHub link must include owner/repo");
  }

  const owner = parts[0]!;
  const repo = parts[1]!;
  let ref = "main";
  let basePath = "";

  if (parts.length >= 4 && (parts[2] === "tree" || parts[2] === "blob")) {
    ref = parts[3]!;
    basePath = parts.slice(4).join("/");
  }

  return {
    kind: "github-repo",
    owner,
    repo,
    ref,
    basePath: trimSlashes(basePath),
    normalizedUrl: parsed.toString(),
    source: `${owner}/${repo}@${ref}`,
  };
}

function skillNameFromPath(path: string): string | null {
  const normalized = trimSlashes(path);
  const patterns = [
    /^\.opencode\/skills\/([^/]+)\/SKILL\.md$/i,
    /^\.opencode\/skills\/[^/]+\/([^/]+)\/SKILL\.md$/i,
    /^\.claude\/skills\/([^/]+)\/SKILL\.md$/i,
    /^\.claude\/skills\/[^/]+\/([^/]+)\/SKILL\.md$/i,
    /^skills\/([^/]+)\/SKILL\.md$/i,
    /^skills\/[^/]+\/([^/]+)\/SKILL\.md$/i,
  ];
  for (const pattern of patterns) {
    const match = normalized.match(pattern);
    if (match?.[1]) return match[1];
  }
  return null;
}

function toCandidate(path: string, content: string): LinkedSkillCandidate | null {
  const name = skillNameFromPath(path);
  if (!name) return null;
  try {
    validateSkillName(name);
  } catch {
    return null;
  }
  const parsed = parseFrontmatter(content);
  const description =
    typeof parsed.data.description === "string" ? parsed.data.description.trim() : "";
  const triggerRaw =
    typeof parsed.data.trigger === "string"
      ? parsed.data.trigger
      : typeof parsed.data.when === "string"
        ? parsed.data.when
        : extractTriggerFromBody(parsed.body);
  const trigger = triggerRaw?.trim() || undefined;
  return {
    name,
    description,
    ...(trigger ? { trigger } : {}),
    sourcePath: path,
    content,
  };
}

function stripFrontmatter(content: string): string {
  const parsed = parseFrontmatter(content);
  return parsed.body.replace(/^\n/, "");
}

function resolveUniqueName(base: string, taken: Set<string>): string {
  if (!taken.has(base)) return base;
  for (let index = 2; index < 1000; index += 1) {
    const candidate = `${base}-${index}`;
    if (!taken.has(candidate)) return candidate;
  }
  return `${base}-${Date.now()}`;
}

async function loadCandidates(input: ResolvedLink): Promise<LinkedSkillCandidate[]> {
  if (input.kind === "raw-skill") {
    const content = await fetchText(input.normalizedUrl);
    const candidate = toCandidate(input.pathHint, content);
    if (!candidate) {
      throw new ApiError(400, "invalid_skill_link", "Could not infer a valid skill from this file");
    }
    return [candidate];
  }

  const tree = await fetchJson(
    `https://api.github.com/repos/${encodeURIComponent(input.owner)}/${encodeURIComponent(input.repo)}/git/trees/${encodeURIComponent(input.ref)}?recursive=1`,
  );
  const entries = Array.isArray(tree?.tree) ? tree.tree : [];
  const prefix = input.basePath ? `${input.basePath}/` : "";
  const skillPaths = entries
    .filter((entry: any) => entry && entry.type === "blob" && typeof entry.path === "string")
    .map((entry: any) => String(entry.path))
    .filter((path: string) => /SKILL\.md$/i.test(path))
    .filter((path: string) => (!prefix ? true : path === input.basePath || path.startsWith(prefix)));

  if (!skillPaths.length) {
    throw new ApiError(404, "skills_not_found", "No SKILL.md files found at this link");
  }

  const candidates: LinkedSkillCandidate[] = [];
  const seen = new Set<string>();

  for (const path of skillPaths) {
    const rawUrl = `https://raw.githubusercontent.com/${encodeURIComponent(input.owner)}/${encodeURIComponent(input.repo)}/${encodeURIComponent(input.ref)}/${path}`;
    const content = await fetchText(rawUrl);
    const candidate = toCandidate(path, content);
    if (!candidate) continue;
    if (seen.has(candidate.name)) continue;
    seen.add(candidate.name);
    candidates.push(candidate);
  }

  if (!candidates.length) {
    throw new ApiError(404, "skills_not_found", "No valid skill folders found at this link");
  }

  return candidates.sort((a, b) => a.name.localeCompare(b.name));
}

export async function previewSkillLink(url: string): Promise<SkillLinkPreviewResult> {
  const resolved = resolveLink(url);
  const candidates = await loadCandidates(resolved);
  return {
    kind: resolved.kind,
    normalizedUrl: resolved.normalizedUrl,
    source: resolved.source,
    items: candidates.map((item) => ({
      name: item.name,
      description: item.description,
      ...(item.trigger ? { trigger: item.trigger } : {}),
      sourcePath: item.sourcePath,
    })),
  };
}

export async function importSkillsFromLink(
  workspaceRoot: string,
  input: { url: string; names?: string[]; mode?: "overwrite" | "keep-both" },
): Promise<SkillLinkImportResult> {
  const resolved = resolveLink(input.url);
  const candidates = await loadCandidates(resolved);
  const selectedNames = new Set((input.names ?? []).map((name) => name.trim()).filter(Boolean));
  const selected =
    selectedNames.size === 0
      ? candidates
      : candidates.filter((candidate) => selectedNames.has(candidate.name));

  if (!selected.length) {
    throw new ApiError(400, "no_skills_selected", "No matching skills selected for import");
  }

  const existing = await listSkills(workspaceRoot, false);
  const taken = new Set(existing.map((item) => item.name));
  const mode = input.mode === "keep-both" ? "keep-both" : "overwrite";
  const imported: SkillLinkImportResult["imported"] = [];
  let skipped = 0;

  for (const skill of selected) {
    const sourceName = skill.name;
    const finalName =
      mode === "keep-both" && taken.has(sourceName)
        ? resolveUniqueName(sourceName, taken)
        : sourceName;
    if (taken.has(finalName) && mode === "keep-both") {
      skipped += 1;
      continue;
    }
    const content = stripFrontmatter(skill.content);
    const result = await upsertSkill(workspaceRoot, {
      name: finalName,
      content,
      description: skill.description,
    });
    taken.add(finalName);
    imported.push({
      name: finalName,
      sourceName,
      sourcePath: skill.sourcePath,
      path: result.path,
      action: result.action,
    });
  }

  return {
    kind: resolved.kind,
    normalizedUrl: resolved.normalizedUrl,
    source: resolved.source,
    imported,
    skipped,
  };
}
