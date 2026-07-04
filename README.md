# HRSZ területbecslő · HRSZ parcel-area estimator

Becsüld meg egy magyar telek (helyrajzi szám / HRSZ) területét az **OÉNY** térképi körvonalából — egy önálló, könnyű webappal.
Estimate the area of a Hungarian land parcel (cadastral lot number, *helyrajzi szám* / HRSZ) from its **OÉNY** map outline — a small, self-contained web app.

> **Keywords / kulcsszavak:** HRSZ, helyrajzi szám, telekterület, telek terület számítás, OÉNY, OÉNY API, ingatlan terület becslés, kataszteri telek, Hungarian land registry, cadastral parcel area, land parcel area, GeoJSON, EOV, shoelace formula, polygon area, offset / erosion correction.

**Magyar leírás lentebb ⬇ · [Ugrás a magyar részhez](#magyarul)**

---

## English

### What it does
Hungary's public building-registry API (**OÉNY**, `oeny.hu/hk-api`) exposes a parcel's **map outline**, but it does **not** return the official, title-deed area. This app:

1. looks up a parcel by settlement + lot number (HRSZ),
2. **measures the outline's offset radius** from its rounded corners, per parcel,
3. **reconstructs the ideal parcel boundary** (straight edges, sharp corners) and renders it over the raw outline,
4. estimates the area from the reconstructed geometry (closed-form offset correction as fallback),
5. shows the preview and the underlying numbers.

It is a **working estimate**, not an authoritative area. Always verify against the title deed for legal use.

### How the estimate works
The OÉNY outline is consistently *wider* than the legal boundary: it is the true parcel polygon pushed outward by a per-parcel constant width `d`, with rounded corners. Two facts make that reversible (`derounding.js`):

1. **The corner arcs have radius exactly `d`.** The rounding is tessellated into ~0.19 m chords, so fitting circles to the short-segment runs measures `d` per parcel (weighted toward long arcs, whose fits are far more reliable). Measured values vary between roughly **1.85 and 2.25 m from parcel to parcel** — a fixed global `d = 2.0 m` (this app's original method) leaves an error of `P·(d_true − 2.0)`, which was the dominant error source.
2. **Every straight cadastral edge appears as a parallel line offset outward by `d`.** Shifting the long edges back inward by the measured `d` and intersecting consecutive edge lines restores the exact corners; genuinely curved boundary sections are offset point by point. The app draws this reconstructed boundary in the preview, and the area estimate is its polygon area.

When the reconstruction fails its internal sanity checks, the app falls back to the closed-form correction with the measured `d`:

```
A ≈ A_raw − P_raw · d + π · d² · (1 − number_of_holes)
```

The `(1 − holes)` factor is new: dilation adds rounded arcs (+π·d² in total) along the outer ring but shrinks holes with sharp corners, so the old `+π·d²` overestimated donut-shaped parcels by ~π·d² ≈ 12.6 m² per hole.

### Self-check: a parcel inside a parcel
A nice independent validation lives in the app's *Módszer* (Method) section. A donut-shaped lot's **hole is itself another parcel**, so the same physical boundary appears twice in the public data: once as the inner parcel's own outline (drawn `d` outward) and once as the hole in the surrounding parcel (drawn `d` inward). Measuring each parcel's own radius from its corner arcs and reconstructing both, the two independently recovered boundaries coincide to within a few centimeters, and the two area estimates agree to ~0.3% — with no known areas used anywhere. `node test.mjs` runs this live check plus synthetic round-trip tests (known polygons dilated the way OÉNY draws outlines must reconstruct exactly).

### Run it
Requires only Python 3 (standard library, no dependencies):

```bash
python3 server.py --port 8099
```

Then open:

```
http://127.0.0.1:8099/index.html
```

### Why it needs a tiny server
The OÉNY API rejects cross-origin browser requests (it returns `403` whenever an `Origin` header is present and sends no CORS headers). A browser cannot strip that header, so a page cannot call OÉNY directly. `server.py` is a minimal **CORS proxy** that serves the static files and forwards `/api/oeny/*` to OÉNY server-side. Any equivalent proxy (Node, a serverless/edge function) would work — but it cannot be removed for live lookups. Everything else is dependency-free **vanilla JavaScript**.

### Tech
- Vanilla JS + HTML + CSS, no build step, no framework.
- Python 3 standard-library HTTP server acting as a static host + OÉNY CORS proxy.
- Geometry (`derounding.js`, dependency-free): per-parcel radius estimation by circle-fitting corner arcs, ideal-boundary reconstruction by edge offsetting + line intersection, shoelace area on GeoJSON `Polygon` / `MultiPolygon` (EOV / Hungarian projected coordinates, metres).
- Tests: `node test.mjs` (synthetic dilate→reconstruct round-trips + the live 7/9 hole self-check).

---

## Magyarul

### Mit csinál?
Az OÉNY publikus API-ja (`oeny.hu/hk-api`) visszaadja egy telek **térképi körvonalát**, de **nem** ad hiteles, tulajdoni lap szerinti területet. Ez az app:

1. helyrajzi szám (HRSZ) + település alapján lekér egy telket,
2. a körvonal lekerekített sarkaiból **telkenként megméri az offset sugarat**,
3. **rekonstruálja az ideális telekhatárt** (egyenes élek, éles sarkok), és a nyers körvonal fölé rajzolja,
4. a területet a rekonstruált geometriából becsüli (tartalékként zárt képletes offset korrekció),
5. megmutatja az előnézetet és a háttéradatokat.

Ez **munkabecslés**, nem hiteles területadat. Jogi felhasználás előtt mindig ellenőrizd a tulajdoni lapon.

### Hogyan becsül?
Az OÉNY körvonal következetesen *szélesebb* a valódi telekhatárnál: a valódi telekpoligon telkenként állandó `d` szélességgel kifelé tolt, lekerekített sarkú változata. Két tény teszi ezt visszafejthetővé (`derounding.js`):

1. **A sarokívek sugara pontosan `d`.** A lekerekítés ~0,19 m-es húrokra van felbontva, így a rövid szakaszokból álló ívekre kört illesztve a `d` telkenként megmérhető (a hosszú ívek súlyozásával, mert azok illesztése sokkal megbízhatóbb). A mért érték telkenként kb. **1,85 és 2,25 m között** változik — a korábbi rögzített `d = 2,0 m` hibája `P·(d_valós − 2,0)`, és ez volt a becslés fő hibaforrása.
2. **Minden egyenes kataszteri él a körvonalban `d`-vel kifelé tolt párhuzamosként jelenik meg.** A hosszú éleket a mért `d`-vel visszatolva és a szomszédos élek egyeneseit metszve a sarkok pontosan visszaállnak; a valóban íves határszakaszok pontonként tolódnak vissza. Az app ezt a rekonstruált határt rajzolja ki, és a terület ennek a sokszögnek a területe.

Ha a rekonstrukció nem megy át a belső ellenőrzéseken, marad a zárt képlet a mért `d`-vel:

```
A ≈ A_raw − P_raw · d + π · d² · (1 − lyukak száma)
```

Az `(1 − lyukak)` szorzó új: a dilatáció a külső gyűrű mentén íves sarkokat ad (+π·d² összesen), a lyukakat viszont éles sarkokkal zsugorítja, így a régi `+π·d²` a lyukas telkeket lyukanként ~π·d² ≈ 12,6 m²-rel felülbecsülte.

### Önellenőrzés: telek a telekben
Az app *Módszer* szekciójában egy szép, független ellenőrzés található. Egy lyukas telek **lyuka maga egy másik telek**, így ugyanaz a fizikai határvonal kétszer szerepel a publikus adatokban: egyszer a belső telek saját körvonalaként (`d`-vel kifelé rajzolva), egyszer a körülvevő telek lyukaként (`d`-vel befelé rajzolva). Mindkét telek saját sugarát a sarokívekből megmérve és mindkét geometriát rekonstruálva a két, egymástól függetlenül visszaállított határvonal néhány centiméteren belül egybeesik, a két területbecslés ~0,3%-on belül egyezik — ismert terület felhasználása nélkül. A `node test.mjs` ezt az élő ellenőrzést és szintetikus oda-vissza teszteket futtat (ismert poligonokat OÉNY-módra dilatálva a rekonstrukciónak pontosan vissza kell adnia őket).

### Indítás
Csak Python 3 kell (standard könyvtár, függőség nélkül):

```bash
python3 server.py --port 8099
```

Majd nyisd meg:

```
http://127.0.0.1:8099/index.html
```

### Miért kell hozzá egy kis szerver?
Az OÉNY API elutasítja a böngészőből érkező, eltérő eredetű (cross-origin) kéréseket: `403`-at ad, ha `Origin` fejléc van jelen, és nem küld CORS fejléceket. A böngésző ezt a fejlécet nem tudja eltávolítani, így egy weboldal nem hívhatja közvetlenül az OÉNY-t. A `server.py` egy minimális **CORS proxy**, ami kiszolgálja a statikus fájlokat és szerveroldalon továbbítja az `/api/oeny/*` kéréseket az OÉNY-nek. Bármilyen hasonló proxy (Node, serverless/edge függvény) megfelelne — de élő lekérdezéshez nem hagyható el. Minden más függőség nélküli **vanilla JavaScript**.

---

## Disclaimer / Jogi megjegyzés
This tool provides an **estimate** derived from public OÉNY map geometry. It is **not** an official or title-deed area and is not affiliated with OÉNY. · Ez az eszköz **becslést** ad publikus OÉNY térképi geometriából. **Nem** hiteles vagy tulajdoni lap szerinti terület, és nem áll kapcsolatban az OÉNY-nyel.

## License
[MIT](LICENSE)
