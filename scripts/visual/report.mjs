import { mkdir, readFile, readdir, writeFile } from "node:fs/promises";
import path from "node:path";

export async function writeVisualReport({ report, runDirectory, visualRoot }) {
  await writeFile(
    path.join(runDirectory, "report.json"),
    `${JSON.stringify(report, null, 2)}\n`,
  );

  const latestDirectory = path.join(visualRoot, "latest");
  await mkdir(latestDirectory, { recursive: true });
  const runFromLatest = path.relative(latestDirectory, runDirectory);
  await writeFile(
    path.join(latestDirectory, "index.html"),
    visualReportHtml(report, runFromLatest),
  );
}

export function visualReportHtml(report, artifactPrefix = ".") {
  const rows = report.cases
    .map((visualCase) => {
      const artifacts = visualCase.artifacts ?? {};
      const image = (kind) => {
        const artifact = artifacts[kind];
        return artifact
          ? `<figure><figcaption>${kind}</figcaption><img src="${escapeHtml(path.posix.join(artifactPrefix, artifact))}" loading="lazy"></figure>`
          : "";
      };
      return `<section class="case ${escapeHtml(visualCase.status)}"><h2>${escapeHtml(visualCase.id)}</h2><p>${escapeHtml(visualCase.status)}${visualCase.diff ? ` · ${visualCase.diff.mismatchPixels} unmasked pixels` : ""}</p>${visualCase.reason ? `<p class="reason">${escapeHtml(visualCase.reason)}</p>` : ""}<div class="images">${image("source")}${image("local")}${image("overlay")}${image("diff")}</div></section>`;
    })
    .join("\n");
  return `<!doctype html><html lang="en"><head><meta charset="utf-8"><title>Tree of Life visual comparison</title><style>body{margin:0;background:#16191a;color:#f5f5f5;font:14px system-ui,sans-serif}header{position:sticky;top:0;z-index:1;padding:18px 24px;background:#16191af2;border-bottom:1px solid #555}h1,h2{font-weight:500}.case{padding:24px;border-bottom:1px solid #444}.case.failed h2{color:#ff9c9c}.case.skipped h2{color:#ffd28c}.images{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:18px}figure{margin:0;background:#fff;color:#111}figcaption{padding:8px 12px;background:#eee;text-transform:capitalize}img{display:block;width:100%;height:auto}.reason{color:#ffd28c}@media(max-width:800px){.images{grid-template-columns:1fr}}</style></head><body><header><h1>Tree of Life visual comparison</h1><p>Run ${escapeHtml(report.runId)} · ${escapeHtml(report.generatedAt)} · exit ${report.exitCode}</p></header>${rows}</body></html>`;
}

async function main() {
  const visualRoot = path.resolve("comparison-artifacts/visual");
  const runsDirectory = path.join(visualRoot, "runs");
  const requestedRun = process.argv[2];
  const runId = requestedRun ?? (await latestRunId(runsDirectory));
  if (!runId) throw new Error("No visual harness run is available to report.");
  const runDirectory = path.join(runsDirectory, runId);
  const report = JSON.parse(
    await readFile(path.join(runDirectory, "report.json"), "utf8"),
  );
  await writeVisualReport({ report, runDirectory, visualRoot });
  console.log(
    `Updated comparison-artifacts/visual/latest/index.html from ${runId}`,
  );
}

async function latestRunId(runsDirectory) {
  const entries = await readdir(runsDirectory, { withFileTypes: true });
  return entries
    .filter((entry) => entry.isDirectory())
    .map((entry) => entry.name)
    .sort()
    .at(-1);
}

function escapeHtml(value) {
  return String(value).replace(
    /[&<>'"]/g,
    (character) =>
      ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", "'": "&#39;", '"': "&quot;" })[
        character
      ],
  );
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
