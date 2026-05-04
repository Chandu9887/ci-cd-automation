/**
 * Google Gemini generateContent — same shape as REST curl:
 * POST {base}/models/{model}:generateContent
 * Header: x-goog-api-key
 * Body: { contents: [{ parts: [{ text }] }], generationConfig }
 */

function $(id) {
  return document.getElementById(id);
}

function stripYamlFences(text) {
  let t = String(text || "").trim();
  const fence = /^```(?:ya?ml)?\s*\n?([\s\S]*?)\n?```$/im;
  const m = t.match(fence);
  if (m) return m[1].trim();
  if (t.startsWith("```")) {
    t = t.replace(/^```(?:ya?ml)?\s*\n?/, "").replace(/\n?```\s*$/, "");
  }
  return t.trim();
}

function buildUserPrompt() {
  const folder = $("outputFolder").value.trim();
  const branch = $("branch").value.trim() || "main";
  const source = $("sourceDir").value.trim() || "force-app";
  const alias = $("orgAlias").value.trim() || "YOUR_ORG_ALIAS";
  const test = $("testLevel").value;
  const ci = $("ciKind").value;
  const extra = $("extraNotes").value.trim();

  const lines = [
    `Generate a complete CI YAML file for Salesforce deployment.`,
    ``,
    `CI platform: ${ci}`,
    `Trigger branch: ${branch}`,
    `Source directory to deploy: ${source}`,
    `Salesforce org alias in CI: ${alias}`,
    `sf deploy test level: ${test}`,
  ];
  if (folder) lines.push(`Add a top YAML comment reminding to save under: ${folder}`);
  if (extra) lines.push(``, `Additional requirements:`, extra);
  lines.push(
    ``,
    `Use GitHub Actions expression syntax literally where needed: \${{ secrets.NAME }} (single dollar, double braces).`,
    `Output only valid YAML. No markdown fences, no explanation before or after the file.`,
  );
  return lines.join("\n");
}

/**
 * @param {string} apiKey - GEMINI_API_KEY (x-goog-api-key header, not query string)
 * @param {string} baseUrl - e.g. https://generativelanguage.googleapis.com/v1beta
 * @param {string} model - e.g. gemini-3-flash-preview
 */
async function geminiGenerateContent(apiKey, baseUrl, model, systemInstruction, userText) {
  const root = baseUrl.replace(/\/$/, "");
  const modelId = model.replace(/^models\//, "");
  const url = `${root}/models/${encodeURIComponent(modelId)}:generateContent`;

  const fullText = systemInstruction?.trim()
    ? `${systemInstruction.trim()}\n\n---\n\n${userText}`
    : userText;

  const body = {
    contents: [
      {
        parts: [{ text: fullText }],
      },
    ],
    generationConfig: {
      temperature: 0.2,
    },
  };

  const res = await fetch(url, {
    method: "POST",
    headers: {
      "x-goog-api-key": apiKey,
      "Content-Type": "application/json",
    },
    body: JSON.stringify(body),
  });

  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    const msg = data.error?.message || JSON.stringify(data);
    throw new Error(`${res.status}: ${msg}`);
  }

  const parts = data.candidates?.[0]?.content?.parts;
  const text = parts?.map((p) => p.text).join("") ?? "";
  if (!text) {
    const reason = data.candidates?.[0]?.finishReason || data.promptFeedback?.blockReason;
    throw new Error(reason ? `No text in response (${reason})` : "Empty response from Gemini");
  }
  return text;
}

function setStatus(text, kind) {
  const el = $("status");
  el.textContent = text;
  el.className = "status " + (kind || "muted");
}

function setPreview(text, empty) {
  const el = $("preview");
  el.textContent = text;
  el.classList.toggle("empty", !!empty);
}

let lastYaml = "";

function sanitizedFileName() {
  let name = $("fileName").value.trim() || "salesforce-deploy.yml";
  name = name.replace(/^.*[/\\]/, "");
  if (!name.endsWith(".yml") && !name.endsWith(".yaml")) name += ".yml";
  return name;
}

function setSaveButtonsEnabled(on) {
  ["btnSaveAs", "btnSaveToFolder", "btnDownload"].forEach((id) => {
    $(id).disabled = !on;
  });
}

function downloadYaml() {
  if (!lastYaml) return;
  const name = sanitizedFileName();
  const blob = new Blob([lastYaml], { type: "text/yaml;charset=utf-8" });
  const a = document.createElement("a");
  a.href = URL.createObjectURL(blob);
  a.download = name;
  a.click();
  URL.revokeObjectURL(a.href);
  setStatus("Download started (check your Downloads folder).", "ok");
}

async function saveYamlWithSaveAsPicker() {
  if (!lastYaml) return;
  if (!window.showSaveFilePicker) {
    downloadYaml();
    setStatus("Save as not supported here — used Download instead.", "muted");
    return;
  }
  const name = sanitizedFileName();
  try {
    const handle = await window.showSaveFilePicker({
      suggestedName: name,
      types: [
        {
          description: "YAML",
          accept: {
            "text/yaml": [".yml", ".yaml"],
            "application/x-yaml": [".yml", ".yaml"],
          },
        },
      ],
    });
    const writable = await handle.createWritable();
    await writable.write(lastYaml);
    await writable.close();
    setStatus("File saved where you chose in the dialog.", "ok");
  } catch (err) {
    if (err.name === "AbortError") {
      setStatus("Save cancelled.", "muted");
      return;
    }
    setStatus(err.message || String(err), "err");
  }
}

async function saveYamlToPickedFolder() {
  if (!lastYaml) return;
  if (!window.showDirectoryPicker) {
    setStatus("Pick-folder save needs Chrome or Edge — try Save as… or Download.", "err");
    return;
  }
  const name = sanitizedFileName();
  try {
    const dirHandle = await window.showDirectoryPicker();
    const fileHandle = await dirHandle.getFileHandle(name, { create: true });
    const writable = await fileHandle.createWritable();
    await writable.write(lastYaml);
    await writable.close();
    setStatus(`Saved: ${name} in the folder you selected.`, "ok");
  } catch (err) {
    if (err.name === "AbortError") {
      setStatus("Cancelled.", "muted");
      return;
    }
    setStatus(err.message || String(err), "err");
  }
}

async function copyOutputFolderPath() {
  const path = $("outputFolder").value.trim();
  if (!path) {
    setStatus("Type a folder path first.", "err");
    return;
  }
  try {
    await navigator.clipboard.writeText(path);
    setStatus("Folder path copied — paste in Explorer’s address bar when using Save as…", "ok");
  } catch {
    setStatus("Could not copy — select the path and copy manually.", "err");
  }
}

$("form").addEventListener("submit", async (e) => {
  e.preventDefault();
  const apiKey = $("apiKey").value.trim();
  if (!apiKey) {
    setStatus("API key required.", "err");
    return;
  }

  const baseUrl =
    $("apiBase").value.trim() || "https://generativelanguage.googleapis.com/v1beta";
  const model = $("model").value.trim() || "gemini-3-flash-preview";
  const system =
    "You write production-ready CI/CD YAML for Salesforce (sf CLI, JWT or OIDC as appropriate). " +
    "Output only YAML: valid indentation, no markdown.";

  const user = buildUserPrompt();
  const btn = $("btnGenerate");

  btn.disabled = true;
  setSaveButtonsEnabled(false);
  setStatus("Calling Gemini…", "muted");
  setPreview("Waiting for model…", true);
  lastYaml = "";

  try {
    const raw = await geminiGenerateContent(apiKey, baseUrl, model, system, user);
    lastYaml = stripYamlFences(raw);
    if (!lastYaml || lastYaml.length < 20) {
      throw new Error("Model returned unusable YAML");
    }
    setPreview(lastYaml, false);
    setSaveButtonsEnabled(true);
    setStatus("Ready — use Save as…, Save into folder…, or Download.", "ok");
  } catch (err) {
    const msg = err.message || String(err);
    setPreview(
      msg +
        "\n\nIf the request fails (network/CORS), serve this folder over HTTP (e.g. npx serve .) or check GEMINI_API_KEY / AI Studio.",
      false,
    );
    setStatus("Failed", "err");
  } finally {
    btn.disabled = false;
  }
});

$("btnDownload").addEventListener("click", () => downloadYaml());
$("btnSaveAs").addEventListener("click", () => saveYamlWithSaveAsPicker());
$("btnSaveToFolder").addEventListener("click", () => saveYamlToPickedFolder());
$("btnCopyPath").addEventListener("click", () => copyOutputFolderPath());
