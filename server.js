const http = require("node:http");
const fs = require("node:fs");
const path = require("node:path");
const { performance } = require("node:perf_hooks");

const ROOT = __dirname;
const MAX_PROMPT_LENGTH = 20_000;

const PROVIDERS = {
  gemini: {
    name: "Google Gemini",
    keyVariable: "GEMINI_API_KEY",
    modelVariable: "GEMINI_MODEL",
  },
  nvidia: {
    name: "NVIDIA",
    keyVariable: "NVIDIA_API_KEY",
    modelVariable: "NVIDIA_MODEL",
    endpoint: "https://integrate.api.nvidia.com/v1/chat/completions",
  },
};

function loadLocalEnv(filePath = path.join(ROOT, ".env")) {
  if (!fs.existsSync(filePath)) return;

  const contents = fs.readFileSync(filePath, "utf8");
  for (const line of contents.split(/\r?\n/)) {
    const match = line.match(/^\s*(?:export\s+)?([A-Za-z_][A-Za-z0-9_]*)\s*=\s*(.*)?\s*$/);
    if (!match || Object.hasOwn(process.env, match[1])) continue;

    let value = (match[2] || "").trim();
    if (
      (value.startsWith('"') && value.endsWith('"')) ||
      (value.startsWith("'") && value.endsWith("'"))
    ) {
      value = value.slice(1, -1);
    } else {
      value = value.replace(/\s+#.*$/, "").trim();
    }
    process.env[match[1]] = value;
  }
}

function getProviderConfigs(env = process.env) {
  return Object.entries(PROVIDERS).map(([id, provider]) => ({
    id,
    name: provider.name,
    configured: Boolean(env[provider.keyVariable] && env[provider.modelVariable]),
    model: env[provider.modelVariable] || "",
  }));
}

async function readJsonBody(request) {
  let body = "";
  for await (const chunk of request) {
    body += chunk;
    if (body.length > MAX_PROMPT_LENGTH * 2) {
      const error = new Error("Request body is too large.");
      error.statusCode = 413;
      throw error;
    }
  }

  try {
    return JSON.parse(body);
  } catch {
    const error = new Error("Request body must be valid JSON.");
    error.statusCode = 400;
    throw error;
  }
}

function extractGeminiText(payload) {
  return (payload.candidates?.[0]?.content?.parts || [])
    .filter((item) => typeof item.text === "string")
    .map((item) => item.text)
    .join("\n");
}

function extractNvidiaText(payload) {
  const content = payload.choices?.[0]?.message?.content;
  return typeof content === "string" ? content : "";
}

async function requestProvider(providerId, prompt, env = process.env, fetchImpl = fetch) {
  const provider = PROVIDERS[providerId];
  if (!provider || !env[provider.keyVariable] || !env[provider.modelVariable]) {
    throw new Error("Provider is not configured. Set its API key and model in .env.");
  }

  let url = provider.endpoint;
  let headers = { "content-type": "application/json" };
  let body;

  if (providerId === "gemini") {
    const model = encodeURIComponent(env[provider.modelVariable]);
    url = `https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent`;
    headers["x-goog-api-key"] = env[provider.keyVariable];
    body = { contents: [{ parts: [{ text: prompt }] }] };
  } else {
    headers.authorization = `Bearer ${env[provider.keyVariable]}`;
    body = {
      model: env[provider.modelVariable],
      messages: [{ role: "user", content: prompt }],
    };
  }

  const response = await fetchImpl(url, {
    method: "POST",
    headers,
    body: JSON.stringify(body),
  });
  let payload;
  try {
    payload = await response.json();
  } catch {
    throw new Error(`Provider returned an unreadable response (HTTP ${response.status}).`);
  }

  if (!response.ok) {
    const message = payload.error?.message || payload.message;
    throw new Error(
      typeof message === "string"
        ? message
        : `Provider request failed (HTTP ${response.status}).`,
    );
  }

  const text = providerId === "gemini" ? extractGeminiText(payload) : extractNvidiaText(payload);
  if (!text) throw new Error("Provider returned no text.");
  return text;
}

async function runComparison(prompt, providerIds, options = {}) {
  const env = options.env || process.env;
  const fetchImpl = options.fetchImpl || fetch;
  const configs = new Map(getProviderConfigs(env).map((provider) => [provider.id, provider]));

  return Promise.all(
    providerIds.map(async (id) => {
      const config = configs.get(id);
      if (!config) return { id, ok: false, error: "Unknown provider." };
      if (!config.configured) {
        return { id, ok: false, error: "Provider is not configured. Set its API key and model in .env." };
      }

      const started = performance.now();
      try {
        const text = await requestProvider(id, prompt, env, fetchImpl);
        return { id, ok: true, text, elapsedMs: Math.round(performance.now() - started) };
      } catch (error) {
        return {
          id,
          ok: false,
          error: error instanceof Error ? error.message : "Provider request failed.",
          elapsedMs: Math.round(performance.now() - started),
        };
      }
    }),
  );
}

function sendJson(response, statusCode, data) {
  response.writeHead(statusCode, {
    "content-type": "application/json; charset=utf-8",
    "cache-control": "no-store",
    "x-content-type-options": "nosniff",
  });
  response.end(JSON.stringify(data));
}

function createServer(options = {}) {
  const env = options.env || process.env;
  const fetchImpl = options.fetchImpl || fetch;
  const staticRoot = options.staticRoot || path.join(ROOT, "public");

  return http.createServer(async (request, response) => {
    const url = new URL(request.url, "http://localhost");
    if (request.method === "GET" && url.pathname === "/api/providers") {
      return sendJson(response, 200, getProviderConfigs(env).map(({ id, name, configured }) => ({
        id,
        name,
        configured,
      })));
    }

    if (request.method === "POST" && url.pathname === "/api/compare") {
      try {
        const payload = await readJsonBody(request);
        const prompt = typeof payload.prompt === "string" ? payload.prompt.trim() : "";
        const requestedProviders = Array.isArray(payload.providers) ? payload.providers : [];
        const providerIds = [...new Set(requestedProviders.filter((id) => Object.hasOwn(PROVIDERS, id)))];
        if (!prompt) return sendJson(response, 400, { error: "Enter a prompt to compare." });
        if (prompt.length > MAX_PROMPT_LENGTH) {
          return sendJson(response, 400, { error: `Prompts must be ${MAX_PROMPT_LENGTH.toLocaleString()} characters or fewer.` });
        }
        if (providerIds.length === 0) {
          return sendJson(response, 400, { error: "Select at least one configured provider." });
        }

        const results = await runComparison(prompt, providerIds, { env, fetchImpl });
        return sendJson(response, 200, { results });
      } catch (error) {
        return sendJson(response, error.statusCode || 500, {
          error: error.statusCode ? error.message : "The comparison request could not be completed.",
        });
      }
    }

    if (request.method === "GET" && (url.pathname === "/" || url.pathname.startsWith("/"))) {
      const filePath = path.resolve(staticRoot, `.${decodeURIComponent(url.pathname === "/" ? "/index.html" : url.pathname)}`);
      if (!filePath.startsWith(path.resolve(staticRoot) + path.sep)) {
        response.writeHead(403);
        return response.end("Forbidden");
      }
      fs.readFile(filePath, (error, contents) => {
        if (error) {
          response.writeHead(404);
          return response.end("Not found");
        }
        const contentTypes = { ".html": "text/html", ".css": "text/css", ".js": "text/javascript" };
        response.writeHead(200, {
          "content-type": `${contentTypes[path.extname(filePath)] || "application/octet-stream"}; charset=utf-8`,
          "x-content-type-options": "nosniff",
        });
        response.end(contents);
      });
      return;
    }

    response.writeHead(404);
    response.end("Not found");
  });
}

if (require.main === module) {
  loadLocalEnv();
  const port = Number(process.env.PORT) || 3000;
  createServer().listen(port, "127.0.0.1", () => {
    console.log(`Multi-AI Prompt Hub listening on http://localhost:${port}`);
  });
}

module.exports = {
  createServer,
  extractGeminiText,
  extractNvidiaText,
  getProviderConfigs,
  loadLocalEnv,
  requestProvider,
  runComparison,
};
