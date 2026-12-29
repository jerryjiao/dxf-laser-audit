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

import {mkdtempSync, readFileSync, writeFileSync, rmSync, existsSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {spawnSync} from 'node:child_process';
import {fileURLToPath} from 'node:url';

const circle = ['0', 'CIRCLE', '8', 'HOLES', '10', '30', '20', '30', '40', '2'];
const arc = ['0', 'ARC', '8', 'CUT', '10', '0', '20', '0', '40', '10', '50', '0', '51', '90'];
const openPolyline = ['0', 'LWPOLYLINE', '8', 'CUT', '90', '3', '70', '0', '10', '0', '20', '0', '42', '0.5', '10', '10', '20', '0', '42', '-0.25', '10', '10', '20', '10'];
const ellipse = ['0', 'ELLIPSE', '8', 'CUT', '10', '0', '20', '0', '11', '10', '21', '0', '40', '0.5', '41', '0', '42', '6.283185307'];
const cli = fileURLToPath(new URL('../bin/dxf-laser-audit.js', import.meta.url));
function drawing(entities, units = 4) {
  return ['0', 'SECTION', '2', 'HEADER', '9', '$INSUNITS', '70', String(units), '0', 'ENDSEC',
    '0', 'SECTION', '2', 'ENTITIES', ...entities.flat(), '0', 'ENDSEC', '0', 'EOF'].join('\n') + '\n';
}
function withFiles(text, run) {
  const dir = mkdtempSync(join(tmpdir(), 'dxf-laser-test-'));
  try {
    const input = join(dir, 'input.dxf');
    const output = join(dir, 'cleaned.dxf');
    writeFileSync(input, text);
    run(input, output);
  } finally {
    rmSync(dir, {recursive: true, force: true});
  }
}
for (const [kind, fixture] of [['ARC', arc], ['LWPOLYLINE', openPolyline]]) {
  test(`cleanup preserves open ${kind} and does not report ready`, () => {
    const doc = parseDxf(drawing([circle, fixture]));
    assert.equal(auditDxfForLaser(doc).isLaserReady, false);
    const cleaned = parseDxf(cleanDxfForLaser(doc));
    assert.deepEqual(cleaned.entities, doc.entities);
    assert.equal(auditDxfForLaser(cleaned).isLaserReady, false);
    withFiles(drawing([circle, fixture]), (input, output) => {
      const r = spawnSync(process.execPath, [cli, input, '--json', '--clean', output], {encoding: 'utf8'});
      assert.equal(r.status, 2, r.stdout + r.stderr);
      const result = JSON.parse(r.stdout);
      assert.equal(result.repairedReport.isLaserReady, false);
      assert.deepEqual(parseDxf(readFileSync(output, 'utf8')).entities, doc.entities);
    });
  });
}
test('arc angles and open polyline bulges survive inches-to-mm cleanup', () => {
  const doc = parseDxf(drawing([arc, openPolyline], 1));
  const cleaned = parseDxf(cleanDxfForLaser(doc));
  assert.equal(cleaned.insunits, 4);
  assert.deepEqual(cleaned.entities[0], {...doc.entities[0], radius: 254});
  assert.deepEqual(cleaned.entities[1].vertices, doc.entities[1].vertices.map(v => ({...v, x: v.x * 25.4, y: v.y * 25.4})));
});
test('unsupported entities fail closed without writing cleaned output', () => {
  const doc = parseDxf(drawing([circle, ellipse]));
  assert.equal(auditDxfForLaser(doc).isLaserReady, false);
  assert.throws(() => cleanDxfForLaser(doc), /ELLIPSE/);
  withFiles(drawing([circle, ellipse]), (input, output) => {
    const r = spawnSync(process.execPath, [cli, input, '--json', '--clean', output], {encoding: 'utf8'});
    assert.equal(r.status, 2, r.stdout + r.stderr);
    assert.equal(existsSync(output), false);
    assert.match(JSON.parse(r.stdout).cleanupError, /ELLIPSE/);
  });
});
test('a truly empty drawing is not laser ready', () => {
  const doc = parseDxf(drawing([]));
  assert.equal(auditDxfForLaser(doc).isLaserReady, false);
  assert.throws(() => cleanDxfForLaser(doc), /no supported entities/i);
});

test('closed polyline remains closed with bulges; ordinary ready output still succeeds', () => {
  const closedPolyline = [...openPolyline];
  closedPolyline[closedPolyline.indexOf('70') + 1] = '1';
  const doc = parseDxf(drawing([circle, closedPolyline]));
  const after = parseDxf(cleanDxfForLaser(doc));
  assert.deepEqual(after.entities, doc.entities);
  assert.equal(auditDxfForLaser(after).isLaserReady, true);
  withFiles(drawing([circle, closedPolyline]), (input, output) => {
    const r = spawnSync(process.execPath, [cli, input, '--json', '--clean', output], {encoding: 'utf8'});
    assert.equal(r.status, 0, r.stderr);
    assert.equal(JSON.parse(r.stdout).repairedReport.isLaserReady, true);
  });
});
test('refuses unsupported entity variants and leaves existing output intact', () => {
  const fixtures = [
    [...arc, '30', '2'],
    [...openPolyline, '43', '1'],
    [...circle, '210', '1', '220', '0', '230', '0'],
    ['0', 'LWPOLYLINE', '8', 'CUT', '90', '1', '10', '0', '20', '0'],
  ];
  for (const fixture of fixtures) {
    const doc = parseDxf(drawing([circle, fixture]));
    assert.equal(doc.unsupportedEntities.length, 1);
    assert.equal(auditDxfForLaser(doc).isLaserReady, false);
    assert.throws(() => cleanDxfForLaser(doc), /unsupported entities/i);
    withFiles(drawing([circle, fixture]), (input, output) => {
      writeFileSync(output, 'prior output');
      const r = spawnSync(process.execPath, [cli, input, '--json', '--clean', output], {encoding: 'utf8'});
      assert.equal(r.status, 2);
      assert.equal(readFileSync(output, 'utf8'), 'prior output');
      assert.equal(readFileSync(input, 'utf8'), drawing([circle, fixture]));
    });
  }
});
test('built-in demo still succeeds through command-line entry point', () => {
  const r = spawnSync(process.execPath, [cli, '--demo', '--json'], {encoding: 'utf8'});
  assert.equal(r.status, 0, r.stderr);
  const {report, repairedReport} = JSON.parse(r.stdout);
  assert.equal(report.isLaserReady, false);
  assert.equal(repairedReport.isLaserReady, true);
});

function polyline(vertices, closed = true, layer = 'CUT') {
  return ['0', 'LWPOLYLINE', '8', layer, '90', String(vertices.length), '70', closed ? '1' : '0',
    ...vertices.flatMap(([x, y, bulge = 0]) => ['10', String(x), '20', String(y), '42', String(bulge)])];
}
function circularArc(cx, cy, radius, start, end, layer = 'CUT') {
  return ['0', 'ARC', '8', layer, '10', String(cx), '20', String(cy), '40', String(radius),
    '50', String(start), '51', String(end)];
}
function line(x1, y1, x2, y2) {
  return ['0', 'LINE', '8', 'CUT', '10', String(x1), '20', String(y1), '11', String(x2), '21', String(y2)];
}
for (const bulge of [1, -1]) {
  test(`closed D last-vertex bulge ${bulge}: real bounds, length, no duplicate, CLI cleanup`, () => {
    const source = drawing([polyline([[0, 0, 0], [20, 0, bulge]])]);
    const doc = parseDxf(source);
    const expected = {minX: 0, minY: bulge < 0 ? -10 : 0, maxX: 20, maxY: bulge > 0 ? 10 : 0, width: 20, height: 10};
    assert.deepEqual(doc.boundsMm, expected);
    function check(report) {
      assert.deepEqual(report.boundsMm, expected);
      assert.equal(report.totalPathLengthMm, 51.42);
      assert.equal(report.openEndpoints.length, 0);
      assert.equal(report.duplicateSegments.length, 0);
      assert.equal(report.isLaserReady, true);
    }
    check(auditDxfForLaser(doc));
    withFiles(source, (input, output) => {
      const r = spawnSync(process.execPath, [cli, input, '--json', '--clean', output], {encoding: 'utf8'});
      assert.equal(r.status, 0, r.stdout + r.stderr);
      const result = JSON.parse(r.stdout);
      check(result.report);
      check(result.repairedReport);
      assert.deepEqual(parseDxf(readFileSync(output, 'utf8')).entities, doc.entities);
    });
  });
}
test('split baseline has same D bounds and length; unused open last bulge is ignored', () => {
  const split = auditDxfForLaser(parseDxf(drawing([polyline([[0, 0], [10, 0], [20, 0, 1]])])));
  assert.equal(split.boundsMm.height, 10);
  assert.equal(split.totalPathLengthMm, 51.42);
  assert.equal(split.isLaserReady, true);
  const open = auditDxfForLaser(parseDxf(drawing([polyline([[0, 0], [20, 0, 1]], false)])));
  assert.equal(open.boundsMm.height, 0);
  assert.equal(open.totalPathLengthMm, 20);
  assert.equal(open.openEndpoints.length, 2);
  assert.equal(open.isLaserReady, false);
});
test('opposite semicircles form a circle and do not count as duplicate', () => {
  const report = auditDxfForLaser(parseDxf(drawing([polyline([[0, 0, 1], [20, 0, 1]])])));
  assert.equal(report.boundsMm.height, 20);
  assert.equal(report.totalPathLengthMm, 62.83);
  assert.equal(report.duplicateSegments.length, 0);
  assert.equal(report.isLaserReady, true);
});
test('true duplicated chord or reversed arc still fails, and curved duplicates report true length', () => {
  for (const [b1, b2, length] of [[0, 0, 20], [-1, 1, 31.416], [0.5, -0.5, 23.182]]) {
    const doc = parseDxf(drawing([polyline([[0, 0, b1], [20, 0, b2]])]));
    const report = auditDxfForLaser(doc);
    assert.equal(report.duplicateSegments.length, 1);
    assert.equal(report.duplicateSegments[0].occurrences, 2);
    assert.equal(report.duplicateSegments[0].lengthMm, length);
    assert.equal(report.isLaserReady, false);
    assert.equal(auditDxfForLaser(parseDxf(cleanDxfForLaser(doc))).isLaserReady, false);
  }
});
test('standalone arc and equivalent bulge share bounds and duplicate identity, including wraparound', () => {
  const upper = circularArc(10, 0, 10, 0, 180);
  const baseline = line(0, 0, 20, 0);
  const equivalent = auditDxfForLaser(parseDxf(drawing([upper, baseline])));
  assert.deepEqual(equivalent.boundsMm, {minX: 0, minY: 0, maxX: 20, maxY: 10, width: 20, height: 10});
  assert.equal(equivalent.totalPathLengthMm, 51.42);
  assert.equal(equivalent.isLaserReady, true);
  const quarter = auditDxfForLaser(parseDxf(drawing([circularArc(0, 0, 10, 270, 0)])));
  assert.deepEqual(quarter.boundsMm, {minX: 0, minY: -10, maxX: 10, maxY: 0, width: 10, height: 10});
  assert.equal(quarter.totalPathLengthMm, 15.71);
  const double = auditDxfForLaser(parseDxf(drawing([upper, polyline([[0, 0, -1], [20, 0]], false)])));
  assert.equal(double.duplicateSegments.length, 1);
  assert.equal(double.duplicateSegments[0].lengthMm, 31.416);
  const otherSide = auditDxfForLaser(parseDxf(drawing([upper, circularArc(10, 0, 10, 180, 360)])));
  assert.equal(otherSide.duplicateSegments.length, 0);
  assert.equal(otherSide.isLaserReady, true);
});
test('major and minor bulges differ; cardinal bounds and length respect sweep direction', () => {
  const major = auditDxfForLaser(parseDxf(drawing([polyline([[0, 0, 2], [20, 0]], false)])));
  assert.deepEqual(major.boundsMm, {minX: -2.5, minY: -20, maxX: 22.5, maxY: 0, width: 25, height: 20});
  assert.equal(major.totalPathLengthMm, 55.36);
  const minor = auditDxfForLaser(parseDxf(drawing([polyline([[0, 0, 0.5], [20, 0]], false)])));
  assert.equal(minor.boundsMm.height, 5);
  assert.equal(minor.totalPathLengthMm, 23.18);
  const both = auditDxfForLaser(parseDxf(drawing([polyline([[0, 0, 2], [20, 0, -0.5]])])));
  assert.equal(both.duplicateSegments.length, 0);
  assert.equal(both.isLaserReady, true);
});
test('arc bounds and path agree for inches-to-mm cleanup and unit override', () => {
  const doc = parseDxf(drawing([polyline([[0, 0], [2, 0, -1]])], 1));
  const before = auditDxfForLaser(doc);
  assert.equal(before.boundsMm.width, 50.8);
  assert.equal(before.boundsMm.height, 25.4);
  assert.equal(before.totalPathLengthMm, 130.6);
  const after = auditDxfForLaser(parseDxf(cleanDxfForLaser(doc)));
  assert.deepEqual(after.boundsMm, before.boundsMm);
  assert.equal(after.totalPathLengthMm, before.totalPathLengthMm);
  const override = auditDxfForLaser(doc, {unitOverrideToMm: 1});
  assert.equal(override.boundsMm.width, 2);
  assert.equal(override.boundsMm.height, 1);
  assert.equal(override.totalPathLengthMm, 5.14);
});
test('diagonal quarter-circle bulge matches ARC, including reverse direction and true bounds', () => {
  const q = Math.tan(Math.PI / 8);
  const p = polyline([[10, 0, q], [0, 10]], false);
  const reverse = polyline([[0, 10, -q], [10, 0]], false);
  const standalone = circularArc(0, 0, 10, 0, 90);
  for (const fixture of [p, reverse, standalone]) {
    const report = auditDxfForLaser(parseDxf(drawing([fixture])));
    assert.deepEqual(report.boundsMm, {minX: 0, minY: 0, maxX: 10, maxY: 10, width: 10, height: 10});
    assert.equal(report.totalPathLengthMm, 15.71);
    assert.equal(report.openEndpoints.length, 2);
  }
  const duplicate = auditDxfForLaser(parseDxf(drawing([p, reverse, standalone])));
  assert.equal(duplicate.duplicateSegments.length, 1);
  assert.equal(duplicate.duplicateSegments[0].occurrences, 3);
  assert.equal(duplicate.duplicateSegments[0].lengthMm, 15.708);
  const layers = auditDxfForLaser(parseDxf(drawing([standalone, circularArc(0, 0, 10, 0, 90, 'OTHER')])));
  assert.equal(layers.duplicateSegments.length, 0);
});
test('invalid curved geometry fails closed rather than silently replacing a curve with a chord', () => {
  for (const fixture of [polyline([[0, 0, 1], [0, 0]]), circularArc(0, 0, 0, 0, 90)]) {
    const source = drawing([fixture]);
    const doc = parseDxf(source);
    const report = auditDxfForLaser(doc);
    assert.equal(report.isLaserReady, false);
    assert.match(report.unsupportedEntities[0].reason, /Invalid arc geometry/);
    assert.throws(() => cleanDxfForLaser(doc), /Invalid arc geometry/);
    withFiles(source, (input, output) => {
      const r = spawnSync(process.execPath, [cli, input, '--json', '--clean', output], {encoding: 'utf8'});
      assert.equal(r.status, 2);
      assert.equal(existsSync(output), false);
      assert.match(JSON.parse(r.stdout).cleanupError, /Invalid arc geometry/);
    });
  }
});
