import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";

const PROJECT_ID = (process.env.FIREBASE_PROJECT_ID || "xonacall").trim();
const RELEASE_ID = "cloud.firestore";
const FIREBASE_RULES_API = "https://firebaserules.googleapis.com/v1";
const REQUEST_TIMEOUT_MS = 30_000;

function base64UrlEncode(input) {
  return Buffer.from(input)
    .toString("base64")
    .replace(/\+/g, "-")
    .replace(/\//g, "_")
    .replace(/=+$/g, "");
}

function resolveRulesPath(cwd) {
  const firebaseJsonPath = path.join(cwd, "firebase.json");
  if (!fs.existsSync(firebaseJsonPath)) {
    return path.join(cwd, "firestore.rules");
  }

  const firebaseJson = JSON.parse(fs.readFileSync(firebaseJsonPath, "utf8"));
  const firestoreConfig = Array.isArray(firebaseJson.firestore)
    ? firebaseJson.firestore.find((entry) => !entry.database || entry.database === "(default)") ||
      firebaseJson.firestore[0]
    : firebaseJson.firestore;

  const relPath = firestoreConfig?.rules || "firestore.rules";
  return path.resolve(cwd, relPath);
}

function parseServiceAccount(rawJson) {
  if (!rawJson || !rawJson.trim()) {
    throw new Error(
      `Missing Firebase service account JSON in FIREBASE_SA_JSON for project ${PROJECT_ID}.`,
    );
  }

  let sa;
  try {
    sa = JSON.parse(rawJson);
  } catch {
    throw new Error(`FIREBASE_SA_JSON for project ${PROJECT_ID} is not valid JSON.`);
  }

  if (!sa.client_email || !sa.private_key) {
    throw new Error("Service account JSON is missing client_email or private_key.");
  }

  return {
    clientEmail: String(sa.client_email).trim(),
    privateKey: String(sa.private_key).replace(/\\n/g, "\n"),
    projectId: sa.project_id ? String(sa.project_id).trim() : "",
    tokenUri: sa.token_uri ? String(sa.token_uri).trim() : "https://oauth2.googleapis.com/token",
  };
}

async function fetchAccessToken(sa) {
  const now = Math.floor(Date.now() / 1000);
  const header = { alg: "RS256", typ: "JWT" };
  const payload = {
    iss: sa.clientEmail,
    sub: sa.clientEmail,
    aud: sa.tokenUri,
    scope: [
      "https://www.googleapis.com/auth/cloud-platform",
      "https://www.googleapis.com/auth/firebase",
    ].join(" "),
    iat: now,
    exp: now + 3600,
  };

  const unsignedJwt = `${base64UrlEncode(JSON.stringify(header))}.${base64UrlEncode(
    JSON.stringify(payload)
  )}`;

  const signer = crypto.createSign("RSA-SHA256");
  signer.update(unsignedJwt);
  signer.end();
  const signature = signer.sign(sa.privateKey);
  const assertion = `${unsignedJwt}.${base64UrlEncode(signature)}`;

  const body = new URLSearchParams({
    grant_type: "urn:ietf:params:oauth:grant-type:jwt-bearer",
    assertion,
  });

  const res = await fetch(sa.tokenUri, {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: body.toString(),
    signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
  });

  const text = await res.text();
  if (!res.ok) {
    let errorDesc = `OAuth token exchange failed with HTTP ${res.status}`;
    try {
      const parsed = JSON.parse(text);
      if (parsed.error_description || parsed.error) {
        errorDesc += `: ${parsed.error || ""} ${parsed.error_description || ""}`.trim();
      }
    } catch {
      // Ignore unparseable body details to avoid leaking unexpected content.
    }
    throw new Error(errorDesc);
  }

  const data = JSON.parse(text);
  const accessToken = typeof data.access_token === "string" ? data.access_token.trim() : "";
  if (!accessToken || /[\r\n]/.test(accessToken)) {
    throw new Error("OAuth token endpoint returned an invalid access_token.");
  }

  // Mask runtime OAuth access token in GitHub Actions logs before any subsequent steps.
  console.log(`::add-mask::${accessToken}`);
  return accessToken;
}

async function apiRequest(url, accessToken, options = {}) {
  const res = await fetch(url, {
    method: options.method || "GET",
    headers: {
      Authorization: `Bearer ${accessToken}`,
      ...(options.body ? { "Content-Type": "application/json" } : {}),
    },
    body: options.body ? JSON.stringify(options.body) : undefined,
    signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
  });

  const rawText = await res.text();
  let parsed = null;
  if (rawText) {
    try {
      parsed = JSON.parse(rawText);
    } catch {
      parsed = { raw: rawText };
    }
  }

  return { ok: res.ok, status: res.status, data: parsed };
}

function formatApiError(action, status, data) {
  const apiMsg = data?.error?.message || data?.raw || `HTTP ${status}`;
  const details = data?.error?.details ? `\nDetails: ${JSON.stringify(data.error.details, null, 2)}` : "";
  const permissionHint =
    status === 401 || status === 403
      ? `\nEnsure the service account has IAM role roles/firebase.admin or roles/firebaserules.admin on GCP project ${PROJECT_ID}.`
      : "";
  return `${action} failed (HTTP ${status}): ${apiMsg}${details}${permissionHint}`;
}

async function main() {
  if (!/^[a-z0-9-]+$/.test(PROJECT_ID)) {
    throw new Error(`Invalid FIREBASE_PROJECT_ID: "${PROJECT_ID}"`);
  }

  const sa = parseServiceAccount(process.env.FIREBASE_SA_JSON);
  console.log(
    `Deploying Firestore rules for project ${PROJECT_ID} using service account: ${sa.clientEmail} (key project_id: ${
      sa.projectId || "unset"
    })`
  );
  if (sa.projectId && sa.projectId !== PROJECT_ID) {
    console.log(
      `::warning::Service account project_id is ${sa.projectId} (expected ${PROJECT_ID}). Ensure this service account has roles/firebaserules.admin or roles/firebase.admin on ${PROJECT_ID}.`
    );
  }

  const rulesPath = resolveRulesPath(process.cwd());
  if (!fs.existsSync(rulesPath)) {
    throw new Error(`Firestore rules file not found at ${rulesPath}`);
  }
  const rulesContent = fs.readFileSync(rulesPath, "utf8");
  if (!rulesContent.trim()) {
    throw new Error(`Firestore rules file at ${rulesPath} is empty.`);
  }

  const accessToken = await fetchAccessToken(sa);
  const projectPath = `projects/${encodeURIComponent(PROJECT_ID)}`;

  // 1. Compile and create a new immutable ruleset on Firebase Rules API.
  // Compilation/syntax errors fail loudly here with HTTP 400 before touching live releases.
  const rulesetRes = await apiRequest(`${FIREBASE_RULES_API}/${projectPath}/rulesets`, accessToken, {
    method: "POST",
    body: {
      source: {
        files: [
          {
            name: path.basename(rulesPath),
            content: rulesContent,
          },
        ],
      },
    },
  });

  if (!rulesetRes.ok || !rulesetRes.data?.name) {
    throw new Error(formatApiError("Upload/compile firestore.rules", rulesetRes.status, rulesetRes.data));
  }

  const rulesetName = rulesetRes.data.name;
  console.log(`Compiled and uploaded ruleset: ${rulesetName}`);

  // 2. Check if the cloud.firestore release already exists:
  //    - 200 -> PATCH existing release to point to the new ruleset
  //    - 404 -> POST to create the release (with 409 race fallback to PATCH)
  //    - any other error -> fail loudly
  const releaseResourceName = `projects/${PROJECT_ID}/releases/${RELEASE_ID}`;
  const releaseUrl = `${FIREBASE_RULES_API}/${projectPath}/releases/${RELEASE_ID}`;
  const releasesCollectionUrl = `${FIREBASE_RULES_API}/${projectPath}/releases`;

  const patchRelease = async () => {
    const patchRes = await apiRequest(releaseUrl, accessToken, {
      method: "PATCH",
      body: {
        release: {
          name: releaseResourceName,
          rulesetName,
        },
        updateMask: "rulesetName",
      },
    });
    if (!patchRes.ok) {
      throw new Error(formatApiError(`PATCH release ${releaseResourceName}`, patchRes.status, patchRes.data));
    }
    console.log(`Patched existing release ${patchRes.data?.name || releaseResourceName} -> ${rulesetName}`);
  };

  const getRes = await apiRequest(releaseUrl, accessToken, { method: "GET" });

  if (getRes.status === 200) {
    console.log(
      `Release ${releaseResourceName} already exists (current ruleset: ${
        getRes.data?.rulesetName || "unknown"
      }); patching to new ruleset...`
    );
    await patchRelease();
    return;
  }

  if (getRes.status === 404) {
    console.log(`Release ${releaseResourceName} not found (404); creating release...`);
    const createRes = await apiRequest(releasesCollectionUrl, accessToken, {
      method: "POST",
      body: {
        name: releaseResourceName,
        rulesetName,
      },
    });

    if (createRes.status === 409) {
      console.log(`Release ${releaseResourceName} was created concurrently (409); patching instead...`);
      await patchRelease();
      return;
    }

    if (!createRes.ok) {
      throw new Error(formatApiError(`CREATE release ${releaseResourceName}`, createRes.status, createRes.data));
    }

    console.log(`Created release ${createRes.data?.name || releaseResourceName} -> ${rulesetName}`);
    return;
  }

  throw new Error(formatApiError(`GET release ${releaseResourceName}`, getRes.status, getRes.data));
}

main().catch((err) => {
  console.error(`::error::${err instanceof Error ? err.message : String(err)}`);
  process.exit(1);
});
