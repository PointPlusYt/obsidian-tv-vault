import {
  App,
  Modal,
  Notice,
  Plugin,
  PluginSettingTab,
  Setting,
  TFile,
  TFolder,
  normalizePath,
  requestUrl,
} from "obsidian";

// ─── Types ────────────────────────────────────────────────────────────────────

interface TVVaultSettings {
  tvdbApiKey: string;
  tvdbToken: string;
  tvdbTokenExpiry: number;
  vaultFolder: string;
}

const DEFAULT_SETTINGS: TVVaultSettings = {
  tvdbApiKey: "",
  tvdbToken: "",
  tvdbTokenExpiry: 0,
  vaultFolder: "Trackers/TV-Vault",
};

interface SeriesInfo {
  seriesId: string;
  name: string;
  status: string;
  network: string;
  country: string;
  runtime: number;
  rating: string;
  firstAired: string;
  imdbId: string;
  thumbnail: string;
  genres: string[];
  actors: string[];
  summary: string;
  liked: boolean;
  starred: boolean;
  following: boolean
}

interface EpisodeInfo {
  season: number;
  episode: number;
  title: string;
  aired: string;
  episodeId: string;
}

// ─── TVDB API ─────────────────────────────────────────────────────────────────

async function tvdbLogin(apiKey: string): Promise<string> {
  const resp = await requestUrl({
    url: "https://api4.thetvdb.com/v4/login",
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ apikey: apiKey }),
  });
  if (resp.status !== 200) throw new Error("TVDB login failed");
  return resp.json.data.token as string;
}

async function ensureToken(plugin: TVVaultPlugin): Promise<string> {
  const now = Date.now();
  if (plugin.settings.tvdbToken && plugin.settings.tvdbTokenExpiry > now) {
    return plugin.settings.tvdbToken;
  }
  const token = await tvdbLogin(plugin.settings.tvdbApiKey);
  plugin.settings.tvdbToken = token;
  plugin.settings.tvdbTokenExpiry = now + 23 * 60 * 60 * 1000;
  await plugin.saveData(plugin.settings);
  return token;
}

async function tvdbSearchSeries(
  plugin: TVVaultPlugin,
  query: string
): Promise<{ id: number; name: string; firstAired: string; overview: string; image: string }[]> {
  const token = await ensureToken(plugin);
  const resp = await requestUrl({
    url: `https://api4.thetvdb.com/v4/search?query=${encodeURIComponent(query)}&type=series`,
    headers: { Authorization: `Bearer ${token}` },
  });
  if (resp.status !== 200) throw new Error("TVDB search failed");
  const data = resp.json.data ?? [];
  return data.map((s: Record<string, unknown>) => ({
    id: s.tvdb_id ?? s.id,
    name: s.name,
    firstAired: s.first_air_time ?? "",
    overview: s.overview ?? "",
    image: s.image_url ?? s.thumbnail ?? "",
  }));
}

async function tvdbGetSeriesExtended(
  plugin: TVVaultPlugin,
  seriesId: number
): Promise<Record<string, unknown>> {
  const token = await ensureToken(plugin);
  const resp = await requestUrl({
    url: `https://api4.thetvdb.com/v4/series/${seriesId}/extended?meta=episodes&short=false`,
    headers: { Authorization: `Bearer ${token}` },
  });
  if (resp.status !== 200) throw new Error("TVDB series fetch failed");
  return resp.json.data as Record<string, unknown>;
}

async function tvdbGetEpisodes(
  plugin: TVVaultPlugin,
  seriesId: number
): Promise<EpisodeInfo[]> {
  const token = await ensureToken(plugin);
  const episodes: EpisodeInfo[] = [];
  let page = 0;
  while (true) {
    const resp = await requestUrl({
      url: `https://api4.thetvdb.com/v4/series/${seriesId}/episodes/default?page=${page}`,
      headers: { Authorization: `Bearer ${token}` },
    });
    if (resp.status !== 200) break;
    const data = resp.json.data;
    const eps: Record<string, unknown>[] = (data?.episodes ?? []) as Record<string, unknown>[];
    if (eps.length === 0) break;
    for (const ep of eps) {
      const season = Number(ep.seasonNumber ?? 0);
      const epNum = Number(ep.number ?? 0);
      if (season === 0) continue;
      episodes.push({
        season,
        episode: epNum,
        title: (ep.name as string) ?? "TBA",
        aired: (ep.aired as string) ?? "",
        episodeId: String(ep.id ?? ""),
      });
    }
    page++;
    if (eps.length < 100) break;
  }
  return episodes.sort((a, b) =>
    a.season !== b.season ? a.season - b.season : a.episode - b.episode
  );
}

function parseSeriesExtended(data: Record<string, unknown>): SeriesInfo {
  const name = (data.name as string) ?? "";
  const status =
    ((data.status as Record<string, unknown>)?.name as string) ?? "";
  const network =
    ((data.originalNetwork as Record<string, unknown>)?.name as string) ??
    ((data.latestNetwork as Record<string, unknown>)?.name as string) ??
    "";
  const country = (data.originalCountry as string) ?? "";
  const runtime = Number(data.averageRuntime ?? data.runtime ?? 0);
  const rating =
    ((data.contentRatings as Record<string, unknown>[])?.[0]?.name as string) ?? "";
  const firstAired = (data.firstAired as string) ?? "";
  const imdbId =
    ((data.remoteIds as Record<string, unknown>[]) ?? []).find(
      (r) => r.sourceName === "IMDB"
    )?.id as string ?? "";
  const thumbnail = (data.image as string) ?? "";
  const genreArr = (data.genres as Record<string, unknown>[]) ?? [];
  const genres = genreArr.map((g) => g.name as string);
  const actorArr = (data.characters as Record<string, unknown>[]) ?? [];
  const actors = actorArr
    .filter((c) => c.type === 1)
    .slice(0, 10)
    .map((c) => c.personName as string);
  const summary = (data.overview as string) ?? "";

  return {
    seriesId: String(data.id ?? ""),
    name,
    status,
    network,
    country,
    runtime,
    rating,
    firstAired,
    imdbId,
    thumbnail,
    genres,
    actors,
    summary,
    liked: false,
    starred: false,
    following: true,
  };
}

// ─── File helpers ─────────────────────────────────────────────────────────────

function slugify(name: string): string {
  return name.replace(/[\\/:*?"<>|#^[\]]/g, "_").trim();
}

function pad(n: number, len = 2): string {
  return String(n).padStart(len, "0");
}

function episodeLabel(season: number, episode: number): string {
  return `S${pad(season)}E${pad(episode)}`;
}

function buildFrontmatter(info: SeriesInfo, extra: Record<string, unknown> = {}): string {
  const genresYaml = `[${info.genres.map((g) => `"${g}"`).join(", ")}]`;
  const actorsYaml = `[${info.actors.map((a) => `"${a.replace(/"/g, '\\"')}"`).join(", ")}]`;
  const summaryLines = info.summary.split("\n").map((l) => `  ${l}`).join("\n");

  return [
    "---",
    `name: "${info.name.replace(/"/g, '\\"')}"`,
    `status: "${info.status}"`,
    `network: "${info.network}"`,
    `country: "${info.country}"`,
    `runtime: ${info.runtime}`,
    `rating: "${info.rating}"`,
    `first_aired: "${info.firstAired}"`,
    `imdb_id: "${info.imdbId}"`,
    `series_id: "${info.seriesId}"`,
    `thumbnail: "${info.thumbnail}"`,
    `starred: ${extra.starred ?? info.starred}`,
    `liked: ${extra.liked ?? info.liked}`,
    `following: ${extra.following ?? info.following}`,
    `genres: ${genresYaml}`,
    `actors: ${actorsYaml}`,
    `summary: |`,
    summaryLines,
    "---",
  ].join("\n");
}

function buildEpisodeList(
  episodes: EpisodeInfo[],
  watched: Set<string> = new Set(),
  skipped: Set<string> = new Set()
): string {
  if (episodes.length === 0) return "_No episodes found._";
  let out = "## Episodes\n\n";
  let lastSeason = -1;
  for (const ep of episodes) {
    if (ep.season !== lastSeason) {
      if (lastSeason !== -1) out += "\n";
      out += `### Season ${ep.season}\n\n`;
      lastSeason = ep.season;
    }
    const label = episodeLabel(ep.season, ep.episode);
    const key = `${ep.season}x${ep.episode}`;
    const mark = skipped.has(key) ? "▬" : watched.has(key) ? "■" : "□";
    const airedAt = ep.aired == "" || ep.aired == null ? "No date yet" : ep.aired;
    out += `- [${mark}] ${label} - ${ep.title} − 🗓 ${airedAt}\n`;
  }
  return out;
}

function parseWatched(content: string): Set<string> {
  const watched = new Set<string>();
  const re = /^- \[■\] S(\d+)E(\d+)/gm;
  let m: RegExpExecArray | null;
  while ((m = re.exec(content)) !== null) {
    watched.add(`${parseInt(m[1])}x${parseInt(m[2])}`);
  }
  return watched;
}

function parseSkipped(content: string): Set<string> {
  const skipped = new Set<string>();
  const re = /^- \[▬\] S(\d+)E(\d+)/gm;
  let m: RegExpExecArray | null;
  while ((m = re.exec(content)) !== null) {
    skipped.add(`${parseInt(m[1])}x${parseInt(m[2])}`);
  }
  return skipped;
}

async function ensureFolder(app: App, folderPath: string): Promise<void> {
  const normalized = normalizePath(folderPath);
  if (!(app.vault.getAbstractFileByPath(normalized) instanceof TFolder)) {
    await app.vault.createFolder(normalized);
  }
}

// ─── Core actions ─────────────────────────────────────────────────────────────

async function createSeriesNote(
  plugin: TVVaultPlugin,
  seriesId: number
): Promise<void> {
  const data = await tvdbGetSeriesExtended(plugin, seriesId);
  const info = parseSeriesExtended(data);
  const episodes = await tvdbGetEpisodes(plugin, seriesId);

  const slug = slugify(info.name);
  const baseFolder = normalizePath(plugin.settings.vaultFolder);
  const showFolder = normalizePath(`${baseFolder}/Shows/${slug}`);
  const notePath = normalizePath(`${showFolder}/${slug}.md`);

  await ensureFolder(plugin.app, baseFolder);
  await ensureFolder(plugin.app, normalizePath(`${baseFolder}/Shows`));
  await ensureFolder(plugin.app, showFolder);

  if (plugin.app.vault.getAbstractFileByPath(notePath)) {
    new Notice(`"${info.name}" already exists.`);
    return;
  }

  const fm = buildFrontmatter(info);
  const epList = buildEpisodeList(episodes);
  const noteContent = `${fm}\n\n# ${info.name}\n\n${epList}`;

  await plugin.app.vault.create(notePath, noteContent);
  new Notice(`✅ "${info.name}" added to TV-Vault.`);

  const file = plugin.app.vault.getAbstractFileByPath(notePath) as TFile;
  if (file) {
    await plugin.app.workspace.getLeaf(false).openFile(file);
  }
}

async function updateAllShows(plugin: TVVaultPlugin): Promise<void> {
  const showsFolder = normalizePath(`${plugin.settings.vaultFolder}/Shows`);
  const folder = plugin.app.vault.getFolderByPath(showsFolder);

  if (!folder) {
    new Notice("TV-Vault: Shows folder not found.");
    return;
  }

  const files = plugin.app.vault.getMarkdownFiles().filter(f =>
    f.path.startsWith(showsFolder + "/")
  );

  if (files.length === 0) {
    new Notice("TV-Vault: No shows to update.");
    return;
  }

  new Notice(`TV-Vault: Updating all continuing show(s)...`);

  let success = 0;
  let failed = 0;

  for (const file of files) {
    try {
      const cache = plugin.app.metadataCache.getFileCache(file);
      const status = cache?.frontmatter?.status;
      if (status == "Ended") {
        continue;
      }
      await updateShowNote(plugin, file);
      success++;
    } catch (e) {
      console.error(`TV-Vault: Failed to update ${file.name}`, e);
      failed++;
    }
  }

  if (failed === 0) {
    new Notice(`TV-Vault: All ${success} show(s) updated successfully.`);
  } else {
    new Notice(`TV-Vault: ${success} updated, ${failed} failed. Check console.`);
  }
}

async function updateCurrentNote(plugin: TVVaultPlugin): Promise<void> {
  const activeFile = plugin.app.workspace.getActiveFile();
  if (!activeFile) {
    new Notice("No active file.");
    return;
  }

  const showsFolder = normalizePath(`${plugin.settings.vaultFolder}/Shows`);
  if (!activeFile.path.startsWith(showsFolder)) {
    new Notice("This file is not inside the TV-Vault Shows folder.");
    return;
  }
  updateShowNote(plugin, activeFile);
}

async function updateShowNote(plugin: TVVaultPlugin, activeFile: TFile): Promise<void> {

  const content = await plugin.app.vault.read(activeFile);
  const watched = parseWatched(content);
  const skipped = parseSkipped(content);

  const cache = plugin.app.metadataCache.getFileCache(activeFile);
  const fm = cache?.frontmatter;
  if (!fm || !fm.series_id) {
    new Notice("Could not find series_id in frontmatter.");
    return;
  }
  const seriesId = Number(fm.series_id);

  new Notice("Fetching updates from TVDB…");
  const data = await tvdbGetSeriesExtended(plugin, seriesId);
  const info = parseSeriesExtended(data);
  info.starred = fm.starred ?? false;
  info.liked = fm.liked ?? false;

  const episodes = await tvdbGetEpisodes(plugin, seriesId);
  const newFm = buildFrontmatter(info, { starred: info.starred, liked: info.liked, following: info.following });
  const newEpList = buildEpisodeList(episodes, watched, skipped);

  const withoutFm = content.replace(/^---[\s\S]*?---\n?/, "");
  const withoutEp = withoutFm.replace(/## Episodes[\s\S]*$/, "").trimEnd();
  const newContent = `${newFm}\n${withoutEp ? withoutEp + "\n\n" : "\n"}${newEpList}`;

  await plugin.app.vault.modify(activeFile, newContent);
  new Notice(`✅ "${info.name}" updated.`);
}

// ─── .base generator ──────────────────────────────────────────────────────────

async function generateBaseFile(plugin: TVVaultPlugin): Promise<void> {
  const folder = normalizePath(plugin.settings.vaultFolder);
  await ensureFolder(plugin.app, folder);
  const basePath = normalizePath(`${folder}/TV-Vault.base`);
  const showsPath = `${plugin.settings.vaultFolder}/Shows`.replace(/\\/g, "/");

  const content = `filters:
  and:
    - file.folder.contains("${showsPath}")
    - file.hasProperty("name")
properties:
  file.name:
    displayName: Title
  note.status:
    displayName: Status
  note.network:
    displayName: Network
  note.starred:
    displayName: Starred
  note.episodes_total:
    displayName: Total
  note.episodes_watched:
    displayName: Watched
views:
  - type: cards
    name: Cards
    order:
      - file.name
    image: note.thumbnail
  - type: table
    name: Table
    order:
      - file.name
      - note.status
      - note.network
      - note.episodes_watched
      - note.episodes_total
      - note.starred
`;

  const existing = plugin.app.vault.getAbstractFileByPath(basePath);
  if (existing instanceof TFile) {
    await plugin.app.vault.modify(existing, content);
  } else {
    await plugin.app.vault.create(basePath, content);
  }
  new Notice(`✅ TV-Vault.base generated at ${basePath}`);
}

// ─── Twee import ──────────────────────────────────────────────────────────────

interface TweeShow {
  Name?: string;
  SeriesId?: string;
  Status?: string;
  Network?: string;
  Country?: string;
  Runtime?: string;
  Rating?: string;
  FirstAired?: string;
  ImdbId?: string;
  Image?: string;
  Genre?: string;
  Actors?: string;
  Summary?: string;
  Starred?: boolean;
  Liked?: boolean;
  Episodes?: TweeEpisode[];
}

interface TweeEpisode {
  Season?: string;
  Episode?: string;
  Title?: string;
  Aired?: string;
  EpisodeId?: string;
  Watched?: string;
}

async function importFromTwee(plugin: TVVaultPlugin, raw: string): Promise<void> {
  let shows: TweeShow[];
  try {
    const parsed = JSON.parse(raw)[0];
    if (Array.isArray(parsed.Shows)) {
      shows = parsed.Shows;
    } else {
      const firstArr = Object.values(parsed).find((v) => Array.isArray(v));
      shows = (firstArr as TweeShow[]) ?? [];
    }
  } catch (e) {
    new Notice("❌ Invalid JSON file : " + e );
    return;
  }

  if (shows.length === 0) {
    new Notice("No shows found in the import file.");
    return;
  }

  const baseFolder = normalizePath(plugin.settings.vaultFolder);
  await ensureFolder(plugin.app, baseFolder);
  await ensureFolder(plugin.app, normalizePath(`${baseFolder}/Shows`));

  let created = 0;
  let skipped = 0;

  for (const show of shows) {
    const name = show.Name ?? "Unknown";
    const slug = slugify(name);
    const showFolder = normalizePath(`${baseFolder}/Shows/${slug}`);
    const notePath = normalizePath(`${showFolder}/${slug}.md`);

    if (plugin.app.vault.getAbstractFileByPath(notePath)) {
      skipped++;
      continue;
    }

    await ensureFolder(plugin.app, showFolder);

    const genres = (show.Genre ?? "")
      .split("|")
      .map((g: string) => g.trim())
      .filter(Boolean);

    const actors = (show.Actors ?? "")
      .split("|")
      .map((a: string) => a.trim())
      .filter(Boolean);

    const info: SeriesInfo = {
      seriesId: show.SeriesId ?? "",
      name,
      status: show.Status ?? "",
      network: show.Network ?? "",
      country: show.Country ?? "",
      runtime: Number(show.Runtime ?? 0),
      rating: show.Rating ?? "",
      firstAired: show.FirstAired?.split("T")[0] ?? "",
      imdbId: show.ImdbId ?? "",
      thumbnail: show.Image
        ? `https://artworks.thetvdb.com/banners/${show.Image}`
        : "",
      genres,
      actors,
      summary: show.Summary ?? "",
      starred: show.Starred ?? false,
      liked: show.Liked ?? false,
      following: true,
    };

    const episodes: EpisodeInfo[] = (show.Episodes ?? [])
      .filter((ep) => ep.Season !== "0" && ep.Season !== undefined)
      .map((ep) => ({
        season: Number(ep.Season ?? 0),
        episode: Number(ep.Episode ?? 0),
        title: ep.Title ?? "TBA",
        aired: ep.Aired?.split("T")[0] ?? "",
        episodeId: ep.EpisodeId ?? "",
      }))
      .sort((a, b) =>
        a.season !== b.season ? a.season - b.season : a.episode - b.episode
      );

    const watched = new Set<string>(
      (show.Episodes ?? [])
        .filter((ep) => ep.Watched === "1" && ep.Season !== "0")
        .map((ep) => `${Number(ep.Season)}x${Number(ep.Episode)}`)
    );

    const fm = buildFrontmatter(info, { starred: info.starred, liked: info.liked, following: info.following });
    const epList = buildEpisodeList(episodes, watched);
    const noteContent = `${fm}\n\n# ${info.name}\n\n${epList}`;

    await plugin.app.vault.create(notePath, noteContent);
    created++;
  }

  new Notice(`✅ Import complete: ${created} created, ${skipped} skipped.`);
}

// ─── Tasks integration ───────────────────────
function registerTasksStatuses(app: App): void {
  try {
    const plugins = (app as any as Record<string, any>).plugins;
    const enabledPlugins = (plugins as any as Record<string, any>).enabledPlugins;
    if (!(enabledPlugins as any as Record<string, any>).has("obsidian-tasks-plugin")) return;
    const tasks = (plugins as any as Record<string, any>).getPlugin("obsidian-tasks-plugin");
    if (!tasks) return;
    const statusRegistry = (tasks.statusRegistry ?? tasks._statusRegistry) as Record<string, unknown> | undefined;
    console.log(tasks)
    if (!statusRegistry) return;

    const statuses = [
      { symbol: "□", name: "UNSEEN",  nextStatusSymbol: "■", type: "NON_TASK" },
      { symbol: "■", name: "SEEN",    nextStatusSymbol: "▬", type: "NON_TASK" },
      { symbol: "▬", name: "SKIPPED", nextStatusSymbol: "□", type: "NON_TASK" },
    ];

    for (const s of statuses) {
      const hasSymbol = statusRegistry.hasSymbol as ((sym: string) => boolean) | undefined;
      const add = statusRegistry.add as ((s: unknown) => void) | undefined;
      if (!hasSymbol?.(s.symbol)) {
        add?.(s);
      }
    }
  } catch {
    // Tasks plugin not present – silently ignore
  }
}

// ─── Modals ───────────────────────────────────────────────────────────────────

class SearchModal extends Modal {
  private plugin: TVVaultPlugin;

  constructor(app: App, plugin: TVVaultPlugin) {
    super(app);
    this.plugin = plugin;
  }

  onOpen() {
    const { contentEl } = this;
    contentEl.empty();
    contentEl.createEl("h2", { text: "Add a TV Show" });

    const inputDiv = contentEl.createDiv();
    const input = inputDiv.createEl("input", {
      type: "text",
      placeholder: "Search by title…",
    });
    input.style.cssText = "width:100%;margin-bottom:8px;";

    const btnRow = inputDiv.createDiv();
    btnRow.style.cssText = "display:flex;gap:8px;margin-bottom:8px;";
    const searchBtn = btnRow.createEl("button", { text: "Search" });

    const resultsDiv = contentEl.createDiv();

    const doSearch = async () => {
      const q = input.value.trim();
      if (!q) return;
      resultsDiv.empty();
      resultsDiv.createEl("p", { text: "Searching…" });
      try {
        const results = await tvdbSearchSeries(this.plugin, q);
        resultsDiv.empty();
        if (results.length === 0) {
          resultsDiv.createEl("p", { text: "No results found." });
          return;
        }
        for (const r of results.slice(0, 10)) {
          const item = resultsDiv.createDiv();
          item.style.cssText =
            "display:flex;align-items:center;gap:10px;padding:6px 0;cursor:pointer;" +
            "border-bottom:1px solid var(--background-modifier-border);";

          if (r.image) {
            const img = item.createEl("img");
            img.src = r.image;
            img.style.cssText = "width:40px;height:60px;object-fit:cover;border-radius:4px;flex-shrink:0;";
          }

          const info = item.createDiv();
          info.createEl("strong", { text: r.name });
          info.createEl("br");
          info.createEl("small", {
            text: r.firstAired ? `First aired: ${r.firstAired}` : "Date unknown",
          });
          if (r.overview) {
            const ov = info.createEl("p", { text: r.overview });
            ov.style.cssText =
              "font-size:0.8em;color:var(--text-muted);margin:2px 0 0;max-height:40px;overflow:hidden;";
          }

          item.onClickEvent(async () => {
            this.close();
            new Notice(`Adding "${r.name}"…`);
            try {
              await createSeriesNote(this.plugin, Number(r.id));
            } catch (err: unknown) {
              new Notice(`❌ ${err instanceof Error ? err.message : String(err)}`);
            }
          });
        }
      } catch (err: unknown) {
        resultsDiv.empty();
        resultsDiv.createEl("p", {
          text: `Error: ${err instanceof Error ? err.message : String(err)}`,
        });
      }
    };

    searchBtn.onClickEvent(doSearch);
    input.addEventListener("keydown", (e: KeyboardEvent) => {
      if (e.key === "Enter") doSearch();
    });

    input.focus();
  }

  onClose() {
    this.contentEl.empty();
  }
}

class ImportModal extends Modal {
  private plugin: TVVaultPlugin;

  constructor(app: App, plugin: TVVaultPlugin) {
    super(app);
    this.plugin = plugin;
  }

  onOpen() {
    const { contentEl } = this;
    contentEl.empty();
    contentEl.createEl("h2", { text: "Import from Twee" });
    contentEl.createEl("p", {
      text: "Paste the contents of your Twee export JSON, or choose a file.",
      cls: "setting-item-description",
    });

    const textarea = contentEl.createEl("textarea");
    textarea.placeholder = "Paste JSON here…";
    textarea.style.cssText =
      "width:100%;height:200px;margin-bottom:8px;font-family:monospace;font-size:0.85em;";

    const fileInput = contentEl.createEl("input");
    fileInput.type = "file";
    fileInput.accept = ".json";
    fileInput.style.marginBottom = "8px";
    fileInput.onchange = () => {
      const file = fileInput.files?.[0];
      if (!file) return;
      const reader = new FileReader();
      reader.onload = (ev) => {
        textarea.value = (ev.target?.result as string) ?? "";
      };
      reader.readAsText(file);
    };

    const btnRow = contentEl.createDiv();
    btnRow.style.cssText = "display:flex;gap:8px;";

    const importBtn = btnRow.createEl("button", { text: "Import" });
    importBtn.addClass("mod-cta");
    importBtn.onClickEvent(async () => {
      const raw = textarea.value.trim();
      if (!raw) {
        new Notice("Please paste JSON content or pick a file.");
        return;
      }
      this.close();
      await importFromTwee(this.plugin, raw);
    });

    const cancelBtn = btnRow.createEl("button", { text: "Cancel" });
    cancelBtn.onClickEvent(() => this.close());
  }

  onClose() {
    this.contentEl.empty();
  }
}

// ─── Settings tab ─────────────────────────────────────────────────────────────

class TVVaultSettingTab extends PluginSettingTab {
  plugin: TVVaultPlugin;

  constructor(app: App, plugin: TVVaultPlugin) {
    super(app, plugin);
    this.plugin = plugin;
  }

  display(): void {
    const { containerEl } = this;
    containerEl.empty();
    containerEl.createEl("h2", { text: "TV-Vault Settings" });

    new Setting(containerEl)
      .setName("TVDB API Key")
      .setDesc("Your TVDB v4 API key (from thetvdb.com/dashboard).")
      .addText((text) =>
        text
          .setPlaceholder("Enter API key…")
          .setValue(this.plugin.settings.tvdbApiKey)
          .onChange(async (value) => {
            this.plugin.settings.tvdbApiKey = value.trim();
            this.plugin.settings.tvdbToken = "";
            this.plugin.settings.tvdbTokenExpiry = 0;
            await this.plugin.saveData(this.plugin.settings);
          })
      );

    new Setting(containerEl)
      .setName("Vault folder")
      .setDesc("Root folder for TV-Vault data (default: Trackers/TV-Vault).")
      .addText((text) =>
        text
          .setPlaceholder("Trackers/TV-Vault")
          .setValue(this.plugin.settings.vaultFolder)
          .onChange(async (value) => {
            this.plugin.settings.vaultFolder = value.trim() || "Trackers/TV-Vault";
            await this.plugin.saveData(this.plugin.settings);
          })
      );

    new Setting(containerEl)
      .setName("Generate .base file")
      .setDesc("Create or overwrite TV-Vault.base in the vault folder.")
      .addButton((btn) =>
        btn
          .setButtonText("Generate")
          .setCta()
          .onClick(async () => {
            await generateBaseFile(this.plugin);
          })
      );

    new Setting(containerEl)
      .setName("Import from Twee")
      .setDesc("Import your Twee backup JSON.")
      .addButton((btn) =>
        btn.setButtonText("Import…").onClick(() => {
          new ImportModal(this.plugin.app, this.plugin).open();
        })
      );
  }
}

// ─── Plugin ───────────────────────────────────────────────────────────────────

export default class TVVaultPlugin extends Plugin {
  settings!: TVVaultSettings;

  async onload() {
    await this.loadSettings();
    this.addSettingTab(new TVVaultSettingTab(this.app, this));
    registerTasksStatuses(this.app);

    this.addCommand({
      id: "add-show",
      name: "Add a TV show",
      callback: () => {
        if (!this.settings.tvdbApiKey) {
          new Notice("Please set your TVDB API key in TV-Vault settings.");
          return;
        }
        new SearchModal(this.app, this).open();
      },
    });

    this.addCommand({
      id: "update-all-shows",
      name: "Update all continuing shows in TV-Vault folder",
      checkCallback: (checking: boolean) => {
        if (checking) return true;
        updateAllShows(this).catch((err: unknown) => {
          new Notice(`❌ ${err instanceof Error ? err.message : String(err)}`);
        });
      },
    });

    this.addCommand({
      id: "update-current-show",
      name: "Update current show note",
      checkCallback: (checking: boolean) => {
        const file = this.app.workspace.getActiveFile();
        const showsFolder = normalizePath(`${this.settings.vaultFolder}/Shows`);
        const valid = !!file && file.path.startsWith(showsFolder);
        if (checking) return valid;
        if (valid) {
          updateCurrentNote(this).catch((err: unknown) => {
            new Notice(`❌ ${err instanceof Error ? err.message : String(err)}`);
          });
        }
      },
    });

    this.addCommand({
      id: "import-twee",
      name: "Import from Twee",
      callback: () => {
        new ImportModal(this.app, this).open();
      },
    });

    this.addCommand({
      id: "generate-base",
      name: "Generate .base file",
      checkCallback: (checking: boolean) => {
        const file = this.app.vault.getAbstractFileByPath(`${this.settings.vaultFolder}/TV-Vault.base`);
        const valid = !(file instanceof TFile);
        if (checking) return valid;
        if (valid) {
          generateBaseFile(this);
        }
      },
    });
  }

  async loadSettings() {
    this.settings = Object.assign({}, DEFAULT_SETTINGS, await this.loadData());
  }
}
