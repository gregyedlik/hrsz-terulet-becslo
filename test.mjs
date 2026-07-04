/*
 * Tests for derounding.js. Run with:  node test.mjs
 *
 * 1. Synthetic round-trip: known polygons are dilated the way OÉNY draws
 *    outlines (outward offset with round joins tessellated at ~0.19 m), then
 *    the radius estimate and the reconstruction must recover the original
 *    almost exactly.
 * 2. Live self-check (skipped without network): Pápa HRSZ 7 contains HRSZ 9
 *    as a hole, so the reconstructed hole of 7 and the reconstructed outline
 *    of 9 must be the same boundary.
 */
import { createRequire } from "node:module";
const require = createRequire(import.meta.url);
const D = require("./derounding.js");

let failures = 0;
function check(name, cond, detail = "") {
  console.log(`  [${cond ? "ok " : "FAIL"}] ${name}${detail ? `  (${detail})` : ""}`);
  if (!cond) failures += 1;
}

// ---------------------------------------------------------------- dilation

const dist = (a, b) => Math.hypot(b[0] - a[0], b[1] - a[1]);

function signedArea(ring) {
  let t = 0;
  for (let i = 0; i < ring.length - 1; i += 1) {
    t += ring[i][0] * ring[i + 1][1] - ring[i + 1][0] * ring[i][1];
  }
  return t / 2;
}

/** Outward offset of a CCW ring with round (arc-tessellated) convex joins. */
function dilateRing(ring, r) {
  const closed = ring.slice();
  if (dist(closed[0], closed[closed.length - 1]) > 1e-9) closed.push(closed[0]);
  const n = closed.length - 1;
  const out = [];
  for (let i = 0; i < n; i += 1) {
    const prev = closed[(i - 1 + n) % n];
    const cur = closed[i];
    const next = closed[i + 1];
    const dIn = [(cur[0] - prev[0]) / dist(prev, cur), (cur[1] - prev[1]) / dist(prev, cur)];
    const dOut = [(next[0] - cur[0]) / dist(cur, next), (next[1] - cur[1]) / dist(cur, next)];
    // outward normal of a CCW ring is to the RIGHT of travel
    const nIn = [dIn[1], -dIn[0]];
    const nOut = [dOut[1], -dOut[0]];
    const cross = dIn[0] * dOut[1] - dIn[1] * dOut[0];
    if (cross > 1e-12) {
      // convex corner: arc from nIn to nOut, ~0.19 m chords
      const a0 = Math.atan2(nIn[1], nIn[0]);
      let a1 = Math.atan2(nOut[1], nOut[0]);
      while (a1 < a0) a1 += 2 * Math.PI; // counterclockwise sweep, short way
      const steps = Math.max(2, Math.ceil((Math.abs(a1 - a0) * r) / 0.19));
      for (let s = 0; s <= steps; s += 1) {
        const a = a0 + ((a1 - a0) * s) / steps;
        out.push([cur[0] + Math.cos(a) * r, cur[1] + Math.sin(a) * r]);
      }
    } else {
      // concave corner: offset edge lines intersect (sharp)
      const p1 = [cur[0] + nIn[0] * r, cur[1] + nIn[1] * r];
      const p2 = [cur[0] + nOut[0] * r, cur[1] + nOut[1] * r];
      const denom = dIn[0] * dOut[1] - dIn[1] * dOut[0];
      if (Math.abs(denom) < 1e-12) {
        out.push(p1);
      } else {
        const t = ((p2[0] - p1[0]) * dOut[1] - (p2[1] - p1[1]) * dOut[0]) / denom;
        out.push([p1[0] + dIn[0] * t, p1[1] + dIn[1] * t]);
      }
    }
  }
  out.push(out[0].slice());
  return out;
}

function dilatePolygon(rings, r) {
  // exterior CCW dilated outward; holes: erode by dilating the hole ring
  // inward = offset the CW ring the same way after orienting CCW and negating
  const [ext, ...holes] = rings;
  const extCcw = signedArea(ext) > 0 ? ext : ext.slice().reverse();
  const out = [dilateRing(extCcw, r)];
  for (const hole of holes) {
    // hole shrinks: treat hole ring as CCW polygon and offset inward (−r)
    // by dilating the reversed ring; concave/convex swap handled implicitly.
    const holeCw = signedArea(hole) < 0 ? hole : hole.slice().reverse();
    out.push(dilateRing(holeCw, r)); // CW ring + right-normal = inward
  }
  return out;
}

function maxVertexDistanceToRing(ringA, ringB) {
  // max over A-vertices of min distance to B segments
  let worst = 0;
  for (const p of ringA) {
    let best = Infinity;
    for (let i = 0; i < ringB.length - 1; i += 1) {
      const a = ringB[i];
      const b = ringB[i + 1];
      const abx = b[0] - a[0];
      const aby = b[1] - a[1];
      const L2 = abx * abx + aby * aby;
      let t = L2 ? ((p[0] - a[0]) * abx + (p[1] - a[1]) * aby) / L2 : 0;
      t = Math.max(0, Math.min(1, t));
      best = Math.min(best, Math.hypot(p[0] - (a[0] + abx * t), p[1] - (a[1] + aby * t)));
    }
    worst = Math.max(worst, best);
  }
  return worst;
}

// ------------------------------------------------------- synthetic cases

console.log("== synthetic round-trip ==");
const CASES = {
  "L-shape": [[[0, 0], [40, 0], [40, 15], [22, 15], [22, 30], [0, 30], [0, 0]]],
  "slanted quad": [[[0, 0], [35, 6], [30, 28], [-4, 21], [0, 0]]],
  donut: [
    [[0, 0], [60, 0], [60, 60], [0, 60], [0, 0]],
    [[20, 20], [20, 40], [40, 40], [40, 20], [20, 20]],
  ],
  "sharp spike": [[[0, 0], [50, 4], [12, 9], [0, 22], [0, 0]]],
};

for (const [name, rings] of Object.entries(CASES)) {
  for (const r of [1.9, 2.15]) {
    const truth = { type: "Polygon", coordinates: rings };
    const dilated = { type: "Polygon", coordinates: dilatePolygon(rings, r) };
    const rEst = D.estimateRadius(dilated);
    const recon = rEst === null ? { ok: false } : D.reconstruct(dilated, rEst);
    const trueArea = D.geometryArea(truth);
    const okR = rEst !== null && Math.abs(rEst - r) < 0.03;
    const okA = recon.ok && Math.abs(recon.area - trueArea) / trueArea < 0.003;
    let okGeom = false;
    if (recon.ok) {
      okGeom = recon.geometry.coordinates.every(
        (ring, i) => maxVertexDistanceToRing(ring, rings[i]) < 0.05,
      );
    }
    check(
      `${name} r=${r}`,
      okR && okA && okGeom,
      `r_est=${rEst && rEst.toFixed(3)} area=${recon.ok ? recon.area.toFixed(1) : "-"}/${trueArea.toFixed(1)}`,
    );
  }
}

// hole-corrected formula sanity: exact on the synthetic donut
{
  const r = 2.0;
  const rings = CASES.donut;
  const dilated = { type: "Polygon", coordinates: dilatePolygon(rings, r) };
  const rawArea = D.geometryArea(dilated);
  let rawPerim = 0;
  for (const ring of dilated.coordinates) {
    for (let i = 0; i < ring.length - 1; i += 1) rawPerim += dist(ring[i], ring[i + 1]);
  }
  const corrected = D.offsetFormulaArea(rawArea, rawPerim, r, 1);
  const naive = rawArea - rawPerim * r + Math.PI * r * r;
  const truth = D.geometryArea({ type: "Polygon", coordinates: rings });
  // the hole term is a second-order approximation (holes shrink with mitred
  // corners, ~4r² for a rectangular hole vs the π·r² model), so allow a few
  // m² — the point is that the uncorrected formula is ~π·r² ≈ 12.6 m² worse
  check(
    "hole-corrected formula (donut)",
    Math.abs(corrected - truth) < 5.0 && Math.abs(naive - truth) > 10,
    `corrected err=${(corrected - truth).toFixed(2)}, old formula err=${(naive - truth).toFixed(2)}`,
  );
}

// ------------------------------------------------------- live 7/9 check

console.log("== live OÉNY self-check (Pápa 7 / 9) ==");
const API = "https://www.oeny.hu/hk-api";
async function fetchParcel(ksh, lot) {
  const search = await (
    await fetch(`${API}/parcels/search?kshCode=${ksh}&lotNumber=${encodeURIComponent(lot)}`, {
      headers: { Accept: "application/json" },
    })
  ).json();
  const hit = search.find((row) => row.lotNumber === lot);
  const data = await (
    await fetch(`${API}/parcels/bounding-box?id=${hit.id}`, {
      headers: { Accept: "application/json" },
    })
  ).json();
  return data.outline;
}

try {
  const [g7, g9] = await Promise.all([fetchParcel("31945", "7"), fetchParcel("31945", "9")]);
  const r7 = D.estimateRadius(g7);
  const r9 = D.estimateRadius(g9);
  const rec7 = D.reconstruct(g7, r7);
  const rec9 = D.reconstruct(g9, r9);
  check("7 and 9 reconstruct", rec7.ok && rec9.ok, `r7=${r7?.toFixed(3)} r9=${r9?.toFixed(3)}`);
  if (rec7.ok && rec9.ok) {
    const poly7 = rec7.geometry.type === "Polygon" ? rec7.geometry.coordinates : rec7.geometry.coordinates[0];
    const hole = poly7[1];
    const ring9 =
      rec9.geometry.type === "Polygon" ? rec9.geometry.coordinates[0] : rec9.geometry.coordinates[0][0];
    check("7 has a hole", Boolean(hole));
    if (hole) {
      const gap = Math.max(maxVertexDistanceToRing(hole, ring9), maxVertexDistanceToRing(ring9, hole));
      const holeArea = Math.abs(signedArea(hole));
      const area9 = Math.abs(signedArea(ring9));
      check(
        "hole(7) == outline(9): same ideal boundary",
        gap < 0.25 && Math.abs(holeArea - area9) / area9 < 0.01,
        `max gap ${gap.toFixed(3)} m, areas ${holeArea.toFixed(1)} / ${area9.toFixed(1)} m²`,
      );
    }
  }
} catch (error) {
  console.log(`  [skip] live check unavailable: ${error.message}`);
}

console.log();
if (failures) {
  console.log(`${failures} FAILURES`);
  process.exit(1);
}
console.log("all checks passed");
