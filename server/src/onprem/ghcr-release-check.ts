import type { OnPremReleaseInfo } from "../lib/onprem-release.js";
import type { RegistryPullCredentials } from "./license-client.js";

export type ParsedImageRef = {
  registry: string;
  repository: string;
  tag: string;
  raw: string;
};

export type GhcrReleaseCheckResult = {
  ok: true;
  release: OnPremReleaseInfo;
  imageRef: string;
  digest: string | null;
} | {
  ok: false;
  error: string;
  imageRef: string;
};

const MANIFEST_ACCEPT = [
  "application/vnd.oci.image.index.v1+json",
  "application/vnd.docker.distribution.manifest.list.v2+json",
  "application/vnd.oci.image.manifest.v1+json",
  "application/vnd.docker.distribution.manifest.v2+json",
].join(", ");

/** Parse an OCI image reference like `ghcr.io/justxsystems/justx-onprem-api:latest`. */
export function parseOciImageRef(rawRef: string): ParsedImageRef | null {
  const trimmed = String(rawRef || "").trim();
  if (!trimmed) return null;
  // Strip digest if pinned
  const noDigest = trimmed.split("@")[0] ?? trimmed;
  const firstSlash = noDigest.indexOf("/");
  let registry = "registry-1.docker.io";
  let rest = noDigest;
  if (firstSlash > 0) {
    const hostPart = noDigest.slice(0, firstSlash);
    if (hostPart.includes(".") || hostPart.includes(":") || hostPart === "localhost") {
      registry = hostPart;
      rest = noDigest.slice(firstSlash + 1);
    }
  }
  const lastColon = rest.lastIndexOf(":");
  const lastSlash = rest.lastIndexOf("/");
  let repository = rest;
  let tag = "latest";
  if (lastColon > lastSlash) {
    repository = rest.slice(0, lastColon);
    tag = rest.slice(lastColon + 1) || "latest";
  }
  if (!repository) return null;
  if (registry === "registry-1.docker.io" && !repository.includes("/")) {
    repository = `library/${repository}`;
  }
  return { registry, repository, tag, raw: trimmed };
}

function parseEnvList(envArr: unknown): Record<string, string> {
  const out: Record<string, string> = {};
  if (!Array.isArray(envArr)) return out;
  for (const entry of envArr) {
    if (typeof entry !== "string") continue;
    const eq = entry.indexOf("=");
    if (eq > 0) {
      out[entry.slice(0, eq)] = entry.slice(eq + 1);
    }
  }
  return out;
}

function targetOciArch(): string {
  if (process.arch === "arm64") return "arm64";
  return "amd64";
}

/**
 * Query GHCR / OCI Distribution v2 directly over HTTPS (no Docker daemon or socket needed)
 * to inspect the live `latest` image manifest & baked `JBT_IMAGE_VERSION` / `JBT_IMAGE_SHA`.
 */
export async function checkGhcrLatestRelease(opts?: {
  imageRef?: string;
  registryCreds?: RegistryPullCredentials | null;
  fetchImpl?: typeof fetch;
  timeoutMs?: number;
}): Promise<GhcrReleaseCheckResult> {
  const rawRef =
    opts?.imageRef?.trim() ||
    process.env.ONPREM_API_IMAGE?.trim() ||
    "ghcr.io/justxsystems/justx-onprem-api:latest";
  const parsed = parseOciImageRef(rawRef);
  if (!parsed) {
    return { ok: false, error: `Invalid image reference: ${rawRef}`, imageRef: rawRef };
  }
  // Only support standard HTTPS registries (ghcr.io, docker hub, custom HTTPS registry)
  if (!parsed.registry.includes(".") && parsed.registry !== "localhost") {
    return { ok: false, error: `Local-only image tag (${rawRef}) cannot be queried online`, imageRef: rawRef };
  }

  const fetchImpl = opts?.fetchImpl ?? fetch;
  const timeoutMs = opts?.timeoutMs ?? 8000;
  const scheme = parsed.registry === "localhost" || parsed.registry.startsWith("127.") ? "http" : "https";

  try {
    // 1. Obtain pull bearer token (GHCR or Docker Hub auth realm)
    let token: string | null = null;
    const authHeaders: Record<string, string> = {};
    if (opts?.registryCreds?.username && opts?.registryCreds?.token) {
      const basic = Buffer.from(`${opts.registryCreds.username}:${opts.registryCreds.token}`).toString("base64");
      authHeaders.Authorization = `Basic ${basic}`;
    }

    if (parsed.registry === "ghcr.io") {
      const tokenUrl = `https://ghcr.io/token?service=ghcr.io&scope=repository:${encodeURIComponent(parsed.repository)}:pull`;
      const tRes = await fetchImpl(tokenUrl, {
        headers: { Accept: "application/json", ...authHeaders },
        signal: AbortSignal.timeout(timeoutMs),
      });
      if (tRes.ok) {
        const tJson = (await tRes.json().catch(() => ({}))) as { token?: string; access_token?: string };
        token = tJson.token || tJson.access_token || null;
      }
    } else if (parsed.registry === "registry-1.docker.io") {
      const tokenUrl = `https://auth.docker.io/token?service=registry.docker.io&scope=repository:${encodeURIComponent(parsed.repository)}:pull`;
      const tRes = await fetchImpl(tokenUrl, {
        headers: { Accept: "application/json", ...authHeaders },
        signal: AbortSignal.timeout(timeoutMs),
      });
      if (tRes.ok) {
        const tJson = (await tRes.json().catch(() => ({}))) as { token?: string; access_token?: string };
        token = tJson.token || tJson.access_token || null;
      }
    }

    const regHeaders: Record<string, string> = {
      Accept: MANIFEST_ACCEPT,
      ...(token ? { Authorization: `Bearer ${token}` } : authHeaders),
    };

    // 2. Fetch top-level manifest (may be an OCI index / manifest list or single-arch manifest)
    const manifestUrl = `${scheme}://${parsed.registry}/v2/${parsed.repository}/manifests/${encodeURIComponent(parsed.tag)}`;
    const mRes = await fetchImpl(manifestUrl, {
      headers: regHeaders,
      signal: AbortSignal.timeout(timeoutMs),
    });
    if (!mRes.ok) {
      return {
        ok: false,
        error: `Registry returned HTTP ${mRes.status} for ${rawRef}`,
        imageRef: rawRef,
      };
    }

    const topDigest = mRes.headers.get("docker-content-digest") || null;
    let manifest = (await mRes.json()) as Record<string, unknown>;

    // 3. Resolve multi-arch OCI index / Docker manifest list to target linux/<arch>
    if (Array.isArray(manifest.manifests) && manifest.manifests.length > 0) {
      const list = manifest.manifests as Array<{
        digest?: string;
        platform?: { os?: string; architecture?: string };
      }>;
      const wantArch = targetOciArch();
      const chosen =
        list.find((m) => m.platform?.os === "linux" && m.platform?.architecture === wantArch) ||
        list.find((m) => m.platform?.os === "linux" && m.platform?.architecture === "amd64") ||
        list.find((m) => m.platform?.os === "linux" && m.platform?.architecture !== "unknown") ||
        list[0];
      if (chosen?.digest) {
        const subRes = await fetchImpl(
          `${scheme}://${parsed.registry}/v2/${parsed.repository}/manifests/${encodeURIComponent(chosen.digest)}`,
          { headers: regHeaders, signal: AbortSignal.timeout(timeoutMs) },
        );
        if (subRes.ok) {
          manifest = (await subRes.json()) as Record<string, unknown>;
        }
      }
    }

    // 4. Read image config blob to extract baked JBT_IMAGE_VERSION / JBT_IMAGE_SHA / JBT_IMAGE_BUILT_AT
    const configDigest = (manifest.config as { digest?: string } | undefined)?.digest;
    let version: string | null = null;
    let buildSha: string | null = null;
    let publishedAt: string | null = null;

    if (configDigest) {
      const cfgRes = await fetchImpl(
        `${scheme}://${parsed.registry}/v2/${parsed.repository}/blobs/${encodeURIComponent(configDigest)}`,
        {
          headers: {
            Accept: "application/vnd.oci.image.config.v1+json, application/vnd.docker.container.image.v1+json, application/json",
            ...(token ? { Authorization: `Bearer ${token}` } : authHeaders),
          },
          signal: AbortSignal.timeout(timeoutMs),
        },
      );
      if (cfgRes.ok) {
        const cfg = (await cfgRes.json().catch(() => ({}))) as {
          created?: string;
          config?: { Env?: string[]; Labels?: Record<string, string> };
        };
        const envMap = parseEnvList(cfg.config?.Env);
        const labels = cfg.config?.Labels ?? {};
        version =
          envMap.JBT_IMAGE_VERSION?.trim() ||
          labels["org.opencontainers.image.version"]?.trim() ||
          envMap.APP_VERSION?.trim() ||
          null;
        const rawSha =
          envMap.JBT_IMAGE_SHA?.trim() ||
          labels["org.opencontainers.image.revision"]?.trim() ||
          envMap.BUILD_SHA?.trim() ||
          null;
        buildSha = rawSha && rawSha !== "dev" && rawSha !== "local" ? rawSha : null;
        publishedAt =
          envMap.JBT_IMAGE_BUILT_AT?.trim() ||
          labels["org.opencontainers.image.created"]?.trim() ||
          (typeof cfg.created === "string" ? cfg.created : null);
      }
    }

    const shortDigest = topDigest ? topDigest.replace(/^sha256:/, "").slice(0, 12) : null;
    const effectiveVersion = version || (buildSha ? `build-${buildSha.slice(0, 7)}` : shortDigest ? `image-${shortDigest}` : "latest");

    return {
      ok: true,
      imageRef: rawRef,
      digest: topDigest,
      release: {
        version: effectiveVersion,
        buildSha: buildSha || shortDigest,
        publishedAt,
        releaseNotes: `Latest container image published on ${parsed.registry} (${parsed.repository}:${parsed.tag})`,
        releaseNotesUrl: null,
        mandatory: false,
      },
    };
  } catch (err) {
    return {
      ok: false,
      error: err instanceof Error ? err.message : "Failed to query container registry",
      imageRef: rawRef,
    };
  }
}
