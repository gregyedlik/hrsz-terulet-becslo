/*
 * De-rounding: recover the ideal parcel geometry from an OÉNY outline.
 *
 * The OÉNY outline is the true cadastral polygon dilated outward by a
 * per-parcel constant radius r (~1.85–2.25 m) with round corner joins,
 * tessellated at ~0.19 m chords. That gives two exploitable facts:
 *
 *   1. every corner arc has radius exactly r  → r is measurable per parcel
 *      by circle-fitting the short-segment runs (length-weighted: long arcs
 *      pin the radius far better than minimal 5-point ones);
 *   2. every straight cadastral edge is present as a parallel line offset
 *      outward by r → offsetting the long edges back inward by r and
 *      intersecting consecutive edge lines recovers the exact corners.
 *
 * Genuinely curved boundary sections (fitted radius far from r over a long
 * enough span) are offset point by point instead. The result is the ideal,
 * zero-width-boundary polygon; its shoelace area is the area estimate.
 *
 * Dependency-free; exposes a single global `Derounding` (works in the
 * browser and in Node via require()).
 */
(function (global) {
  "use strict";

  const SHORT_SEG = 0.45;        // m; shorter segments belong to arc tessellation
  const MIN_ARC_PTS = 5;         // minimum points to circle-fit a run
  const ARC_RADIUS_TOL = 0.3;    // m; |fit − r| below this = corner arc of the dilation
  const RADIUS_WINDOW = 0.08;    // m; cluster window width for radius voting
  const RADIUS_MIN = 0.3;        // m; plausible dilation radius bounds
  const RADIUS_MAX = 30.0;
  const CURVE_MIN_SPAN = 1.5;    // m; shorter runs are always corners, never curves
  const MIN_CORNER_ANGLE = (1.5 * Math.PI) / 180;
  const MERGE_CHORD_TOL = 0.05;  // m; collinear-merge max deviation from chord
  const CROSS_CHECK_TOL = 0.05;  // reconstructed vs. formula area relative mismatch

  // ---------------------------------------------------------------- basics

  const dist = (a, b) => Math.hypot(b[0] - a[0], b[1] - a[1]);

  function polygonsFor(geometry) {
    if (!geometry) return [];
    return geometry.type === "Polygon" ? [geometry.coordinates] : geometry.coordinates || [];
  }

  function signedRingArea(ring) {
    let total = 0;
    for (let i = 0; i < ring.length - 1; i += 1) {
      total += ring[i][0] * ring[i + 1][1] - ring[i + 1][0] * ring[i][1];
    }
    return total / 2;
  }

  function closeRing(ring) {
    const out = ring.slice();
    if (dist(out[0], out[out.length - 1]) > 1e-9) out.push(out[0].slice());
    return out;
  }

  // ------------------------------------------------------ radius estimation

  function kasaCircleFitRadius(pts) {
    const n = pts.length;
    let sx = 0;
    let sy = 0;
    for (const p of pts) {
      sx += p[0];
      sy += p[1];
    }
    sx /= n;
    sy /= n;
    let suu = 0, svv = 0, suv = 0, suuu = 0, svvv = 0, suvv = 0, svuu = 0;
    for (const p of pts) {
      const u = p[0] - sx;
      const v = p[1] - sy;
      suu += u * u;
      svv += v * v;
      suv += u * v;
      suuu += u * u * u;
      svvv += v * v * v;
      suvv += u * v * v;
      svuu += v * u * u;
    }
    const det = suu * svv - suv * suv;
    if (Math.abs(det) < 1e-12) return null;
    const uc = (svv * (suuu + suvv) - suv * (svvv + svuu)) / (2 * det);
    const vc = (suu * (svvv + svuu) - suv * (suuu + suvv)) / (2 * det);
    return Math.sqrt(uc * uc + vc * vc + (suu + svv) / n);
  }

  /** Maximal runs of consecutive short segments; arrays of vertex indices. */
  function shortRuns(ring) {
    const n = ring.length - 1; // closed ring
    const runs = [];
    let cur = null;
    for (let i = 0; i < n; i += 1) {
      if (dist(ring[i], ring[i + 1]) < SHORT_SEG) {
        if (!cur) cur = [i];
        cur.push(i + 1);
      } else if (cur) {
        runs.push(cur);
        cur = null;
      }
    }
    if (cur) runs.push(cur);
    return runs;
  }

  /**
   * Per-parcel dilation radius from corner-arc circle fits, or null when the
   * outline has no usable arcs. Fits are weighted by run length and the
   * densest RADIUS_WINDOW-wide cluster wins (this rejects genuinely curved
   * boundary sections, whose fitted radii differ from r).
   */
  function estimateRadius(geometry) {
    const fits = [];
    for (const polygon of polygonsFor(geometry)) {
      for (const rawRing of polygon) {
        const ring = closeRing(rawRing);
        for (const run of shortRuns(ring)) {
          if (run.length < MIN_ARC_PTS) continue;
          const r = kasaCircleFitRadius(run.map((i) => ring[i]));
          if (r !== null && r > RADIUS_MIN && r < RADIUS_MAX) {
            fits.push([r, run.length - 2]);
          }
        }
      }
    }
    if (!fits.length) return null;
    fits.sort((a, b) => a[0] - b[0]);
    let bestW = 0;
    let bestLo = 0;
    let bestHi = 0;
    let j = 0;
    for (let i = 0; i < fits.length; i += 1) {
      while (j < fits.length && fits[j][0] - fits[i][0] <= RADIUS_WINDOW) j += 1;
      let w = 0;
      for (let k = i; k < j; k += 1) w += fits[k][1];
      if (w > bestW) {
        bestW = w;
        bestLo = i;
        bestHi = j;
      }
    }
    let sum = 0;
    let wsum = 0;
    for (let k = bestLo; k < bestHi; k += 1) {
      sum += fits[k][0] * fits[k][1];
      wsum += fits[k][1];
    }
    return sum / wsum;
  }

  // -------------------------------------------------- ring reconstruction

  function unit(a, b) {
    const L = dist(a, b);
    return [(b[0] - a[0]) / L, (b[1] - a[1]) / L];
  }

  function offsetLeft(point, dir, d) {
    return [point[0] - dir[1] * d, point[1] + dir[0] * d];
  }

  function intersectLines(p1, d1, p2, d2) {
    const denom = d1[0] * d2[1] - d1[1] * d2[0];
    if (Math.abs(denom) < 1e-12) return null;
    const t = ((p2[0] - p1[0]) * d2[1] - (p2[1] - p1[1]) * d2[0]) / denom;
    return [p1[0] + d1[0] * t, p1[1] + d1[1] * t];
  }

  function project(point, linePt, lineDir) {
    const t = (point[0] - linePt[0]) * lineDir[0] + (point[1] - linePt[1]) * lineDir[1];
    return [linePt[0] + lineDir[0] * t, linePt[1] + lineDir[1] * t];
  }

  /** Ordered cyclic items: ["edge", i, j] or ["run", [indices]]. */
  function ringItems(ring) {
    const n = ring.length - 1;
    const items = [];
    let run = null;
    for (let i = 0; i < n; i += 1) {
      if (dist(ring[i], ring[i + 1]) < SHORT_SEG) {
        if (!run) run = [i];
        run.push(i + 1);
      } else {
        if (run) {
          items.push(["run", run]);
          run = null;
        }
        items.push(["edge", i, i + 1]);
      }
    }
    if (run) {
      if (items.length && items[0][0] === "run") {
        const first = items.shift();
        items.push(["run", run.concat(first[1].map((idx) => idx + n))]);
      } else {
        items.push(["run", run]);
      }
    }
    return items;
  }

  /**
   * True when two consecutive long edges continue one straight cadastral
   * line: every intermediate vertex lies within MERGE_CHORD_TOL of the chord.
   * (An angle test alone would also merge genuine gentle bends and cut their
   * vertex by decimeters.)
   */
  function mergeable(ring, n, pi, pj, i, j) {
    if (pj % n !== i % n) return false;
    const a = ring[pi % n];
    const b = ring[j % n];
    const d = unit(a, b);
    const nx = -d[1];
    const ny = d[0];
    for (let k = pi + 1; k % n !== j % n; k += 1) {
      const v = ring[k % n];
      if (Math.abs((v[0] - a[0]) * nx + (v[1] - a[1]) * ny) > MERGE_CHORD_TOL) return false;
    }
    return true;
  }

  function mergeCollinearEdges(ring, items) {
    const n = ring.length - 1;
    const merged = [];
    for (const item of items) {
      if (item[0] !== "edge") {
        merged.push(item);
        continue;
      }
      const last = merged[merged.length - 1];
      if (last && last[0] === "edge" && mergeable(ring, n, last[1], last[2], item[1], item[2])) {
        merged[merged.length - 1] = ["edge", last[1], item[2]];
        continue;
      }
      merged.push(item);
    }
    if (merged.length >= 2 && merged[0][0] === "edge" && merged[merged.length - 1][0] === "edge") {
      const last = merged[merged.length - 1];
      const first = merged[0];
      if (mergeable(ring, n, last[1], last[2], first[1], first[2])) {
        merged[0] = ["edge", last[1], first[2] + (first[2] < last[1] ? n : 0)];
        merged.pop();
      }
    }
    return merged;
  }

  /**
   * Reconstruct the ideal ring from a dilated ring whose interior lies LEFT
   * of the travel direction (CCW exterior / CW hole): moving every edge line
   * left by `radius` undoes the dilation. Returns a closed ring or null.
   */
  function reconstructRing(rawRing, radius) {
    const ring = closeRing(rawRing);
    const n = ring.length - 1;
    const cyc = (i) => ring[((i % n) + n) % n];

    const items = mergeCollinearEdges(ring, ringItems(ring));
    const edges = [];
    items.forEach((item, k) => {
      if (item[0] === "edge") edges.push([k, item]);
    });
    if (edges.length < 3) return null;

    const lines = new Map();
    for (const [k, item] of edges) {
      const a = cyc(item[1]);
      const b = cyc(item[2]);
      const d = unit(a, b);
      lines.set(k, [offsetLeft(a, d, radius), d]);
    }

    const out = [];
    const m = items.length;
    for (let pos = 0; pos < edges.length; pos += 1) {
      const [k, item] = edges[pos];
      const [kNext, itemNext] = edges[(pos + 1) % edges.length];
      const [p1, d1] = lines.get(k);
      const [p2, d2] = lines.get(kNext);

      let run = null;
      let step = (k + 1) % m;
      if (step !== kNext && items[step][0] === "run") run = items[step];

      let emittedCurve = false;
      if (run && run[1].length >= MIN_ARC_PTS) {
        const pts = run[1].map(cyc);
        const rFit = kasaCircleFitRadius(pts);
        const span = dist(pts[0], pts[pts.length - 1]);
        const isCornerArc = rFit !== null && Math.abs(rFit - radius) <= ARC_RADIUS_TOL;
        if (span >= CURVE_MIN_SPAN && !isCornerArc) {
          out.push(project(pts[0], p1, d1));
          for (let i = 1; i < pts.length - 1; i += 1) {
            out.push(offsetLeft(pts[i], unit(pts[i - 1], pts[i + 1]), radius));
          }
          out.push(project(pts[pts.length - 1], p2, d2));
          emittedCurve = true;
        }
      }

      if (!emittedCurve) {
        const cross = d1[0] * d2[1] - d1[1] * d2[0];
        const dot = d1[0] * d2[0] + d1[1] * d2[1];
        const ang = Math.abs(Math.atan2(cross, dot));
        const gapA = cyc(item[2]);
        const gapB = cyc(itemNext[1]);
        const mid = [(gapA[0] + gapB[0]) / 2, (gapA[1] + gapB[1]) / 2];
        let corner = ang >= MIN_CORNER_ANGLE ? intersectLines(p1, d1, p2, d2) : null;
        if (corner && dist(corner, mid) > 6 * radius + 5) corner = null; // wild glancing intersection
        if (corner) {
          out.push(corner);
        } else {
          const q1 = project(mid, p1, d1);
          const q2 = project(mid, p2, d2);
          out.push([(q1[0] + q2[0]) / 2, (q1[1] + q2[1]) / 2]);
        }
      }
    }

    const cleaned = [out[0]];
    for (let i = 1; i < out.length; i += 1) {
      if (dist(out[i], cleaned[cleaned.length - 1]) > 1e-6) cleaned.push(out[i]);
    }
    if (cleaned.length > 1 && dist(cleaned[0], cleaned[cleaned.length - 1]) <= 1e-6) cleaned.pop();
    if (cleaned.length < 3) return null;
    cleaned.push(cleaned[0].slice());
    return cleaned;
  }

  // ------------------------------------------------------- sanity checking

  function segmentsIntersect(a, b, c, d) {
    const orient = (p, q, r) =>
      (q[0] - p[0]) * (r[1] - p[1]) - (q[1] - p[1]) * (r[0] - p[0]);
    const o1 = orient(a, b, c);
    const o2 = orient(a, b, d);
    const o3 = orient(c, d, a);
    const o4 = orient(c, d, b);
    return o1 * o2 < 0 && o3 * o4 < 0;
  }

  function ringSelfIntersects(ring) {
    const n = ring.length - 1;
    for (let i = 0; i < n; i += 1) {
      for (let j = i + 2; j < n; j += 1) {
        if (i === 0 && j === n - 1) continue; // adjacent through the closure
        if (segmentsIntersect(ring[i], ring[i + 1], ring[j], ring[j + 1])) return true;
      }
    }
    return false;
  }

  // -------------------------------------------------------------- assembly

  function orientRing(ring, wantCcw) {
    const closed = closeRing(ring);
    const ccw = signedRingArea(closed) > 0;
    return ccw === wantCcw ? closed : closed.slice().reverse();
  }

  function geometryArea(geometry) {
    let total = 0;
    for (const polygon of polygonsFor(geometry)) {
      polygon.forEach((ring, index) => {
        const a = Math.abs(signedRingArea(closeRing(ring)));
        total += index === 0 ? a : -a;
      });
    }
    return total;
  }

  function countHoles(geometry) {
    return polygonsFor(geometry).reduce((sum, polygon) => sum + Math.max(0, polygon.length - 1), 0);
  }

  /**
   * Corrected Steiner-type area formula with measured radius and per-hole
   * correction: dilation adds arcs (+π·r² in total) along the outer ring but
   * shrinks each hole with sharp corners (−π·r² each), hence the (1 − holes)
   * factor. Exact for shapes without concavities narrower than r.
   */
  function offsetFormulaArea(rawArea, rawPerimeter, radius, holeCount) {
    return Math.max(
      0,
      rawArea - rawPerimeter * radius + Math.PI * radius * radius * (1 - (holeCount || 0)),
    );
  }

  /**
   * Reconstruct the whole parcel. Returns:
   *   { ok: true, geometry, area, radius }  on success,
   *   { ok: false, radius }                 when reconstruction is unusable
   *                                         (caller falls back to the formula).
   */
  function reconstruct(geometry, radius) {
    if (!Number.isFinite(radius) || radius <= 0) return { ok: false, radius: null };
    const outPolys = [];
    for (const polygon of polygonsFor(geometry)) {
      const outPolygon = [];
      for (let index = 0; index < polygon.length; index += 1) {
        // exterior CCW, holes CW: parcel interior is left of travel for both
        const oriented = orientRing(polygon[index], index === 0);
        const rebuilt = reconstructRing(oriented, radius);
        if (!rebuilt || ringSelfIntersects(rebuilt)) return { ok: false, radius };
        outPolygon.push(rebuilt);
      }
      outPolys.push(outPolygon);
    }
    const outGeometry =
      outPolys.length === 1
        ? { type: "Polygon", coordinates: outPolys[0] }
        : { type: "MultiPolygon", coordinates: outPolys };

    // cross-check against the closed-form offset formula: they must agree
    const area = geometryArea(outGeometry);
    const formula = offsetFormulaArea(
      geometryArea(geometry),
      polygonsFor(geometry).reduce(
        (sum, polygon) =>
          sum +
          polygon.reduce((s, ring) => {
            const closed = closeRing(ring);
            let p = 0;
            for (let i = 0; i < closed.length - 1; i += 1) p += dist(closed[i], closed[i + 1]);
            return s + p;
          }, 0),
        0,
      ),
      radius,
      countHoles(geometry),
    );
    if (!(area > 0) || (formula > 0 && Math.abs(area - formula) / formula > CROSS_CHECK_TOL)) {
      return { ok: false, radius };
    }
    return { ok: true, geometry: outGeometry, area, radius };
  }

  const api = {
    estimateRadius,
    reconstruct,
    offsetFormulaArea,
    geometryArea,
    countHoles,
    // exposed for tests
    _internals: { kasaCircleFitRadius, shortRuns, reconstructRing, ringSelfIntersects },
  };

  if (typeof module !== "undefined" && module.exports) module.exports = api;
  global.Derounding = api;
})(typeof window !== "undefined" ? window : globalThis);
