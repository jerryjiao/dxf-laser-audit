#!/usr/bin/env node
import {readFileSync, writeFileSync} from 'node:fs';
import {DEMO_DEFECT_DXF, auditDxfForLaser, cleanDxfForLaser, parseDxf} from '../src/index.mjs';

const args = process.argv.slice(2);
const jsonMode = args.includes('--json');
const demoMode = args.includes('--demo');
const helpMode = args.includes('-h') || args.includes('--help');
const cleanIdx = args.indexOf('--clean');
const cleanOut = cleanIdx >= 0 ? args[cleanIdx + 1] : null;
const gapIdx = args.indexOf('--gap-mm');
const gapMm = gapIdx >= 0 ? Number.parseFloat(args[gapIdx + 1]) || 1.0 : 1.0;

const positional = args.filter((arg, idx) => {
  if (arg.startsWith('-')) return false;
  if (cleanIdx >= 0 && idx === cleanIdx + 1) return false;
  if (gapIdx >= 0 && idx === gapIdx + 1) return false;
  return true;
});

if (helpMode || (!demoMode && positional.length === 0)) {
  process.stdout.write(
    [
      'dxf-laser-audit — Zero-dependency 2D CAD DXF laser-cut preflight & duplicate-line cleaner',
      'Browser visual workbench: https://dxfviewerlab.com',
      '',
      'Usage:',
      '  dxf-laser-audit <file.dxf> [--json] [--clean <repaired.dxf>] [--gap-mm <1.0>]',
      '  dxf-laser-audit --demo [--json]',
      '',
    ].join('\n'),
  );
  process.exit(helpMode ? 0 : 1);
}

const rawText = demoMode ? DEMO_DEFECT_DXF : readFileSync(positional[0], 'utf8');
const doc = parseDxf(rawText);
const report = auditDxfForLaser(doc);

let repairedReport = null;
let cleanupError = null;
if (demoMode || cleanOut) {
  try {
    const cleanedText = cleanDxfForLaser(doc, {gapCloseToleranceMm: gapMm});
    repairedReport = auditDxfForLaser(parseDxf(cleanedText));
    if (cleanOut) writeFileSync(cleanOut, cleanedText, 'utf8');
  } catch (error) {
    cleanupError = error.message;
    repairedReport = null;
  }
}

if (jsonMode) {
  process.stdout.write(JSON.stringify({source: demoMode ? 'built-in-demo' : positional[0], report, repairedReport, ...(cleanupError ? {cleanupError} : {})}, null, 2) + '\n');
} else {
  process.stdout.write(`DXF Laser Preflight (${demoMode ? 'built-in demo' : positional[0]})\n`);
  process.stdout.write(`  Version / Units : ${report.acadVersion} · $INSUNITS=${report.insunits} (${report.unitName})\n`);
  process.stdout.write(`  Dimensions      : ${report.boundsMm.width} x ${report.boundsMm.height} mm\n`);
  process.stdout.write(`  Open Endpoints  : ${report.openEndpoints.length}\n`);
  process.stdout.write(`  Duplicate Lines : ${report.duplicateSegments.length}\n`);
  process.stdout.write(`  Est. Cut @15mm/s: ${report.estimatedCutSecondsAt15MmPerSec} s (${report.totalPathLengthMm} mm)\n`);
  process.stdout.write(`  Status          : ${report.isLaserReady ? 'LASER READY' : 'PREFLIGHT DEFECTS DETECTED'}\n`);
  if (report.unsupportedEntities.length) {
    process.stdout.write(`  Unsupported     : ${report.unsupportedEntities.map((e) => e.kind).join(', ')}\n`);
  }
  if (cleanupError) process.stderr.write(`Cleanup refused: ${cleanupError}\n`);
  if (repairedReport) {
    process.stdout.write(
      `  After Cleanup   : ${repairedReport.openEndpoints.length} open endpoints, ${repairedReport.duplicateSegments.length} duplicate lines (${repairedReport.isLaserReady ? 'LASER READY' : 'CHECK'})\n`,
    );
  }
}

process.exit(!cleanupError && (demoMode || cleanOut ? repairedReport?.isLaserReady : report.isLaserReady) ? 0 : 2);
