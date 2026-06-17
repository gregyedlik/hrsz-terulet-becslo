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
2. computes the raw polygon area and perimeter from the outline (shoelace formula, holes subtracted),
3. applies a geometric **rounded-offset correction** to estimate the true parcel area,
4. shows the outline preview and the underlying numbers.

It is a **working estimate**, not an authoritative area. Always verify against the title deed for legal use.

### How the estimate works
The OÉNY outline is consistently *wider* than the legal boundary — it behaves like the true boundary pushed outward by a roughly constant width `d`, with rounded corners. Reversing that offset:

```
A ≈ A_raw − P_raw · d + π · d²
```

- `A_raw` — raw polygon area of the outline (shoelace; interior rings/holes subtracted),
- `P_raw · d` — the perimeter strip removed when shrinking inward by `d`,
- `π · d²` — the rounded-corner correction,
- `d ≈ 2.0 m` — a fixed offset radius, empirically the best fit against parcels with known areas (RMSE ≈ 28 m², all test parcels within ±5%).

The correction works for any Hungarian settlement, because `d` reflects how the OÉNY map is drawn rather than anything parcel-specific.

### Self-check: a parcel inside a parcel
A nice independent validation lives in the app's *Módszer* (Method) section. A donut-shaped lot's **hole is itself another parcel**, so the same physical boundary appears twice in the public data: once as the inner parcel's own outline (drawn ~`d` outward) and once as the hole in the surrounding parcel (drawn ~`d` inward). The two renderings sit a near-constant **≈ 2·d** apart — independently recovering `d ≈ 2 m` straight from public geometry, with no known areas needed. Recovering the inner parcel's area both ways (eroding one outline vs. dilating the hole) agrees to within ~0.2%.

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
- Geometry: shoelace area and perimeter on GeoJSON `Polygon` / `MultiPolygon` (EOV / Hungarian projected coordinates, metres).

---

## Magyarul

### Mit csinál?
Az OÉNY publikus API-ja (`oeny.hu/hk-api`) visszaadja egy telek **térképi körvonalát**, de **nem** ad hiteles, tulajdoni lap szerinti területet. Ez az app:

1. helyrajzi szám (HRSZ) + település alapján lekér egy telket,
2. a körvonalból nyers sokszögterületet és peremhosszt számol (Gauss-/cipőfűző-képlet, a lyukak levonva),
3. egy geometriai **lekerekített offset korrekcióval** megbecsüli a valódi telekterületet,
4. megmutatja a körvonal előnézetét és a háttéradatokat.

Ez **munkabecslés**, nem hiteles területadat. Jogi felhasználás előtt mindig ellenőrizd a tulajdoni lapon.

### Hogyan becsül?
Az OÉNY körvonal következetesen *szélesebb* a valódi telekhatárnál — úgy viselkedik, mintha a valódi határt kb. állandó `d` szélességgel kifelé tolnák, lekerekített sarkokkal. Ezt visszafelé becsülve:

```
A ≈ A_raw − P_raw · d + π · d²
```

- `A_raw` — a körvonal nyers sokszögterülete (cipőfűző-képlet; a belső gyűrűk / lyukak levonva),
- `P_raw · d` — a befelé tolásnál eltűnő peremcsík,
- `π · d²` — a lekerekített sarkok korrekciója,
- `d ≈ 2,0 m` — rögzített offset sugár, ismert területű telkekre illesztve a legkisebb hibával (RMSE ≈ 28 m², a tesztelt telkek ±5%-on belül).

A korrekció bármely magyar településre működik, mert a `d` az OÉNY-térkép rajzolási módját tükrözi, nem telekspecifikus adat.

### Önellenőrzés: telek a telekben
Az app *Módszer* szekciójában egy szép, független ellenőrzés található. Egy lyukas telek **lyuka maga egy másik telek**, így ugyanaz a fizikai határvonal kétszer szerepel a publikus adatokban: egyszer a belső telek saját körvonalaként (~`d`-vel kifelé rajzolva), egyszer a körülvevő telek lyukaként (~`d`-vel befelé rajzolva). A két rajz közel állandó **≈ 2·d** távolságban van — ebből a `d ≈ 2 m` közvetlenül, publikus geometriából adódik, ismert területek nélkül. A belső telek területét kétféleképpen visszaszámolva (az egyik körvonal erodálása vs. a lyuk dilatálása) az eredmény ~0,2%-on belül egyezik.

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
