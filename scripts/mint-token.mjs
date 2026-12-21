#!/usr/bin/env node
/**
 * Mint a recipedb API bearer token using the family password.
 *
 * Usage:
 *   RECIPEDB_PASSWORD=... npm run token:create --silent -- [name]
 *   npm run token:create -- --name "scan backfill" --base https://recipedb.k.pd.o
 *
 * Environment:
 *   RECIPEDB_BASE      Server base URL (default: http://localhost:3000)
 *   RECIPEDB_PASSWORD  Family password; prompted on a TTY when omitted
 *
 * The plaintext secret is printed to stdout (and only once); status messages
 * go to stderr so `TOKEN=$(npm run token:create --silent -- name)` captures
 * just the token.
 */

const args = process.argv.slice(2);
let base = process.env.RECIPEDB_BASE ?? "http://localhost:3000";
let name = null;
let explicitName = false;

function usage() {
  console.error(
    'usage: npm run token:create -- [--name <label>] [--base <url>] [label]',
  );
}

for (let i = 0; i < args.length; i += 1) {
  const arg = args[i];
  if (arg === "--name") {
    const value = args[i + 1];
    if (!value) fatal("--name requires a value");
    name = value;
    explicitName = true;
    i += 1;
  } else if (arg === "--base") {
    const value = args[i + 1];
    if (!value) fatal("--base requires a value");
    base = value;
    i += 1;
  } else if (arg === "--help" || arg === "-h") {
    usage();
    process.exit(0);
  } else if (arg.startsWith("-")) {
    usage();
    fatal(`unknown argument: ${arg}`);
  } else if (name === null) {
    name = arg;
    explicitName = true;
  } else if (!explicitName) {
    name = arg;
  } else {
    usage();
    fatal(`unexpected argument: ${arg}`);
  }
}

base = base.replace(/\/+$/, "");

function fatal(message) {
  console.error(message);
  process.exit(1);
}

if (name === null) name = "cli";
name = name.trim();
if (!name || name.length > 64) {
  fatal("token name must be between 1 and 64 characters");
}

function readHidden(prompt) {
  return new Promise((resolve) => {
    const { stdin, stderr } = process;
    stderr.write(prompt);
    stdin.setRawMode(true);
    stdin.resume();
    stdin.setEncoding("utf8");
    let value = "";

    function cleanup() {
      stdin.removeListener("data", onData);
      stdin.setRawMode(false);
      stdin.pause();
    }

    function onData(chunk) {
      for (const ch of chunk) {
        if (ch === "\r" || ch === "\n") {
          cleanup();
          stderr.write("\n");
          resolve(value);
          return;
        }
        if (ch === "\u0003") {
          cleanup();
          stderr.write("\n");
          process.exit(130);
        }
        if (ch === "\u0004") {
          cleanup();
          stderr.write("\n");
          resolve(value);
          return;
        }
        if (ch === "\u007f" || ch === "\u0008") {
          value = value.slice(0, -1);
          continue;
        }
        value += ch;
      }
    }

    stdin.on("data", onData);
  });
}

async function getPassword() {
  const fromEnv = process.env.RECIPEDB_PASSWORD;
  if (fromEnv) return fromEnv;
  if (!process.stdin.isTTY) {
    fatal("set RECIPEDB_PASSWORD (or run in a terminal to be prompted)");
  }
  const entered = await readHidden("Family password: ");
  if (!entered) fatal("password is required");
  return entered;
}

async function login(password) {
  let response;
  try {
    response = await fetch(`${base}/login`, {
      method: "POST",
      redirect: "manual",
      headers: { "content-type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({ password, next: "/" }).toString(),
    });
  } catch (error) {
    const detail = error instanceof Error ? error.message : String(error);
    const hint =
      base.includes(".k.pd.o")
        ? "; for *.k.pd.o set NODE_EXTRA_CA_CERTS=~/.local/share/mkcert/rootCA.pem"
        : "";
    fatal(`could not reach ${base}/login: ${detail}${hint}`);
  }

  const setCookies =
    typeof response.headers.getSetCookie === "function"
      ? response.headers.getSetCookie()
      : [response.headers.get("set-cookie")].filter(Boolean);
  const cookie = setCookies
    .map((raw) => raw.split(";", 1)[0])
    .find((pair) => pair.startsWith("recipedb_session="));

  if (!cookie) {
    if (response.status === 200) {
      fatal(`login failed: incorrect password, or auth is not configured on ${base}`);
    }
    const hint =
      response.status === 404
        ? ` — ${base} does not look like recipedb; pass --base (or set RECIPEDB_BASE)`
        : "";
    fatal(`login failed (HTTP ${response.status}) at ${base}${hint}`);
  }
  return cookie;
}

async function mint(cookie) {
  let response;
  try {
    response = await fetch(`${base}/api/tokens`, {
      method: "POST",
      headers: {
        cookie,
        "content-type": "application/json",
      },
      body: JSON.stringify({ name }),
    });
  } catch (error) {
    const detail = error instanceof Error ? error.message : String(error);
    fatal(`could not reach ${base}/api/tokens: ${detail}`);
  }

  let data;
  try {
    data = await response.json();
  } catch {
    fatal(`token request failed: HTTP ${response.status} with invalid JSON`);
  }

  if (response.status === 401) {
    fatal("token request unauthorized: login session cookie was not accepted");
  }
  if (response.status !== 201) {
    const reason = data && typeof data === "object" && "error" in data ? `: ${data.error}` : "";
    fatal(`token mint failed (HTTP ${response.status}${reason})`);
  }
  if (!data || typeof data.secret !== "string" || !data.secret.startsWith("rdb_")) {
    fatal("token mint failed: response did not include an rdb_ secret");
  }
  return data;
}

const password = await getPassword();
const cookie = await login(password);
const token = await mint(cookie);

console.error(
  `Minted token "${token.name}" (id ${token.id}) via ${base}; secret shown once:`,
);
process.stdout.write(`${token.secret}\n`);
