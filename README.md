# dxf-laser-audit

Zero-dependency Node.js CLI and ESM library to audit 2D CAD `.dxf` drawings for **open unclosed laser-cut contours**, **duplicate overlapping double-cut segments**, and **`$INSUNITS` inch/millimeter scaling traps** before importing into LightBurn, RDWorks, SheetCam, or Fusion 360.

Companion visual 2D CAD & vector conversion workbench (100% browser-local, 0 bytes uploaded): **[DXF Viewer Lab (`https://dxfviewerlab.com`)](https://dxfviewerlab.com)**

- **[Online DXF Viewer & Laser Preflight](https://dxfviewerlab.com/)** — Interactive 2D CAD layer toggles, vertex-snapping mm/inch ruler, redline open-contour & double-cut overlay, and cleaned `.dxf` / `1:1 .svg` export.
- **[SVG to DXF Converter](https://dxfviewerlab.com/svg-to-dxf)** — Adaptive Bezier chord-tolerance flattening (`0.02–0.30 mm`), `96/72/90 DPI` physical millimeter calibration, and Y-up CAD coordinate inversion.
- **[DXF to SVG Converter](https://dxfviewerlab.com/dxf-to-svg)** — True `1:1 mm` `viewBox` SVG serializer with `LWPOLYLINE` circular bulge arc reconstruction and connected `LINE/ARC` chain auto-joining.
- **[PNG to DXF Contour Tracer](https://dxfviewerlab.com/png-to-dxf)** — Local Marching Squares + Ramer-Douglas-Peucker contour vectorization with `OUTER_CUT` vs. `INNER_HOLES` layer separation.
- **Streamable HTTP MCP Endpoint** — `POST https://dxfviewerlab.com/mcp` (read-only 2D CAD & laser preflight documentation lookup for AI agents).

## Quick Start

Run instantly with `npx` (requires Node.js 18+, zero third-party dependencies):

```bash
npx dxf-laser-audit --demo
```

Audit a local ASCII `.dxf` file and write a deduplicated, gap-welded millimeter (`$INSUNITS=4`) `.dxf`:

```bash
npx dxf-laser-audit bracket.dxf --clean bracket-cleaned.dxf --gap-mm 1.0
```

The audit uses circular sweep geometry for planar ARC entities and LWPOLYLINE bulge segments, including the closing edge of closed polylines. Bounds include only extrema on the actual arc; estimated cut length uses the arc length rather than the chord. Same-layer, coincident whole arc segments (including reverse traversal) are reported as duplicates, distinct from a straight chord or an opposite-side arc. Partial overlaps are not detected. Curved duplicates are reported, not automatically removed.

Cleanup preserves planar ARC entities (including angular sweep) and open/closed LWPOLYLINE entities (including bulges); only LINE chains are deduplicated and gap-welded. Unresolved open contours remain open and the command exits 2, even if an inspected output file was written. Unsupported entities (e.g. ELLIPSE, SPLINE, INSERT, legacy POLYLINE, non-planar geometry or nonzero polyline width) are reported and cleanup is refused without writing an output file. Empty drawings are not ready. The exporter normalizes supported 2D centerlines to millimeters; it is not a lossless general-purpose DXF editor. Keep the original and inspect the result before manufacturing.

Emit machine-readable JSON for CI or CAM preflight hooks:

```bash
npx dxf-laser-audit bracket.dxf --json
```

## Programmatic Usage

```js
import { readFileSync } from 'node:fs';
import { parseDxf, auditDxfForLaser, cleanDxfForLaser } from 'dxf-laser-audit';

const doc = parseDxf(readFileSync('panel.dxf', 'utf8'));
const report = auditDxfForLaser(doc);

if (!report.isLaserReady) {
  const repairedDxf = cleanDxfForLaser(doc, { gapCloseToleranceMm: 1.0 });
}
```

## License

MIT © [DXF Viewer Lab](https://dxfviewerlab.com)
