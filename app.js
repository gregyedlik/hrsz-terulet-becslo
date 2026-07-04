(function () {
  const API_BASE = "/api/oeny";
  const DEFAULT_SETTLEMENT = { name: "Pápa", kshCode: "31945" };
  const FALLBACK_OFFSET_METERS = 2.0; // used only when no corner arcs are measurable

  const state = {
    settlement: DEFAULT_SETTLEMENT,
    lastResult: null,
  };

  const $ = (selector) => document.querySelector(selector);
  const settlementInput = $("#settlementInput");
  const settlementResults = $("#settlementResults");
  const selectedSettlement = $("#selectedSettlement");
  const lookupForm = $("#lookupForm");
  const lotNumberInput = $("#lotNumber");
  const copyButton = $("#copyResult");

  let settlementTimer = null;

  function escapeHtml(value) {
    return String(value ?? "")
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;");
  }

  function normalizeLotNumber(value) {
    return String(value || "")
      .trim()
      .replace(/hrsz\.?|helyrajzi szám/gi, "")
      .replace(/\\/g, "/")
      .replace(/\s+/g, "")
      .replace(/^[:;,-]+|[:;,-]+$/g, "");
  }

  function formatArea(value, decimals = 0) {
    if (!Number.isFinite(value)) return "-";
    return `${new Intl.NumberFormat("hu-HU", {
      maximumFractionDigits: decimals,
      minimumFractionDigits: decimals,
    }).format(value)} m²`;
  }

  function formatNumber(value, decimals = 1) {
    if (!Number.isFinite(value)) return "-";
    return new Intl.NumberFormat("hu-HU", {
      maximumFractionDigits: decimals,
      minimumFractionDigits: decimals,
    }).format(value);
  }

  function apiUrl(path, params) {
    const url = new URL(`${API_BASE}${path}`, location.href);
    Object.entries(params).forEach(([key, value]) => url.searchParams.set(key, value));
    return url.toString();
  }

  async function fetchJson(path, params) {
    const response = await fetch(apiUrl(path, params), { headers: { Accept: "application/json" } });
    if (!response.ok) {
      throw new Error(`HTTP ${response.status}`);
    }
    return response.json();
  }

  function ringArea(ring) {
    let total = 0;
    for (let index = 0; index < ring.length; index += 1) {
      const current = ring[index];
      const next = ring[(index + 1) % ring.length];
      total += current[0] * next[1] - next[0] * current[1];
    }
    return Math.abs(total) / 2;
  }

  function ringPerimeter(ring) {
    let total = 0;
    for (let index = 0; index < ring.length; index += 1) {
      const current = ring[index];
      const next = ring[(index + 1) % ring.length];
      total += Math.hypot(next[0] - current[0], next[1] - current[1]);
    }
    return total;
  }

  function polygonsFor(geometry) {
    if (!geometry) return [];
    return geometry.type === "Polygon" ? [geometry.coordinates] : geometry.coordinates || [];
  }

  function geometryArea(geometry) {
    return polygonsFor(geometry).reduce((sum, polygon) => {
      if (!polygon.length) return sum;
      const outer = ringArea(polygon[0]);
      const holes = polygon.slice(1).reduce((holeSum, ring) => holeSum + ringArea(ring), 0);
      return sum + outer - holes;
    }, 0);
  }

  function geometryPerimeter(geometry) {
    return polygonsFor(geometry).reduce((sum, polygon) => {
      return sum + polygon.reduce((ringSum, ring) => ringSum + ringPerimeter(ring), 0);
    }, 0);
  }

  function flattenPoints(geometry) {
    return polygonsFor(geometry).flatMap((polygon) => polygon.flatMap((ring) => ring));
  }

  function estimateArea(result) {
    if (!result) return NaN;
    if (result.reconstruction && result.reconstruction.ok) {
      return result.reconstruction.area;
    }
    return Derounding.offsetFormulaArea(
      result.rawArea,
      result.rawPerimeter,
      result.radius,
      result.holeCount,
    );
  }

  function setStatus(message, type = "neutral") {
    const status = $("#statusLine");
    status.textContent = message;
    status.dataset.type = type;
  }

  function renderSelectedSettlement() {
    selectedSettlement.textContent = `${state.settlement.name} · ${state.settlement.kshCode}`;
  }

  function renderSettlementResults(rows) {
    settlementResults.innerHTML = rows.length
      ? rows
          .map(
            (row) => `
              <button type="button" data-ksh="${escapeHtml(row.kshCode)}" data-name="${escapeHtml(row.name)}">
                ${escapeHtml(row.name)} · ${escapeHtml(row.kshCode)}
              </button>
            `,
          )
          .join("")
      : "";

    settlementResults.querySelectorAll("button").forEach((button) => {
      button.addEventListener("click", () => {
        state.settlement = { name: button.dataset.name, kshCode: button.dataset.ksh };
        settlementInput.value = state.settlement.name;
        settlementResults.innerHTML = "";
        renderSelectedSettlement();
        renderCurrentResult();
      });
    });
  }

  async function searchSettlements(searchString) {
    if (!searchString.trim()) {
      renderSettlementResults([]);
      return;
    }
    try {
      const rows = await fetchJson("/settlements/search", { searchString });
      renderSettlementResults(rows.slice(0, 8));
    } catch (error) {
      renderSettlementResults([]);
      setStatus(`Településkeresés nem sikerült: ${error.message}`, "error");
    }
  }

  function setResultCard(selector, label, value, body) {
    const node = $(selector);
    node.innerHTML = `
      <span>${escapeHtml(label)}</span>
      <strong>${escapeHtml(value)}</strong>
      <p>${escapeHtml(body)}</p>
    `;
  }

  function renderDetails(result) {
    $("#detailRows").innerHTML = `
      <tr><th>Település</th><td>${escapeHtml(result.settlementName)} · ${escapeHtml(result.kshCode)}</td></tr>
      <tr><th>Hrsz.</th><td>${escapeHtml(result.lotNumber)}</td></tr>
      <tr><th>OÉNY azonosító</th><td>${escapeHtml(result.id)}</td></tr>
      <tr><th>Befoglaló méret</th><td>${escapeHtml(result.bboxLabel)}</td></tr>
      <tr><th>Peremhossz</th><td>${escapeHtml(formatNumber(result.rawPerimeter, 1))} m</td></tr>
      <tr><th>Koordinátapontok</th><td>${escapeHtml(result.pointCount)}</td></tr>
      <tr><th>Offset sugár (d)</th><td>${escapeHtml(formatNumber(result.radius, 3))} m · ${result.radiusMeasured ? "sarokívekből mérve" : "alapértelmezett"}</td></tr>
      <tr><th>Módszer</th><td>${result.reconstruction?.ok ? "ideális geometria rekonstrukció" : "zárt képletes offset korrekció"}</td></tr>
    `;
  }

  function renderOutline(result) {
    const target = $("#outlinePreview");
    const points = result.points;
    if (!points.length) {
      target.innerHTML = "<span>Nincs körvonal adat</span>";
      return;
    }

    const xs = points.map((point) => point[0]);
    const ys = points.map((point) => point[1]);
    const minX = Math.min(...xs);
    const maxX = Math.max(...xs);
    const minY = Math.min(...ys);
    const maxY = Math.max(...ys);
    const width = Math.max(maxX - minX, 1);
    const height = Math.max(maxY - minY, 1);
    const padding = 16;
    const viewWidth = 360;
    const viewHeight = 250;
    const scale = Math.min((viewWidth - padding * 2) / width, (viewHeight - padding * 2) / height);

    const toPath = (geometry) =>
      polygonsFor(geometry)
        .map((polygon) => {
          const rings = polygon.map((ring) =>
            ring
              .map((point, index) => {
                const x = padding + (point[0] - minX) * scale;
                const y = padding + (maxY - point[1]) * scale;
                return `${index === 0 ? "M" : "L"} ${x.toFixed(2)} ${y.toFixed(2)}`;
              })
              .join(" "),
          );
          return `${rings.join(" ")} Z`;
        })
        .join(" ");

    const reconstructed = result.reconstruction?.ok
      ? `<path class="ideal-outline" fill-rule="evenodd" d="${escapeHtml(toPath(result.reconstruction.geometry))}"></path>`
      : "";
    const legend = result.reconstruction?.ok
      ? `<span class="outline-legend"><i class="lg-raw"></i> OÉNY körvonal · <i class="lg-ideal"></i> rekonstruált telekhatár</span>`
      : `<span>${escapeHtml(result.lotNumber)} körvonal</span>`;

    target.innerHTML = `
      <svg viewBox="0 0 ${viewWidth} ${viewHeight}" role="img" aria-label="Telek körvonala és rekonstruált határa">
        <path class="raw-outline" fill-rule="evenodd" d="${escapeHtml(toPath(result.geometry))}"></path>
        ${reconstructed}
      </svg>
      ${legend}
    `;
  }

  function strategyLabel(result) {
    if (!result) return "Becsült terület";
    const radiusLabel = `${result.radiusMeasured ? "mért" : "alap"} d = ${formatNumber(result.radius, 2)} m`;
    return result.reconstruction?.ok
      ? `Rekonstruált geometria (${radiusLabel})`
      : `Offset képlet (${radiusLabel})`;
  }

  function strategyBody(result) {
    if (result.reconstruction?.ok) {
      return "A körvonalból visszaállított ideális telekhatár területe. Munkabecslés, nem hiteles területadat.";
    }
    return "A geometria nem volt rekonstruálható, zárt képletes offset becslés. Munkabecslés, nem hiteles területadat.";
  }

  function renderCurrentResult() {
    const result = state.lastResult;
    if (!result) return;

    setResultCard(
      "#estimatedResult",
      strategyLabel(result),
      formatArea(estimateArea(result)),
      strategyBody(result),
    );
    renderDetails(result);
    renderOutline(result);
  }

  async function lookupLotNumber(lotNumber, settlement = state.settlement) {
    const searchResults = await fetchJson("/parcels/search", {
      kshCode: settlement.kshCode,
      lotNumber,
    });
    const exact = searchResults.find((row) => row.lotNumber === lotNumber) || searchResults[0];
    if (!exact) {
      throw new Error("Nincs találat erre a helyrajzi számra");
    }

    const outline = await fetchJson("/parcels/bounding-box", { id: exact.id });
    const geometry = outline.outline;
    const points = flattenPoints(geometry);
    const bbox = outline.boundingBox || {};
    const bboxWidth = bbox.max && bbox.min ? bbox.max.x - bbox.min.x : NaN;
    const bboxHeight = bbox.max && bbox.min ? bbox.max.y - bbox.min.y : NaN;

    const measuredRadius = Derounding.estimateRadius(geometry);
    const radius = measuredRadius ?? FALLBACK_OFFSET_METERS;
    const reconstruction = Derounding.reconstruct(geometry, radius);

    return {
      id: exact.id,
      lotNumber: outline.lotNumber || exact.lotNumber || lotNumber,
      kshCode: settlement.kshCode,
      settlementName: outline.settlement?.name || settlement.name,
      geometry,
      points,
      rawArea: geometryArea(geometry),
      rawPerimeter: geometryPerimeter(geometry),
      holeCount: Derounding.countHoles(geometry),
      radius,
      radiusMeasured: measuredRadius !== null,
      reconstruction,
      pointCount: points.length,
      bboxLabel: Number.isFinite(bboxWidth) && Number.isFinite(bboxHeight)
        ? `${formatNumber(bboxWidth)} m x ${formatNumber(bboxHeight)} m`
        : "-",
    };
  }

  async function handleLookup(event) {
    event.preventDefault();
    const lotNumber = normalizeLotNumber(lotNumberInput.value);
    if (!lotNumber) {
      setStatus("Adj meg egy helyrajzi számot.", "error");
      return;
    }

    lotNumberInput.value = lotNumber;
    copyButton.disabled = true;
    setStatus(`${state.settlement.name} ${lotNumber}: lekérdezés folyamatban...`, "loading");

    try {
      state.lastResult = await lookupLotNumber(lotNumber);
      renderCurrentResult();
      copyButton.disabled = false;
      setStatus(`${state.lastResult.settlementName} ${state.lastResult.lotNumber}: lekérdezés kész.`, "ok");
    } catch (error) {
      state.lastResult = null;
      setStatus(`${error.message}.`, "error");
      setResultCard("#estimatedResult", "Nincs eredmény", "-", "A lekérdezés nem sikerült.");
      copyButton.disabled = true;
    }
  }

  async function copyResult() {
    const result = state.lastResult;
    if (!result) return;
    const lines = [
      `${result.settlementName} ${result.lotNumber} hrsz.`,
      `${strategyLabel(result)}: ${formatArea(estimateArea(result))}`,
      `Peremhossz: ${formatNumber(result.rawPerimeter, 1)} m`,
    ];
    await navigator.clipboard.writeText(lines.join("\n"));
    setStatus(`${result.lotNumber}: eredmény vágólapra másolva.`, "ok");
  }

  settlementInput.addEventListener("input", () => {
    clearTimeout(settlementTimer);
    settlementTimer = setTimeout(() => searchSettlements(settlementInput.value), 250);
  });

  lookupForm.addEventListener("submit", handleLookup);
  copyButton.addEventListener("click", copyResult);

  renderSelectedSettlement();
})();
