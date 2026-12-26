# Eckert–Walsh–Clark–Fry Family Tree

A private family history archive with an interactive pedigree, supporting records, an origins map, and research leads. This repository is a self-contained snapshot of the hosted website: no build step, no API keys, and no JavaScript dependencies.

## Run locally

You need Python 3 (no extra packages).

```sh
git clone git@github.com:eckertliam/eckert-family-tree.git
cd eckert-family-tree
python3 -m http.server 8000 --bind 127.0.0.1 --directory public
```

Open [http://localhost:8000](http://localhost:8000) in your browser. Press Ctrl+C in the terminal to stop the server. If port 8000 is busy, use 8001 instead.

The server binds to your own computer only. For access from another device on a trusted private network, deliberately change the bind address to your computer's LAN IP and use that address in the browser. The basic Python server does **not** provide authentication or HTTPS. Do not expose this site to the public internet or enable GitHub Pages without explicitly deciding how to protect the family information.

## Host elsewhere

The contents of `public/` are ready to serve from any static web server. Point the web server's document root at that directory. Use an authenticated private host, VPN or another suitable access control if hosting beyond your own machine. No backend services are required.

## Update the archive

| File | Purpose |
|---|---|
| `public/family.json` | Ancestors, parent connections, dates, notes, sources, confidence levels, and research leads. |
| `public/index.html`, `public/main.js`, `public/app.js` | Family data loader, tree interface and profile navigation. |
| `public/map-places.json` | Local place aliases, approximate coordinates, and precision labels. Add a new row to map a newly researched town or region. |
| `public/map.js`, `public/map.css` | Origins map, filtering, clustering and controls. |
| `public/world-land.svg` | Bundled world outline. |
| `public/*.png`, `public/*.jpg` | Local digitized record images linked from profiles. |

Family records and locality coordinates are ordinary JSON files, separate from executable code. Edit `public/family.json` directly; preserve valid JSON (quoted keys, no comments or trailing commas). `public/main.js` loads both JSON files over same-origin HTTP, so start the local server instead of opening `index.html` as a file.

Keep person IDs stable when editing data; parent links refer to those IDs. Preserve evidence levels so documented connections stay distinguishable from provisional research. Record source links with each profile, and keep images alongside the web assets if used as relative links.

The map uses the first named place recorded for each ancestor and only approximate localities; it does not assert everyone was born there. Its geography is bundled locally and it does not query a third-party map or geocoding service.

## Privacy and attribution

This is a private archive and contains family information, including some living relatives. Do not make it public without permission. The site does not collect analytics. External source links open their own websites if clicked.

Map outline: [Natural Earth](https://www.naturalearthdata.com/) (public domain). Locality coordinates: [GeoNames](https://www.geonames.org/) ([CC BY 4.0](https://creativecommons.org/licenses/by/4.0/)) and approximate regional centers. Linked historical sources and image rights remain with their respective holders.
