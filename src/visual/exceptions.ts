import type { VisualCase, VisualMask } from "./types";

type MaskRegistry = Readonly<Record<string, readonly VisualMask[]>>;

// No clear source defect has been approved for masking yet. Future entries must
// be keyed to one exact route, viewport, and state case.
const registeredMasks: MaskRegistry = {};

export function maskForCase({
  route,
  viewport,
  state,
}: VisualCase): VisualMask[] {
  return [...(registeredMasks[caseKey(route, viewport, state)] ?? [])];
}

function caseKey(
  route: string,
  viewport: VisualCase["viewport"],
  state: VisualCase["state"],
) {
  return `${route}:${viewport}:${state}`;
}
