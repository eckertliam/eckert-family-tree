# Eckert–Walsh–Clark–Fry Family Tree

An interactive family history archive with an animated pedigree explorer, WebGL origins atlas, historical records, and searchable research leads. Built with Vite and MapLibre GL JS (no API keys required), while keeping all genealogy data as standalone JSON files in `public/`.

## Run locally

Requires Node.js 18+ (or Bun).

```sh
git clone git@github.com:eckertliam/eckert-family-tree.git
cd eckert-family-tree
npm install
npm run dev
```

Open [http://127.0.0.1:5173](http://127.0.0.1:5173) in your browser.

## Build for static hosting (GitHub Pages ready)

```sh
npm run build
npm run preview
```

The production output in `dist/` uses relative asset paths (`base: "./"` in `vite.config.js`), so it can be deployed directly to GitHub Pages or any static web server with no backend required.

## Project layout

| File | Purpose |
|---|---|
| `public/family.json` | Ancestors, parent connections, dates, notes, sources, confidence levels, and research leads. |
| `public/map-places.json` | Local place aliases, approximate coordinates, and precision labels. Add a new row to map a newly researched town or region. |
| `public/world-land.svg` | Bundled offline fallback world outline. |
| `public/*.png`, `public/*.jpg` | Local digitized record images linked from profiles. |
| `index.html`, `src/main.js`, `src/styles.css` | App shell, global search, image lightbox, and archival design system. |
| `src/data.js` | Read-only pedigree graph analysis, relationship labels, era parsing, and gazetteer matching. |
| `src/tree.js` | Interactive pedigree canvas (vertical/horizontal modes, Bézier lineage highlighting, minimap, profile drawer). |
| `src/map.js` | WebGL MapLibre GL origins atlas (archival basemap styling, 3D globe toggle, side/branch/era/evidence filters, curved lineage arcs). |
| `src/leads.js` | Searchable and filterable research leads archive. |

## Updating the archive

Family records and locality coordinates remain ordinary JSON files in `public/`, completely separate from application code. Edit `public/family.json` or `public/map-places.json` directly and preserve valid JSON (quoted keys, no comments or trailing commas). Keep person IDs stable since parent links reference them.

## Attribution

- Vector map tiles: [OpenFreeMap](https://openfreemap.org/) / [OpenStreetMap](https://www.openstreetmap.org/copyright) contributors, rendered with [MapLibre GL JS](https://maplibre.org/).
- Fallback map outline: [Natural Earth](https://www.naturalearthdata.com/) (public domain).
- Locality coordinates: [GeoNames](https://www.geonames.org/) ([CC BY 4.0](https://creativecommons.org/licenses/by/4.0/)) and approximate regional centers.
- Linked historical sources and digitized record rights remain with their respective holders.
