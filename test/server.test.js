const test = require("node:test");
const assert = require("node:assert/strict");
const { createServer, runComparison } = require("../server");

const allKeys = {
  GEMINI_API_KEY: "gemini-test-secret",
  GEMINI_MODEL: "gemini-test-model",
  NVIDIA_API_KEY: "nvidia-test-secret",
  NVIDIA_MODEL: "nvidia/test-model",
};

test("runs configured provider requests concurrently and isolates provider failures", { timeout: 1000 }, async () => {
  const started = [];
  const pending = [];
  const fetchImpl = (url, options) => new Promise((resolve) => {
    const provider = url.includes("integrate.api.nvidia.com") ? "nvidia" : "gemini";
    started.push(provider);
    const body = JSON.parse(options.body);
    const sentPrompt = body.messages?.[0]?.content || body.contents?.[0]?.parts?.[0]?.text;
    assert.equal(sentPrompt, "compare this");
    if (provider === "nvidia") {
      assert.equal(options.headers.authorization, "Bearer nvidia-test-secret");
      assert.equal(body.model, "nvidia/test-model");
    }
    pending.push({ provider, resolve });

    if (pending.length === 2) {
      for (const request of pending) {
        if (request.provider === "nvidia") {
          request.resolve({
            ok: false,
            status: 429,
            json: async () => ({ error: { message: "Rate limited" } }),
          });
        } else {
          request.resolve({ ok: true, json: async () => ({ candidates: [{ content: { parts: [{ text: "Gemini answer" }] } }] }) });
        }
      }
    }
  });

  const results = await runComparison("compare this", ["gemini", "nvidia"], {
    env: allKeys,
    fetchImpl,
  });

  assert.deepEqual(started.sort(), ["gemini", "nvidia"]);
  assert.equal(results[0].text, "Gemini answer");
  assert.equal(results[1].ok, false);
  assert.equal(results[1].error, "Rate limited");
});

test("does not call providers that are not configured", async () => {
  let called = false;
  const results = await runComparison("hello", ["nvidia"], {
    env: {},
    fetchImpl: async () => { called = true; },
  });

  assert.equal(called, false);
  assert.equal(results[0].ok, false);
  assert.match(results[0].error, /not configured/);
});

test("serves provider readiness without exposing API keys", async (t) => {
  const server = createServer({ env: allKeys });
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  t.after(() => new Promise((resolve) => server.close(resolve)));

  const response = await fetch(`http://127.0.0.1:${server.address().port}/api/providers`);
  const body = await response.text();
  const providers = JSON.parse(body);
  assert.equal(response.status, 200);
  assert.equal(providers.length, 2);
  assert.ok(providers.every((provider) => provider.configured));
  assert.deepEqual(providers.map((provider) => provider.id), ["gemini", "nvidia"]);
  assert.equal(body.includes("test-secret"), false);

  const home = await fetch(`http://127.0.0.1:${server.address().port}/`);
  const html = await home.text();
  assert.equal(home.status, 200);
  assert.match(html, /sends your prompt to the selected third-party AI providers/);
});

test("rejects empty prompt and does not invoke provider APIs", async (t) => {
  let called = false;
  const server = createServer({
    env: allKeys,
    fetchImpl: async () => { called = true; },
  });
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  t.after(() => new Promise((resolve) => server.close(resolve)));

  const response = await fetch(`http://127.0.0.1:${server.address().port}/api/compare`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ prompt: "  ", providers: ["gemini"] }),
  });
  assert.equal(response.status, 400);
  assert.equal(called, false);
});
