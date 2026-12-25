const UNIT_NAMES = {
  0: 'Unitless',
  1: 'Inches',
  2: 'Feet',
  4: 'Millimeters',
  5: 'Centimeters',
  6: 'Meters',
};

const UNIT_TO_MM = {
  0: 1,
  1: 25.4,
  2: 304.8,
  4: 1,
  5: 10,
  6: 1000,
};

export const DEMO_DEFECT_DXF = [
  '0', 'SECTION', '2', 'HEADER',
  '9', '$ACADVER', '1', 'AC1015',
  '9', '$INSUNITS', '70', '4',
  '0', 'ENDSEC',
  '0', 'SECTION', '2', 'ENTITIES',
  '0', 'LINE', '8', 'OUTER_CUT', '10', '0', '20', '0', '11', '120', '21', '0',
  '0', 'LINE', '8', 'OUTER_CUT', '10', '120', '20', '0', '11', '120', '21', '80',
  '0', 'LINE', '8', 'OUTER_CUT', '10', '120', '20', '80', '11', '0.85', '21', '80',
  '0', 'LINE', '8', 'OUTER_CUT', '10', '0', '20', '80', '11', '0', '21', '0',
  '0', 'LINE', '8', 'OUTER_CUT', '10', '0', '20', '0', '11', '120', '21', '0',
  '0', 'CIRCLE', '8', 'MOUNT_HOLES', '10', '15', '20', '15', '40', '2.6',
  '0', 'CIRCLE', '8', 'MOUNT_HOLES', '10', '105', '20', '65', '40', '2.6',
  '0', 'ENDSEC',
  '0', 'EOF',
].join('\n');

function toPairs(text) {
  const lines = String(text).replace(/\r\n/g, '\n').replace(/\r/g, '\n').split('\n');
  const pairs = [];
  for (let i = 0; i + 1 < lines.length; i += 2) {
    const code = Number.parseInt(lines[i].trim(), 10);
    if (Number.isNaN(code)) continue;
    pairs.push([code, lines[i + 1].trim()]);
  }
  return pairs;
}

export function parseDxf(text) {
  if (String(text).startsWith('AutoCAD Binary DXF')) {
    throw new Error('Binary DXF detected. Re-save as ASCII DXF.');
  }
  const pairs = toPairs(text);
  let section = '';
  let acadVersion = 'AC1015';
  let insunits = 0;
  const entities = [];
  const unsupportedEntities = [];
  let i = 0;

  while (i < pairs.length) {
    const [code, val] = pairs[i];
    if (code === 0 && val === 'SECTION') {
      section = pairs[i + 1]?.[1] ?? '';
      i += 2;
      continue;
    }
    if (code === 0 && val === 'ENDSEC') {
      section = '';
      i += 1;
      continue;
    }
    if (section === 'HEADER' && code === 9) {
      const varName = val;
      const next = pairs[i + 1];
      if (varName === '$ACADVER' && next) acadVersion = next[1];
      if (varName === '$INSUNITS' && next) insunits = Number.parseInt(next[1], 10) || 0;
      i += 2;
      continue;
    }
    if (section === 'ENTITIES' && code === 0) {
      const kind = val;
      i += 1;
      const props = [];
      while (i < pairs.length && pairs[i][0] !== 0) {
        props.push(pairs[i]);
        i += 1;
      }
      const getStr = (c, fallback = '0') => props.find((p) => p[0] === c)?.[1] ?? fallback;
      const getNum = (c, fallback = 0) => Number.parseFloat(props.find((p) => p[0] === c)?.[1] ?? String(fallback)) || fallback;
      const layer = getStr(8, '0');
      // This is a 2D centerline exporter; don't silently flatten unsupported geometry.
      const hasNonPlanarGeometry = [30, 31, 38, 39, 210, 220].some((c) =>
        props.some(([pc, pv]) => pc === c && Number(pv) !== 0)
      ) || props.some(([pc, pv]) => pc === 230 && Number(pv) !== 1);
      const hasPolylineWidth = kind === 'LWPOLYLINE' && props.some(([pc, pv]) =>
        [40, 41, 43].includes(pc) && Number(pv) !== 0
      );
      if (hasNonPlanarGeometry || hasPolylineWidth) {
        unsupportedEntities.push({kind, layer, reason: 'Non-planar geometry or polyline width'});
        continue;
      }

      if (kind === 'LINE') {
        entities.push({
          kind: 'LINE',
          layer,
          start: {x: getNum(10), y: getNum(20)},
          end: {x: getNum(11), y: getNum(21)},
        });
      } else if (kind === 'CIRCLE') {
        entities.push({
          kind: 'CIRCLE',
          layer,
          center: {x: getNum(10), y: getNum(20)},
          radius: Math.abs(getNum(40)),
        });
      } else if (kind === 'ARC') {
        entities.push({
          kind: 'ARC',
          layer,
          center: {x: getNum(10), y: getNum(20)},
          radius: Math.abs(getNum(40)),
          startAngleDeg: getNum(50),
          endAngleDeg: getNum(51),
        });
      } else if (kind === 'LWPOLYLINE') {
        const flag = Number.parseInt(getStr(70, '0'), 10) || 0;
        const closed = (flag & 1) === 1;
        const vertices = [];
        let cur = null;
        for (const [pc, pv] of props) {
          if (pc === 10) {
            if (cur) vertices.push(cur);
            cur = {x: Number.parseFloat(pv) || 0, y: 0, bulge: 0};
          } else if (pc === 20 && cur) {
            cur.y = Number.parseFloat(pv) || 0;
          } else if (pc === 42 && cur) {
            cur.bulge = Number.parseFloat(pv) || 0;
          }
        }
        if (cur) vertices.push(cur);
        if (vertices.length >= 2) {
          entities.push({kind: 'LWPOLYLINE', layer, closed, vertices});
        } else {
          unsupportedEntities.push({kind, layer, reason: 'Fewer than two vertices'});
        }
      } else {
        unsupportedEntities.push({kind, layer, reason: 'Unsupported entity type'});
      }
      continue;
    }
    i += 1;
  }

  const unitToMm = UNIT_TO_MM[insunits] ?? 1;
  const unitName = UNIT_NAMES[insunits] ?? 'Unitless';
  let minX = Number.POSITIVE_INFINITY;
  let minY = Number.POSITIVE_INFINITY;
  let maxX = Number.NEGATIVE_INFINITY;
  let maxY = Number.NEGATIVE_INFINITY;

  const visitPt = (x, y) => {
    if (x < minX) minX = x;
    if (y < minY) minY = y;
    if (x > maxX) maxX = x;
    if (y > maxY) maxY = y;
  };

  for (const ent of entities) {
    if (ent.kind === 'LINE') {
      visitPt(ent.start.x, ent.start.y);
      visitPt(ent.end.x, ent.end.y);
    } else if (ent.kind === 'CIRCLE' || ent.kind === 'ARC') {
      visitPt(ent.center.x - ent.radius, ent.center.y - ent.radius);
      visitPt(ent.center.x + ent.radius, ent.center.y + ent.radius);
    } else if (ent.kind === 'LWPOLYLINE') {
      for (const v of ent.vertices) visitPt(v.x, v.y);
    }
  }

  if (!Number.isFinite(minX)) {
    minX = 0;
    minY = 0;
    maxX = 0;
    maxY = 0;
  }

  return {
    acadVersion,
    insunits,
    unitName,
    unitToMm,
    entities,
    unsupportedEntities,
    boundsMm: {
      minX: Number((minX * unitToMm).toFixed(3)),
      minY: Number((minY * unitToMm).toFixed(3)),
      maxX: Number((maxX * unitToMm).toFixed(3)),
      maxY: Number((maxY * unitToMm).toFixed(3)),
      width: Number(((maxX - minX) * unitToMm).toFixed(3)),
      height: Number(((maxY - minY) * unitToMm).toFixed(3)),
    },
  };
}

function quantKey(pt, scaleMm, epsMm = 0.02) {
  return `${Math.round((pt.x * scaleMm) / epsMm)},${Math.round((pt.y * scaleMm) / epsMm)}`;
}

function segKey(a, b, scaleMm, epsMm = 0.02) {
  const ka = quantKey(a, scaleMm, epsMm);
  const kb = quantKey(b, scaleMm, epsMm);
  return ka < kb ? `${ka}->${kb}` : `${kb}->${ka}`;
}

export function auditDxfForLaser(doc, options = {}) {
  const scaleMm = options.unitOverrideToMm ?? doc.unitToMm;
  const epsMm = options.endpointSnapMm ?? 0.02;
  const vertexDeg = new Map();
  const segments = new Map();
  let closedLoops = 0;
  let totalPathLengthMm = 0;

  const bump = (pt, layer) => {
    const key = `${layer}::${quantKey(pt, scaleMm, epsMm)}`;
    const prev = vertexDeg.get(key);
    if (prev) prev.degree += 1;
    else vertexDeg.set(key, {pointMm: {x: Number((pt.x * scaleMm).toFixed(3)), y: Number((pt.y * scaleMm).toFixed(3))}, layer, degree: 1});
  };

  const trackSeg = (a, b, layer) => {
    const lenMm = Math.hypot(b.x - a.x, b.y - a.y) * scaleMm;
    if (lenMm < 0.001) return false;
    const key = `${layer}::${segKey(a, b, scaleMm, epsMm)}`;
    const prev = segments.get(key);
    if (prev) {
      prev.occurrences += 1;
      totalPathLengthMm += lenMm;
      return true;
    }
    totalPathLengthMm += lenMm;
    segments.set(key, {layer, lengthMm: Number(lenMm.toFixed(3)), occurrences: 1});
    return false;
  };

  for (const ent of doc.entities) {
    if (ent.kind === 'CIRCLE') {
      closedLoops += 1;
      totalPathLengthMm += 2 * Math.PI * ent.radius * scaleMm;
    } else if (ent.kind === 'LINE') {
      const isDup = trackSeg(ent.start, ent.end, ent.layer);
      if (!isDup) {
        bump(ent.start, ent.layer);
        bump(ent.end, ent.layer);
      }
    } else if (ent.kind === 'ARC') {
      let sweep = ent.endAngleDeg - ent.startAngleDeg;
      while (sweep <= 0) sweep += 360;
      totalPathLengthMm += ((sweep * Math.PI) / 180) * ent.radius * scaleMm;
      const sRad = (ent.startAngleDeg * Math.PI) / 180;
      const eRad = (ent.endAngleDeg * Math.PI) / 180;
      bump({x: ent.center.x + ent.radius * Math.cos(sRad), y: ent.center.y + ent.radius * Math.sin(sRad)}, ent.layer);
      bump({x: ent.center.x + ent.radius * Math.cos(eRad), y: ent.center.y + ent.radius * Math.sin(eRad)}, ent.layer);
    } else if (ent.kind === 'LWPOLYLINE') {
      const count = ent.closed ? ent.vertices.length : ent.vertices.length - 1;
      for (let i = 0; i < count; i += 1) {
        trackSeg(ent.vertices[i], ent.vertices[(i + 1) % ent.vertices.length], ent.layer);
      }
      if (ent.closed) closedLoops += 1;
      else {
        bump(ent.vertices[0], ent.layer);
        bump(ent.vertices[ent.vertices.length - 1], ent.layer);
      }
    }
  }

  const oddVertices = [...vertexDeg.values()].filter((v) => v.degree % 2 !== 0);
  const openEndpoints = oddVertices.map((node, idx) => {
    let nearestGapMm = null;
    for (let j = 0; j < oddVertices.length; j += 1) {
      if (j === idx) continue;
      const d = Math.hypot(oddVertices[j].pointMm.x - node.pointMm.x, oddVertices[j].pointMm.y - node.pointMm.y);
      if (d > epsMm && (nearestGapMm === null || d < nearestGapMm)) {
        nearestGapMm = Number(d.toFixed(3));
      }
    }
    return {layer: node.layer, pointMm: node.pointMm, nearestGapMm};
  });

  const duplicateSegments = [...segments.values()].filter((s) => s.occurrences > 1);
  const unsupportedEntities = getUnsupportedEntities(doc);
  return {
    acadVersion: doc.acadVersion,
    insunits: doc.insunits,
    unitName: doc.unitName,
    boundsMm: doc.boundsMm,
    totalEntities: doc.entities.length,
    closedLoops,
    totalPathLengthMm: Number(totalPathLengthMm.toFixed(2)),
    estimatedCutSecondsAt15MmPerSec: Math.ceil(totalPathLengthMm / 15 + Math.max(1, closedLoops) * 0.35),
    openEndpoints,
    duplicateSegments,
    unsupportedEntities,
    isLaserReady: doc.entities.length > 0 && unsupportedEntities.length === 0 &&
      openEndpoints.length === 0 && duplicateSegments.length === 0,
  };
}

function getUnsupportedEntities(doc) {
  return [
    ...(doc.unsupportedEntities ?? []),
    ...doc.entities.filter((ent) => !['LINE', 'CIRCLE', 'ARC', 'LWPOLYLINE'].includes(ent.kind))
      .map(({kind, layer}) => ({kind, layer, reason: 'Unsupported entity type'})),
  ];
}

export function cleanDxfForLaser(doc, options = {}) {
  const unsupported = getUnsupportedEntities(doc);
  if (unsupported.length) {
    throw new Error('Cannot safely clean unsupported entities: ' +
      unsupported.map(({kind, layer, reason}) => `${kind} on ${layer} (${reason})`).join(', '));
  }
  if (!doc.entities.length) throw new Error('Cannot clean a drawing with no supported entities.');
  const scaleMm = options.unitOverrideToMm ?? doc.unitToMm;
  const joinEpsMm = options.gapCloseToleranceMm ?? 1.0;
  const seenSegs = new Set();
  const openByLayer = new Map();
  const outLines = [
    '0', 'SECTION', '2', 'HEADER',
    '9', '$ACADVER', '1', 'AC1015',
    '9', '$INSUNITS', '70', '4',
    '0', 'ENDSEC',
    '0', 'SECTION', '2', 'ENTITIES',
  ];

  for (const ent of doc.entities) {
    if (ent.kind === 'CIRCLE') {
      outLines.push(
        '0', 'CIRCLE', '8', ent.layer,
        '10', String(Number((ent.center.x * scaleMm).toFixed(4))),
        '20', String(Number((ent.center.y * scaleMm).toFixed(4))),
        '40', String(Number((ent.radius * scaleMm).toFixed(4))),
      );
    } else if (ent.kind === 'ARC') {
      outLines.push(
        '0', 'ARC', '8', ent.layer,
        '10', String(Number((ent.center.x * scaleMm).toFixed(4))),
        '20', String(Number((ent.center.y * scaleMm).toFixed(4))),
        '40', String(Number((ent.radius * scaleMm).toFixed(4))),
        '50', String(ent.startAngleDeg),
        '51', String(ent.endAngleDeg),
      );
    } else if (ent.kind === 'LWPOLYLINE') {
      outLines.push('0', 'LWPOLYLINE', '8', ent.layer, '90', String(ent.vertices.length), '70', ent.closed ? '1' : '0');
      for (const v of ent.vertices) {
        outLines.push(
          '10', String(Number((v.x * scaleMm).toFixed(4))),
          '20', String(Number((v.y * scaleMm).toFixed(4))),
          '42', String(Number((v.bulge ?? 0).toFixed(6))),
        );
      }
    } else if (ent.kind === 'LINE') {
      const k = `${ent.layer}::${segKey(ent.start, ent.end, scaleMm, 0.02)}`;
      if (seenSegs.has(k)) continue;
      seenSegs.add(k);
      const list = openByLayer.get(ent.layer) ?? [];
      list.push([
        {x: ent.start.x * scaleMm, y: ent.start.y * scaleMm},
        {x: ent.end.x * scaleMm, y: ent.end.y * scaleMm},
      ]);
      openByLayer.set(ent.layer, list);
    }
  }

  for (const [layer, chains] of openByLayer.entries()) {
    const used = new Array(chains.length).fill(false);
    for (let i = 0; i < chains.length; i += 1) {
      if (used[i]) continue;
      used[i] = true;
      const pts = [...chains[i]];
      let grew = true;
      while (grew) {
        grew = false;
        for (let j = 0; j < chains.length; j += 1) {
          if (used[j]) continue;
          const cand = chains[j];
          const head = pts[0];
          const tail = pts[pts.length - 1];
          if (Math.hypot(cand[0].x - tail.x, cand[0].y - tail.y) <= joinEpsMm) {
            pts.push(...cand.slice(1));
            used[j] = true;
            grew = true;
          } else if (Math.hypot(cand[cand.length - 1].x - tail.x, cand[cand.length - 1].y - tail.y) <= joinEpsMm) {
            pts.push(...[...cand].reverse().slice(1));
            used[j] = true;
            grew = true;
          } else if (Math.hypot(cand[cand.length - 1].x - head.x, cand[cand.length - 1].y - head.y) <= joinEpsMm) {
            pts.unshift(...cand.slice(0, -1));
            used[j] = true;
            grew = true;
          } else if (Math.hypot(cand[0].x - head.x, cand[0].y - head.y) <= joinEpsMm) {
            pts.unshift(...[...cand].reverse().slice(0, -1));
            used[j] = true;
            grew = true;
          }
        }
      }
      const closed = pts.length >= 3 && Math.hypot(pts[0].x - pts[pts.length - 1].x, pts[0].y - pts[pts.length - 1].y) <= joinEpsMm;
      const verts = closed ? pts.slice(0, -1) : pts;
      outLines.push('0', 'LWPOLYLINE', '8', layer, '90', String(verts.length), '70', closed ? '1' : '0');
      for (const v of verts) {
        outLines.push('10', String(Number(v.x.toFixed(4))), '20', String(Number(v.y.toFixed(4))));
      }
    }
  }

  outLines.push('0', 'ENDSEC', '0', 'EOF');
  return outLines.join('\n') + '\n';
}
