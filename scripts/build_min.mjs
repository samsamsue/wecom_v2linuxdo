#!/usr/bin/env node
import fs from "node:fs";
import path from "node:path";
import { execFileSync } from "node:child_process";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";

const require = createRequire(import.meta.url);
const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const ROOT = path.resolve(__dirname, "..");

function runEsbuild(input, args) {
  const esbuildBin = require.resolve("esbuild/bin/esbuild");
  return execFileSync(process.execPath, [esbuildBin, ...args], {
    input,
    encoding: "utf8",
    maxBuffer: 64 * 1024 * 1024
  });
}

const CSS_VARS = ["RAW_CSS", "WECOM_REFINEMENTS", "WECOM_LATEST_REFINEMENTS", "WECOM_DARK_REFINEMENTS"];
const CSS_PLACEHOLDERS = [
  ["${ROOT_CLASS}", "wcphroot"],
  ["${LOCK_CLASS}", "wcphlock"],
  ["${RAIL_WIDTH}", "981001"],
  ["${STRIP_WIDTH}", "981002"],
  ["${LIST_WIDTH}", "981003"],
  ["${TITLEBAR_HEIGHT}", "981004"],
  ["${NAV2_WIDTH}", "981005"],
  ["${MEMBER_WIDTH}", "981006"],
  ["${IMAGE_MAGNIFIER_LENS_SIZE}", "981007"]
];

function minifyCssTemplate(rawCss) {
  let working = rawCss;
  for (const [, token] of CSS_PLACEHOLDERS) {
    if (working.includes(token)) {
      throw new Error(`Placeholder collision in CSS: ${token}`);
    }
  }
  for (const [expr, token] of CSS_PLACEHOLDERS) {
    working = working.split(expr).join(token);
  }
  const unresolved = working.match(/\$\{[^}]+\}/g);
  if (unresolved) {
    throw new Error(`Unsupported interpolation in CSS block: ${unresolved[0]}`);
  }
  let out = runEsbuild(working, ["--loader=css", "--minify", "--charset=utf8", "--log-level=error"]).trimEnd();
  for (const [expr, token] of CSS_PLACEHOLDERS) {
    out = out.split(token).join(expr);
  }
  return out;
}

function minifyInlineCssBlocks(code) {
  let out = code;
  for (const name of CSS_VARS) {
    const startToken = `const ${name} = String.raw\``;
    const startIdx = out.indexOf(startToken);
    if (startIdx < 0) {
      throw new Error(`Could not find CSS block: ${name}`);
    }
    const contentStart = startIdx + startToken.length;
    const endIdx = out.indexOf("`;", contentStart);
    if (endIdx < 0) {
      throw new Error(`Could not find end of CSS block: ${name}`);
    }
    const rawCss = out.slice(contentStart, endIdx);
    const minifiedCss = minifyCssTemplate(rawCss);
    if (minifiedCss.includes("`")) {
      throw new Error(`Minified CSS for ${name} contains a backtick`);
    }
    out = out.slice(0, contentStart) + minifiedCss + out.slice(endIdx);
  }
  return out;
}

export function buildMinifiedUserscript(source) {
  const normalizedSource = source.replace(/\r\n/g, "\n");
  const marker = "// ==/UserScript==";
  const markerIdx = normalizedSource.indexOf(marker);
  if (markerIdx < 0) {
    throw new Error("Missing // ==/UserScript== header");
  }
  let header = normalizedSource.slice(0, markerIdx + marker.length);
  header = header.replace(
    /^(\/\/ @downloadURL\s+.*\/)linuxdo-wecom\.user\.js$/m,
    "$1linuxdo-wecom.min.user.js"
  );

  let body = normalizedSource.slice(markerIdx + marker.length);
  body = minifyInlineCssBlocks(body);
  body = body.replace(
    'const SCRIPT_DOWNLOAD_URL = "https://raw.githubusercontent.com/samsamsue/wecom_v2linuxdo/main/linuxdo-wecom.user.js";',
    'const SCRIPT_DOWNLOAD_URL = "https://raw.githubusercontent.com/samsamsue/wecom_v2linuxdo/main/linuxdo-wecom.min.user.js";'
  );

  const minBody = runEsbuild(body, [
    "--loader=js",
    "--minify",
    "--target=es2020",
    "--charset=utf8",
    "--legal-comments=none",
    "--log-level=error"
  ]);

  return `${header}\n${minBody.trimEnd()}\n`;
}

function main() {
  const args = new Set(process.argv.slice(2));
  const sourcePath = path.join(ROOT, "linuxdo-wecom.user.js");
  const minPath = path.join(ROOT, "linuxdo-wecom.min.user.js");
  const source = fs.readFileSync(sourcePath, "utf8");
  const output = buildMinifiedUserscript(source);

  if (args.has("--check")) {
    const existing = fs.existsSync(minPath) ? fs.readFileSync(minPath, "utf8") : null;
    if (existing !== output) {
      console.error("Out of sync: linuxdo-wecom.min.user.js");
      process.exit(1);
    }
    console.log("OK: linuxdo-wecom.min.user.js is synchronized");
    return;
  }

  fs.writeFileSync(minPath, output, "utf8");
  const srcBytes = Buffer.byteLength(source, "utf8");
  const minBytes = Buffer.byteLength(output, "utf8");
  const savedPct = ((1 - minBytes / srcBytes) * 100).toFixed(1);
  console.log(
    `Built linuxdo-wecom.min.user.js: ${(srcBytes / 1024).toFixed(1)} KB -> ${(minBytes / 1024).toFixed(1)} KB (-${savedPct}%)`
  );
}

if (process.argv[1] && path.resolve(process.argv[1]) === __filename) {
  main();
}
