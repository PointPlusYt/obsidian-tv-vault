# TV-Vault

An Obsidian plugin for tracking your TV shows, powered with [TVDB](https://thetvdb.com/).


## Features

| Feature | Description |
|---|---|
| 🔄 **Update note** | Refresh metadata + episode list while preserving your watched/unwatched state |
| 🔍 **Search & add** | Search any series on TVDB and create a structured note in one click |
| 🗂 **Bases file** | Generate a `.base` file for the Obsidian Bases plugin with one click |
| ✅ **Tasks integration** | Automatically registers SEEN / UNSEEN statuses in the Tasks plugin |
| 📥 **Twee import** | Import your full watch history from a [Twee](https://apptopia.com/google-play/app/se.ja1984.twee/about) JSON backup |

---

## Installation (manual)

1. Clone or download this repository.
2. Install dependencies and build:
   ```bash
   npm install
   npm run build
   ```
3. Copy `main.js`, `manifest.json` and `styles.css` into:
   ```
   <your-vault>/.obsidian/plugins/tv-vault/
   ```
4. In Obsidian → **Settings → Community plugins**, enable **TV-Vault**.
5. Open **TV-Vault Settings** and enter your TVDB v4 API key.

> **Get a TVDB API key:** Create an account at <https://thetvdb.com/> then visit  
> <https://thetvdb.com/dashboard> → **API Keys** → **Generate Key**.

---

## Folder structure

After adding your first show the vault will look like this:

```
Trackers/
└── TV-Vault/
    ├── TV-Vault.base          ← generated Bases view
    └── Shows/
        └── Breaking Bad/
            └── Breaking Bad.md
```

The root folder (`Trackers/TV-Vault` by default) is configurable in settings.

---

## Note format

Each show note contains a **frontmatter** block followed by an episode list:

```markdown
---
name: "Breaking Bad"
status: "Ended"
network: "AMC"
country: "us"
runtime: 47
rating: "TV-MA"
first_aired: "2008-01-20"
imdb_id: "tt0903747"
series_id: "81189"
thumbnail: "https://artworks.thetvdb.com/banners/…"
starred: false
liked: false
genres: ["Crime", "Drama", "Thriller"]
actors: ["Bryan Cranston", "Aaron Paul"]
summary: |
  A high school chemistry teacher…
---

# Breaking Bad

## Episodes

### Season 1

- [■] S01E01 - Pilot
- [■] S01E02 - Cat's in the Bag
- [□] S01E03 - …and the Bag's in the River
```

### Episode symbols

| Symbol | Meaning | CSS icon |
|--------|---------|----------|
| `■` | **Seen** | 👁 |
| `□` | **Unseen** | ○ |

---

## Commands

Open the Command Palette (`Ctrl/Cmd + P`) and search for:

| Command | Description |
|---|---|
| **TV-Vault: Add a TV show** | Search TVDB and create a new note |
| **TV-Vault: Update current show note** | Refresh the open show note |
| **TV-Vault: Import from Twee** | Bulk-import from a Twee JSON backup |
| **TV-Vault: Generate .base file** | Create/overwrite the Bases view file |

---

## Twee import

1. In the Twee mobile app, go to **Settings → Export data** and save the JSON file.
2. In Obsidian, run **TV-Vault: Import from Twee**.
3. Paste the JSON or pick the file with the file picker.
4. The plugin creates one note per show and marks episodes as seen/unseen based on your Twee history.

Already-existing notes are **skipped** (not overwritten).

---

## Tasks plugin integration

On activation, TV-Vault registers two custom statuses in the Tasks plugin:

| Symbol | Name | Type | Next |
|--------|------|------|------|
| `□` | UNSEEN | NON_TASK | `■` |
| `■` | SEEN | NON_TASK | `□` |

---

## Settings

| Setting | Default | Description |
|---|---|---|
| TVDB API Key | *(empty)* | Your personal TVDB v4 key |
| Vault folder | `Trackers/TV-Vault` | Root folder for all TV-Vault files |

---

## Development

```bash
npm install       # install dependencies
npm run dev       # watch mode (no minification)
npm run build     # production build
```

---

## License

MIT
