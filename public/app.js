const providerMeta = {
  gemini: { name: "Gemini", symbol: "✦" },
  nvidia: { name: "NVIDIA", symbol: "N" },
};

const promptInput = document.querySelector("#prompt");
const count = document.querySelector("#char-count");
const compareButton = document.querySelector("#compare-button");
const providerList = document.querySelector("#provider-list");
const providerSummary = document.querySelector("#provider-summary");
const resultGrid = document.querySelector("#results");
const runStatus = document.querySelector("#run-status");

function escapeHtml(value) {
  return value.replace(/[&<>"']/g, (character) => ({
    "&": "&amp;",
    "<": "&lt;",
    ">": "&gt;",
    '"': "&quot;",
    "'": "&#39;",
  })[character]);
}

function selectedProviders() {
  return [...providerList.querySelectorAll("input:checked")].map((input) => input.value);
}

function updateButton() {
  compareButton.disabled =
    !promptInput.value.trim() ||
    selectedProviders().length === 0 ||
    compareButton.dataset.busy === "true";
}

function renderProviderOptions(providers) {
  const available = providers.filter((provider) => provider.configured).length;
  providerSummary.textContent = available
    ? `${available} provider${available === 1 ? "" : "s"} ready`
    : "Add a key and model in .env to get started";
  providerList.innerHTML = providers.map((provider) => {
    const meta = providerMeta[provider.id];
    const disabled = !provider.configured;
    return `<label class="provider-option">
      <input type="checkbox" value="${provider.id}" ${disabled ? "disabled" : "checked"}>
      <span class="provider-sigil" aria-hidden="true">${meta.symbol}</span>
      <span><span class="provider-name">${meta.name}</span>
      <span class="provider-detail">${disabled ? "Not configured" : "Ready to compare"}</span></span>
    </label>`;
  }).join("");
  providerList.addEventListener("change", updateButton);
  updateButton();
}

function renderLoadingCards(providers) {
  resultGrid.innerHTML = providers.map((id) => {
    const meta = providerMeta[id];
    return `<article class="result-card" aria-label="${meta.name} response, loading">
      <div class="result-card-head"><span class="result-card-title"><span class="provider-sigil" aria-hidden="true">${meta.symbol}</span>${meta.name}</span><span class="elapsed">Thinking…</span></div>
      <div class="loading-indicator" aria-hidden="true"><span></span><span></span><span></span></div>
    </article>`;
  }).join("");
}

function renderResults(results) {
  resultGrid.innerHTML = results.map((result) => {
    const meta = providerMeta[result.id];
    const elapsed = Number.isFinite(result.elapsedMs) ? `${(result.elapsedMs / 1000).toFixed(1)}s` : "";
    const content = result.ok
      ? `<p class="result-text">${escapeHtml(result.text)}</p>`
      : `<p class="result-text result-error">${escapeHtml(result.error || "Something went wrong.")}</p>`;
    return `<article class="result-card">
      <div class="result-card-head"><span class="result-card-title"><span class="provider-sigil" aria-hidden="true">${meta.symbol}</span>${meta.name}</span><span class="elapsed">${escapeHtml(elapsed)}</span></div>
      ${content}
    </article>`;
  }).join("");
  const failed = results.filter((result) => !result.ok).length;
  runStatus.textContent = failed
    ? `${results.length - failed} answered · ${failed} error${failed === 1 ? "" : "s"}`
    : `${results.length} response${results.length === 1 ? "" : "s"} ready`;
}

async function compare() {
  const providers = selectedProviders();
  if (!promptInput.value.trim() || providers.length === 0) return;

  compareButton.dataset.busy = "true";
  compareButton.querySelector("span:first-child").textContent = "Comparing…";
  updateButton();
  runStatus.textContent = "Asking your selected models";
  renderLoadingCards(providers);

  try {
    const response = await fetch("/api/compare", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ prompt: promptInput.value, providers }),
    });
    const payload = await response.json();
    if (!response.ok) throw new Error(payload.error || "Comparison failed.");
    renderResults(payload.results);
  } catch (error) {
    runStatus.textContent = "Could not complete the comparison";
    resultGrid.innerHTML = `<div class="empty-state"><p>${escapeHtml(error.message || "Please try again.")}</p></div>`;
  } finally {
    compareButton.dataset.busy = "false";
    compareButton.querySelector("span:first-child").textContent = "Compare responses";
    updateButton();
  }
}

promptInput.addEventListener("input", () => {
  count.textContent = `${promptInput.value.length.toLocaleString()} / 20,000`;
  updateButton();
});
compareButton.addEventListener("click", compare);

fetch("/api/providers")
  .then((response) => {
    if (!response.ok) throw new Error("Could not check provider configuration.");
    return response.json();
  })
  .then(renderProviderOptions)
  .catch(() => {
    providerSummary.textContent = "Could not load provider configuration";
    providerList.innerHTML = '<p class="picker-hint">Check that the app server is running.</p>';
  });
