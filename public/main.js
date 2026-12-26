import { initTree } from "./app.js";
import { initMap } from "./map.js";

async function readJSON(name) {
  const url = new URL(name, import.meta.url);
  const response = await fetch(url, { cache: "no-cache", credentials: "same-origin" });
  if (!response.ok) throw new Error(`Unable to load ${name} (HTTP ${response.status}).`);
  return response.json();
}

export async function loadArchive() {
  const [family, gazetteer] = await Promise.all([
    readJSON("./family.json"),
    readJSON("./map-places.json"),
  ]);
  if (!family || typeof family.people !== "object" || !family.people?.[family.root] || !Array.isArray(gazetteer)) {
    throw new Error("Archive data is not in the expected format.");
  }
  return { family, gazetteer };
}

export async function startArchive() {
  const loading = document.getElementById("archiveLoading");
  const main = document.getElementById("archiveMain");
  try {
    const { family, gazetteer } = await loadArchive();
    // Make the layout measurable before either controller initializes its canvas.
    main.hidden = false;
    loading.hidden = true;
    const { showProfile } = initTree(family);
    const map = initMap(family, gazetteer, showProfile);
    return { family, map };
  } catch (error) {
    main.hidden = true;
    loading.hidden = false;
    document.getElementById("archiveLoadTitle").textContent = "The archive could not be loaded.";
    document.getElementById("archiveLoadMessage").textContent =
      "Check that family.json and map-places.json are present and valid. If hosting locally, open the site through your local HTTP server, not directly as a file.";
    document.getElementById("archiveRetry").hidden = false;
    console.error("Family archive initialization failed:", error);
    return null;
  }
}
document.getElementById("archiveRetry").addEventListener("click", () => location.reload());
export const archiveReady = startArchive();
