// PQ Fast Lane over Nym: routing inventory, recorded live proof, and a server-side
// "private RPC check" that reads BSC/opBNB testnet through the Nym mixnet with fail-closed guards.
import { spawn } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";

export interface NymFlowSummary {
  id: string;
  name: string;
  destination: string;
  route: "mixnet" | "clearnet-exception";
  justification: string;
}

export const NYM_FLOW_INVENTORY: readonly NymFlowSummary[] = [
  {
    id: "flow-ip-echo",
    name: "Source-IP echo verification",
    destination: "https://api.ipify.org?format=json",
    route: "mixnet",
    justification: "Checks that the exit IP differs from the server IP before any RPC read is allowed.",
  },
  {
    id: "flow-wallet-rpc-reads",
    name: "Private wallet / agent RPC reads (block number, balances, nonces)",
    destination: "https://data-seed-prebsc-1-s1.bnbchain.org:8545",
    route: "mixnet",
    justification: "Hides which IP is asking about which wallet or vault.",
  },
  {
    id: "flow-vault-read",
    name: "PQFastLaneVault state reads",
    destination: "https://data-seed-prebsc-1-s1.bnbchain.org:8545",
    route: "mixnet",
    justification: "Hides which IP is inspecting the post-quantum vault before signing an ML-DSA-65 intent.",
  },
  {
    id: "flow-bsc-submit",
    name: "PQ vault execution submitted by the relayer",
    destination: "https://data-seed-prebsc-1-s1.bnbchain.org:8545",
    route: "mixnet",
    justification: "Decouples submission timing and origin IP from the BSC RPC endpoint.",
  },
  {
    id: "flow-opbnb-read",
    name: "opBNB testnet RPC reads",
    destination: "https://opbnb-testnet.publicnode.com",
    route: "mixnet",
    justification: "Hides which IP reads opBNB state.",
  },
  {
    id: "flow-anchor",
    name: "PQ receipt anchoring (PQReceiptAnchor)",
    destination: "BSC testnet HTTPS RPC (opBNB testnet writes currently time out)",
    route: "mixnet",
    justification: "Anchors ML-DSA-65 signed receipt digests without exposing the relayer IP.",
  },
  {
    id: "exc-nym-entry-ws",
    name: "Nym entry gateway WebSocket",
    destination: "wss://<entry-gateway>:9001",
    route: "clearnet-exception",
    justification: "Required to enter the mixnet. Carries only 2048-byte Sphinx-encrypted packets, never plaintext RPC data.",
  },
  {
    id: "exc-nym-topology",
    name: "Nym directory / IPR discovery",
    destination: "Nym network directory API",
    route: "clearnet-exception",
    justification: "One-time bootstrap while the tunnel starts, to find mix nodes and exit gateways. Contains no wallet data.",
  },
  {
    id: "exc-clearnet-echo",
    name: "Clearnet control IP echo (diagnostic only)",
    destination: "https://api.ipify.org?format=json",
    route: "clearnet-exception",
    justification: "Only used to learn the server's own IP so the bypass check can compare it with the mixnet exit IP. No wallet data.",
  },
  {
    id: "exc-loopback",
    name: "Browser to this website's API",
    destination: "same-origin /api/fastlane/nym/*",
    route: "clearnet-exception",
    justification: "The visitor's browser calls this site normally; the server then makes the outbound RPC reads through Nym. A browser-side mixnet client is future work.",
  },
];

const HERE = dirname(fileURLToPath(import.meta.url));

function dataCandidates(file: string): string[] {
  return [
    resolve(HERE, "nym-data", file),
    resolve(HERE, "..", "nym-data", file),
    resolve(process.cwd(), "artifacts/api-server/nym-data", file),
    resolve(process.cwd(), "nym-data", file),
  ];
}

export function readNymDataFile(file: string): string | null {
  for (const p of dataCandidates(file)) {
    if (existsSync(p)) return readFileSync(p, "utf8");
  }
  return null;
}

export function getNymStatus() {
  let proof: Record<string, unknown> | null = null;
  const raw = readNymDataFile("LIVE-NYM-PROOF.json");
  if (raw) {
    try {
      proof = JSON.parse(raw) as Record<string, unknown>;
    } catch {
      proof = null;
    }
  }
  return {
    mode: "PQ Fast Lane over Nym",
    sdk: "@nymproject/mix-fetch 3.1.2 (smolmix-wasm)",
    scope:
      "Private wallet and agent RPC traffic, post-quantum vault execution, and PQ receipt anchoring. Latency-sensitive MEV swaps are outside the Nym track scope.",
    failClosedGuards: [
      "No silent clearnet fallback: if the mixnet tunnel is not ready, the check fails.",
      "HTTPS only: plain HTTP is refused because the exit gateway could read it.",
      "Host allowlist: only the listed RPC and echo hosts can be called.",
      "Bypass circuit breaker: if the mixnet exit IP equals the server IP, all mixnet reads are blocked.",
    ],
    flows: NYM_FLOW_INVENTORY,
    proof,
    routingReportAvailable: readNymDataFile("ROUTING-REPORT.md") !== null,
  };
}

// ---------------------------------------------------------------------------
// Fail-closed mixnet transport
// ---------------------------------------------------------------------------

export type FetchLike = (url: string, init?: RequestInit) => Promise<Response>;

export class NymRoutingError extends Error {
  readonly code:
    | "NYM_TUNNEL_NOT_READY"
    | "NYM_PLAINTEXT_HTTP_BLOCKED"
    | "NYM_HOST_NOT_ALLOWLISTED"
    | "NYM_ROUTING_BYPASS_DETECTED"
    | "NYM_CIRCUIT_BREAKER_OPEN"
    | "NYM_STARTUP_TIMEOUT"
    | "NYM_REQUEST_TIMEOUT";
  constructor(code: NymRoutingError["code"], message: string) {
    super(message);
    this.name = "NymRoutingError";
    this.code = code;
  }
}

export const NYM_ALLOWED_HOSTS: readonly string[] = [
  "api.ipify.org",
  "data-seed-prebsc-1-s1.bnbchain.org",
  "opbnb-testnet.publicnode.com",
];

export interface NymTransportDeps {
  setupTunnel: () => Promise<void>;
  mixFetch: FetchLike;
  clearnetFetch?: FetchLike;
  allowedHosts?: readonly string[];
  dispose?: () => Promise<void> | void;
  startupTimeoutMs?: number;
  requestTimeoutMs?: number;
}

export const NYM_STARTUP_TIMEOUT_MS = 20_000;
export const NYM_REQUEST_TIMEOUT_MS = 20_000;
export const NYM_OVERALL_TIMEOUT_MS = 90_000;

export async function withNymTimeout<T>(
  work: Promise<T> | (() => Promise<T>),
  ms: number,
  code: "NYM_STARTUP_TIMEOUT" | "NYM_REQUEST_TIMEOUT",
  message: string,
): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    const promise = typeof work === "function" ? work() : work;
    return await Promise.race([
      promise,
      new Promise<T>((_, reject) => {
        timer = setTimeout(() => reject(new NymRoutingError(code, message)), ms);
      }),
    ]);
  } finally {
    if (timer) clearTimeout(timer);
  }
}

export class FailClosedNymTransport {
  private ready = false;
  private disposed = false;
  private tripped: string | null = null;
  private mixFailure: unknown = null;

  get transportFailure(): unknown {
    return this.mixFailure;
  }
  private readonly allowed: Set<string>;
  private readonly deps: NymTransportDeps;

  constructor(deps: NymTransportDeps) {
    this.deps = deps;
    this.allowed = new Set(deps.allowedHosts ?? NYM_ALLOWED_HOSTS);
  }

  isReady() {
    return this.ready && !this.disposed && this.tripped === null;
  }

  private requestTimeout<T>(work: () => Promise<T>): Promise<T> {
    return withNymTimeout(
      work,
      this.deps.requestTimeoutMs ?? NYM_REQUEST_TIMEOUT_MS,
      "NYM_REQUEST_TIMEOUT",
      "Nym RPC check request timed out",
    );
  }

  async dispose(): Promise<void> {
    if (this.disposed) return;
    this.disposed = true;
    this.ready = false;
    await this.deps.dispose?.();
  }

  circuitBreakerReason() {
    return this.tripped;
  }

  async connect(timeoutMs = this.deps.startupTimeoutMs ?? NYM_STARTUP_TIMEOUT_MS): Promise<number> {
    if (this.disposed) throw new NymRoutingError("NYM_TUNNEL_NOT_READY", "Nym tunnel was reset; refusing to fall back to clearnet.");
    if (this.ready) return 0;
    const t0 = performance.now();
    await withNymTimeout(() => this.deps.setupTunnel(), timeoutMs, "NYM_STARTUP_TIMEOUT", "Nym tunnel startup timed out");
    if (this.disposed) throw new NymRoutingError("NYM_TUNNEL_NOT_READY", "Nym tunnel was reset; refusing to fall back to clearnet.");
    this.ready = true;
    return Math.round(performance.now() - t0);
  }

  async fetchOverMixnet(url: string, init: RequestInit = {}): Promise<Response> {
    if (this.tripped) throw new NymRoutingError("NYM_CIRCUIT_BREAKER_OPEN", this.tripped);
    if (!this.ready || this.disposed) {
      throw new NymRoutingError("NYM_TUNNEL_NOT_READY", "Nym tunnel is not ready; refusing to fall back to clearnet.");
    }
    const parsed = new URL(url);
    if (parsed.protocol !== "https:") {
      throw new NymRoutingError("NYM_PLAINTEXT_HTTP_BLOCKED", "Only HTTPS is allowed through the Nym exit gateway.");
    }
    if (!this.allowed.has(parsed.hostname)) {
      throw new NymRoutingError("NYM_HOST_NOT_ALLOWLISTED", `Host ${parsed.hostname} is not allowlisted.`);
    }
    return this.requestTimeout(async () => {
      try {
        const res = await this.deps.mixFetch(url, init);
        // Include reading the response body in the timeout.
        const body = await res.text();
        if (this.disposed) throw new Error("Nym tunnel was reset");
        return new Response([204, 205, 304].includes(res.status) ? null : body, {
          status: res.status,
          statusText: res.statusText,
          headers: res.headers,
        });
      } catch (err) {
        this.ready = false;
        this.mixFailure = err;
        throw err;
      }
    });
  }

  async verifyNoBypass(echoUrl = "https://api.ipify.org?format=json") {
    const clearnetFetch = this.deps.clearnetFetch ?? ((u: string, i?: RequestInit) => fetch(u, i));
    const t0 = performance.now();
    const clear = await this.requestTimeout(async () =>
      (await (await clearnetFetch(echoUrl, { headers: { Accept: "application/json" } })).json()) as { ip?: string },
    );
    const clearnetMs = Math.round(performance.now() - t0);
    const t1 = performance.now();
    const mix = (await (await this.fetchOverMixnet(echoUrl, { headers: { Accept: "application/json" } })).json()) as { ip?: string };
    const mixnetMs = Math.round(performance.now() - t1);
    const clearnetIp = String(clear?.ip ?? "").trim();
    const mixnetIp = String(mix?.ip ?? "").trim();
    const passed = Boolean(clearnetIp && mixnetIp && clearnetIp !== mixnetIp);
    if (!passed) {
      this.tripped = "Mixnet exit IP matched the server IP or could not be read; blocking mixnet reads.";
      throw new NymRoutingError("NYM_ROUTING_BYPASS_DETECTED", this.tripped);
    }
    return { passed, clearnetIp, mixnetIp, clearnetMs, mixnetMs, checkedAt: new Date().toISOString() };
  }

  async jsonRpc<T = unknown>(rpcUrl: string, method: string, params: unknown[] = []) {
    const t0 = performance.now();
    const res = await this.fetchOverMixnet(rpcUrl, {
      method: "POST",
      headers: { "Content-Type": "application/json", Accept: "application/json" },
      body: JSON.stringify({ jsonrpc: "2.0", id: Date.now(), method, params }),
    });
    const data = (await res.json()) as { result?: T; error?: { message: string } };
    if (data.error) throw new Error(`RPC ${method} failed: ${data.error.message}`);
    return { result: data.result as T, latencyMs: Math.round(performance.now() - t0) };
  }
}

// ---------------------------------------------------------------------------
// Server-side private RPC check (one shared tunnel per process)
// ---------------------------------------------------------------------------

export const BSC_TESTNET_RPC = "https://data-seed-prebsc-1-s1.bnbchain.org:8545";
export const OPBNB_TESTNET_RPC = "https://opbnb-testnet.publicnode.com";
export const DEMO_SWAP_VAULT = "0x1f45FD21F92880DB0DE7f5664dDB97EB9C8F407F";
const FROZEN_SELECTOR = "0x054f7d9c"; // keccak256("frozen()")[0:4]

export interface PrivateRpcCheckResult {
  ok: boolean;
  ranAt: string;
  tunnelSetupMs: number;
  tunnelReused: boolean;
  bypassCheck: { passed: boolean; clearnetIp: string; mixnetIp: string; clearnetMs: number; mixnetMs: number; checkedAt: string };
  reads: { name: string; network: string; method: string; value: string; mixnetMs: number; clearnetMs: number | null }[];
  guards: string[];
  error?: string;
}

let sharedTransport: FailClosedNymTransport | null = null;
let inFlight: Promise<PrivateRpcCheckResult> | null = null;
let lastResult: { at: number; value: PrivateRpcCheckResult } | null = null;

// The Nym SDK cannot restart its WASM tunnel inside the same process.
// Run it in an isolated child process so a timeout or failure can discard it completely.

const CHILD_SCRIPT = "\nimport { createRequire } from \"node:module\";\nimport { pathToFileURL } from \"node:url\";\nimport { resolve } from \"node:path\";\nconst dirs = JSON.parse(process.env.NYM_RESOLVE_DIRS || \"[]\");\nlet mod = null;\nconst errors = [];\nfunction send(msg) { try { if (process.connected) process.send(msg); } catch {} }\nprocess.on(\"disconnect\", () => process.exit(0));\nprocess.on(\"message\", async (m) => {\n  try {\n    if (m.type === \"setup\") {\n      for (const d of dirs) {\n        try {\n          const req = createRequire(resolve(d, \"package.json\"));\n          const p = req.resolve(\"@nymproject/mix-fetch\");\n          mod = await import(pathToFileURL(p).href);\n          break;\n        } catch (e) { errors.push(String(e && e.message || e)); }\n      }\n      if (!mod) throw new Error(\"Could not load Nym mix-fetch: \" + [...new Set(errors)].join(\"; \"));\n      await mod.setupMixTunnel({ connectTimeoutMs: 20000 });\n      send({ id: m.id, ok: true });\n    } else if (m.type === \"fetch\") {\n      if (!mod) throw new Error(\"Nym tunnel is not ready\");\n      const res = await mod.mixFetch(m.url, m.init);\n      const body = await res.text();\n      send({ id: m.id, ok: true, status: res.status, statusText: res.statusText, headers: [...res.headers.entries()], body });\n    }\n  } catch (e) {\n    send({ id: m.id, ok: false, error: String(e && e.message || e) });\n  }\n});\n";

type Reply = {
  id: number;
  ok: boolean;
  error?: string;
  status?: number;
  statusText?: string;
  headers?: [string, string][];
  body?: string;
};

export function createNymProcessDeps(): NymTransportDeps {
  const here = dirname(fileURLToPath(import.meta.url));
  const env: NodeJS.ProcessEnv = {
    NYM_RESOLVE_DIRS: JSON.stringify([
      resolve(here, ".."),
      here,
      resolve(process.cwd(), "artifacts/api-server"),
      process.cwd(),
    ]),
  };
  // The Nym worker only needs network settings, not wallet keys or other application secrets.
  for (const key of [
    "PATH", "HOME", "NODE_ENV", "LANG", "TMPDIR",
    "HTTP_PROXY", "HTTPS_PROXY", "NO_PROXY", "http_proxy", "https_proxy", "no_proxy",
    "NODE_EXTRA_CA_CERTS", "SSL_CERT_FILE",
  ]) {
    if (process.env[key] !== undefined) env[key] = process.env[key];
  }

  const child = spawn(process.execPath, ["--input-type=module", "-e", CHILD_SCRIPT], {
    stdio: ["ignore", "ignore", "pipe", "ipc"],
    env,
  });
  let closed = false;
  let seq = 0;
  let stderr = "";
  const pending = new Map<number, { resolve: (r: Reply) => void; reject: (e: Error) => void }>();

  const onParentExit = () => { try { child.kill("SIGKILL"); } catch {} };
  process.once("exit", onParentExit);

  const failAll = (reason: string) => {
    closed = true;
    process.removeListener("exit", onParentExit);
    for (const p of pending.values()) p.reject(new Error(reason));
    pending.clear();
  };

  child.stderr?.on("data", (chunk: Buffer) => {
    stderr = (stderr + chunk.toString()).slice(-2000);
  });
  child.on("error", (err) => failAll("Nym process error: " + err.message));
  child.on("exit", (code, signal) => {
    failAll("Nym process exited (" + (signal ?? String(code)) + ")" + (stderr ? ": " + stderr.trim() : ""));
  });
  child.on("message", (raw) => {
    const msg = raw as Reply;
    const p = pending.get(msg?.id);
    if (!p) return;
    pending.delete(msg.id);
    if (msg.ok) p.resolve(msg);
    else p.reject(new Error(msg.error || "Nym request failed"));
  });

  const call = (message: Record<string, unknown>): Promise<Reply> =>
    new Promise((resolveCall, reject) => {
      if (closed) {
        reject(new Error("Nym process is closed"));
        return;
      }
      const id = ++seq;
      pending.set(id, { resolve: resolveCall, reject });
      child.send({ ...message, id }, (err) => {
        if (err) {
          pending.delete(id);
          reject(err);
        }
      });
    });

  const exited = new Promise<void>((done) => {
    child.once("exit", () => done());
    child.once("error", () => done());
  });

  return {
    setupTunnel: async () => {
      await call({ type: "setup" });
      if (closed) throw new Error("Nym process closed during startup");
    },
    mixFetch: async (url, init = {}) => {
      const r = await call({
        type: "fetch",
        url,
        init: {
          method: init.method ?? "GET",
          headers: Object.fromEntries(new Headers(init.headers).entries()),
          ...(typeof init.body === "string" ? { body: init.body } : {}),
        },
      });
      const status = r.status ?? 502;
      return new Response([204, 205, 304].includes(status) ? null : (r.body ?? ""), {
        status,
        statusText: r.statusText,
        headers: r.headers,
      });
    },
    dispose: async () => {
      if (!closed) {
        failAll("Nym process was reset");
        try { child.kill("SIGKILL"); } catch {}
      }
      await Promise.race([exited, new Promise<void>((done) => setTimeout(done, 1000).unref())]);
    },
  };
}

async function loadMixFetchDeps(): Promise<NymTransportDeps> {
  return createNymProcessDeps();
}

async function resetTransport(transport: FailClosedNymTransport | null): Promise<void> {
  if (!transport) return;
  if (sharedTransport === transport) sharedTransport = null;
  lastResult = null;
  try {
    await transport.dispose();
  } catch {
    // The transport is already detached; the next check creates a new one.
  }
}

async function clearnetRpcTimed(rpcUrl: string, method: string, params: unknown[]): Promise<number | null> {
  const t0 = performance.now();
  try {
    const res = await fetch(rpcUrl, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ jsonrpc: "2.0", id: 1, method, params }),
      signal: AbortSignal.timeout(10_000),
    });
    await res.json();
    return Math.round(performance.now() - t0);
  } catch {
    return null;
  }
}

async function frozenSelector(): Promise<string> {
  return FROZEN_SELECTOR;
}

async function runCheck(depsFactory: () => Promise<NymTransportDeps>): Promise<PrivateRpcCheckResult> {
  let transport: FailClosedNymTransport | null = sharedTransport;
  let abandoned = false;
  const work = async (): Promise<PrivateRpcCheckResult> => {
    let tunnelSetupMs = 0;
    const reused = Boolean(transport?.isReady());
    if (!reused) {
      if (transport) await resetTransport(transport);
      transport = null;
      const t0 = performance.now();
      const started = await withNymTimeout(async () => {
        const deps = await depsFactory();
        const created = new FailClosedNymTransport(deps);
        if (abandoned) {
          await created.dispose();
          throw new NymRoutingError("NYM_STARTUP_TIMEOUT", "Nym tunnel startup timed out");
        }
        transport = created;
        sharedTransport = created;
        const limit = deps.startupTimeoutMs ?? NYM_STARTUP_TIMEOUT_MS;
        const remaining = Math.max(1, limit - Math.round(performance.now() - t0));
        await created.connect(remaining);
        return Math.round(performance.now() - t0);
      }, NYM_STARTUP_TIMEOUT_MS, "NYM_STARTUP_TIMEOUT", "Nym tunnel startup timed out");
      tunnelSetupMs = started;
    }
    if (!transport || abandoned) throw new NymRoutingError("NYM_TUNNEL_NOT_READY", "Nym tunnel is not ready");
    return performReads(transport, reused, tunnelSetupMs);
  };
  try {
    return await withNymTimeout(work, NYM_OVERALL_TIMEOUT_MS, "NYM_REQUEST_TIMEOUT", "Nym private RPC check timed out");
  } catch (err) {
    abandoned = true;
    await resetTransport(transport);
    throw err;
  }
}

async function performReads(transport: FailClosedNymTransport, reused: boolean, tunnelSetupMs: number): Promise<PrivateRpcCheckResult> {
  // Re-run the bypass check on every request so a routing change is caught.
  const bypassCheck = await transport.verifyNoBypass();

  const reads: PrivateRpcCheckResult["reads"] = [];
  const bscBlock = await transport.jsonRpc<string>(BSC_TESTNET_RPC, "eth_blockNumber");
  reads.push({
    name: "BSC testnet block number",
    network: "BSC testnet (97)",
    method: "eth_blockNumber",
    value: String(Number(BigInt(bscBlock.result))),
    mixnetMs: bscBlock.latencyMs,
    clearnetMs: await clearnetRpcTimed(BSC_TESTNET_RPC, "eth_blockNumber", []),
  });

  const selector = await frozenSelector();
  const frozen = await transport.jsonRpc<string>(BSC_TESTNET_RPC, "eth_call", [{ to: DEMO_SWAP_VAULT, data: selector }, "latest"]);
  reads.push({
    name: "PQFastLaneVault frozen() state",
    network: "BSC testnet (97)",
    method: "eth_call frozen()",
    value: BigInt(frozen.result || "0x0") === 0n ? "not frozen" : "frozen",
    mixnetMs: frozen.latencyMs,
    clearnetMs: await clearnetRpcTimed(BSC_TESTNET_RPC, "eth_call", [{ to: DEMO_SWAP_VAULT, data: selector }, "latest"]),
  });

  try {
    const opbnb = await transport.jsonRpc<string>(OPBNB_TESTNET_RPC, "eth_blockNumber");
    reads.push({
      name: "opBNB testnet block number",
      network: "opBNB testnet (5611)",
      method: "eth_blockNumber",
      value: String(Number(BigInt(opbnb.result))),
      mixnetMs: opbnb.latencyMs,
      clearnetMs: await clearnetRpcTimed(OPBNB_TESTNET_RPC, "eth_blockNumber", []),
    });
  } catch (err) {
    // Tunnel failures must reset the tunnel. Only an RPC-level error from opBNB is reported as unavailable.
    if (
      transport.transportFailure ||
      !transport.isReady() ||
      err instanceof NymRoutingError
    ) {
      throw err;
    }
    reads.push({
      name: "opBNB testnet block number",
      network: "opBNB testnet (5611)",
      method: "eth_blockNumber",
      value: "unavailable: " + (err instanceof Error ? err.message : String(err)),
      mixnetMs: 0,
      clearnetMs: null,
    });
  }

  return {
    ok: true,
    ranAt: new Date().toISOString(),
    tunnelSetupMs,
    tunnelReused: reused,
    bypassCheck,
    reads,
    guards: [
      "Tunnel ready (no clearnet fallback)",
      "HTTPS only",
      "Host allowlist",
      "Exit IP differs from server IP",
    ],
  };
}

/**
 * Runs the private RPC check. Concurrent callers share one run; results are reused for 20 s
 * so repeated clicks cannot keep the mixnet busy.
 */
export async function runPrivateRpcCheck(
  depsFactory: () => Promise<NymTransportDeps> = loadMixFetchDeps,
  now = Date.now(),
): Promise<PrivateRpcCheckResult & { cached: boolean }> {
  if (lastResult && now - lastResult.at < 20_000) return { ...lastResult.value, cached: true };
  if (!inFlight) {
    inFlight = runCheck(depsFactory).finally(() => {
      inFlight = null;
    });
  }
  const value = await inFlight;
  lastResult = { at: Date.now(), value };
  return { ...value, cached: false };
}
