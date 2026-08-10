import { mkdir, writeFile } from "node:fs/promises";
import path from "node:path";
import { chromium } from "playwright";
import {
  comparePngBuffers,
  buildVisualManifest,
  maskForCase,
} from "./contracts.mjs";
import {
  captureVisualPage,
  createOverlayPng,
  normalisePngBuffers,
  STABLE_CAPTURE,
} from "./capture.mjs";
import { writeVisualReport } from "./report.mjs";

export const SOURCE_URL =
  process.env.SOURCE_URL ??
  "https://tree-of-life-diamonds-5b313b7b0a66bcc8a.webflow.io";
export const LOCAL_URL = process.env.LOCAL_URL ?? "http://127.0.0.1:3000";

export async function runVisualHarness({
  cases = buildVisualManifest(),
  sourceBase = SOURCE_URL,
  localBase = LOCAL_URL,
  outputRoot = path.resolve("comparison-artifacts/visual/runs"),
  runId = createRunId(),
} = {}) {
  const runDirectory = path.join(outputRoot, runId);
  const visualRoot = outputRoot.endsWith(`${path.sep}runs`)
    ? path.dirname(outputRoot)
    : outputRoot;
  await mkdir(runDirectory, { recursive: true });

  const browser = await chromium.launch({ headless: true });
  const results = [];
  try {
    for (const visualCase of cases) {
      results.push(
        await runCase({
          browser,
          visualCase,
          sourceBase,
          localBase,
          runDirectory,
        }),
      );
    }
  } finally {
    await browser.close();
  }

  const report = {
    runId,
    generatedAt: new Date().toISOString(),
    sourceBase,
    localBase,
    capture: STABLE_CAPTURE,
    exitCode: results.some(
      (result) => result.status === "failed" || result.status === "error",
    )
      ? 1
      : 0,
    cases: results,
    skipped: results.filter((result) => result.status === "skipped"),
  };
  await writeVisualReport({ report, runDirectory, visualRoot });
  return report;
}

async function runCase({
  browser,
  visualCase,
  sourceBase,
  localBase,
  runDirectory,
}) {
  const artifactDirectory = path.join(runDirectory, "cases", visualCase.id);
  await mkdir(artifactDirectory, { recursive: true });
  try {
    let source;
    try {
      source = await captureVisualPage({
        browser,
        base: sourceBase,
        visualCase,
        side: "source",
      });
    } catch (error) {
      return {
        ...visualCase,
        status: "skipped",
        reason: `source capture failed: ${error instanceof Error ? error.message : String(error)}`,
        capture: { ...STABLE_CAPTURE, fontsReady: false },
      };
    }
    if (source.skipped) {
      return skippedCase(visualCase, source, "source");
    }
    const local = await captureVisualPage({
      browser,
      base: localBase,
      visualCase,
      side: "local",
    });
    if (local.skipped) {
      return {
        ...visualCase,
        status: "error",
        reason: `local state driver failed: ${local.reason}`,
        capture: source.capture,
      };
    }

    const artifacts = artifactPaths(visualCase.id);
    await Promise.all([
      writeFile(path.join(runDirectory, artifacts.source), source.png),
      writeFile(path.join(runDirectory, artifacts.local), local.png),
      writeFile(
        path.join(runDirectory, artifacts.overlay),
        createOverlayPng(source.png, local.png),
      ),
    ]);
    const normalised = normalisePngBuffers(source.png, local.png);
    const masks = maskForCase(visualCase);
    const comparison = comparePngBuffers(
      normalised.source,
      normalised.local,
      masks,
    );
    await writeFile(path.join(runDirectory, artifacts.diff), comparison.diff);

    return {
      ...visualCase,
      status: comparison.passed ? "passed" : "failed",
      capture: captureMetadata(source.capture, local.capture),
      masks,
      diff: {
        mismatchPixels: comparison.mismatchPixels,
        maskedPixels: comparison.maskedPixels,
        width: comparison.width,
        height: comparison.height,
        dimensionsDiffer: normalised.dimensionsDiffer,
      },
      artifacts,
    };
  } catch (error) {
    return {
      ...visualCase,
      status: "error",
      reason: error instanceof Error ? error.message : String(error),
      capture: { ...STABLE_CAPTURE, fontsReady: false },
    };
  }
}

function captureMetadata(source, local) {
  return { ...source, source, local };
}

function skippedCase(visualCase, capture, side, fallbackCapture) {
  return {
    ...visualCase,
    status: "skipped",
    reason: `${side} state driver skipped this case: ${capture.reason}`,
    capture: fallbackCapture ?? capture.capture,
  };
}

function artifactPaths(caseId) {
  const directory = path.posix.join("cases", caseId);
  return {
    source: path.posix.join(directory, "source.png"),
    local: path.posix.join(directory, "local.png"),
    overlay: path.posix.join(directory, "overlay.png"),
    diff: path.posix.join(directory, "diff.png"),
  };
}

function createRunId() {
  return new Date().toISOString().replace(/[:.]/g, "-");
}

async function main() {
  const caseId = readOption("--case");
  const manifest = buildVisualManifest();
  const cases = caseId
    ? manifest.filter((visualCase) => visualCase.id === caseId)
    : manifest;
  if (caseId && cases.length === 0)
    throw new Error(`Unknown visual case: ${caseId}`);
  const report = await runVisualHarness({ cases });
  console.log(
    `Visual run ${report.runId}: ${report.cases.length} cases, ${report.skipped.length} skipped, exit ${report.exitCode}`,
  );
  process.exitCode = report.exitCode;
}

function readOption(name) {
  const index = process.argv.indexOf(name);
  return index === -1 ? undefined : process.argv[index + 1];
}

if (
  process.argv[1] &&
  import.meta.url === new URL(`file://${process.argv[1]}`).href
) {
  main().catch((error) => {
    console.error(error);
    process.exitCode = 1;
  });
}
