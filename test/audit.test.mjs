import assert from 'node:assert/strict';
import test from 'node:test';
import {DEMO_DEFECT_DXF, auditDxfForLaser, cleanDxfForLaser, parseDxf} from '../src/index.mjs';

test('detects open gap and duplicate segment in demo DXF, then repairs into closed laser-ready LWPOLYLINE', () => {
  const doc = parseDxf(DEMO_DEFECT_DXF);
  const before = auditDxfForLaser(doc);
  assert.equal(before.isLaserReady, false);
  assert.equal(before.openEndpoints.length, 2);
  assert.equal(before.openEndpoints[0].nearestGapMm, 0.85);
  assert.equal(before.duplicateSegments.length, 1);

  const cleaned = cleanDxfForLaser(doc, {gapCloseToleranceMm: 1.0});
  const after = auditDxfForLaser(parseDxf(cleaned));
  assert.equal(after.isLaserReady, true);
  assert.equal(after.openEndpoints.length, 0);
  assert.equal(after.duplicateSegments.length, 0);
});
