# Installation Guide

## Option A: Community Plugin Directory (recommended once published)

1. Open Obsidian → **Settings → Community Plugins**
2. Click **Browse**, search for **HTML Live Editor**
3. Click **Install**, then **Enable**

## Option B: Manual install from a Release

1. Download the latest `main.js`, `manifest.json`, and `styles.css` from
   [GitHub Releases](https://github.com/elijah/html-live-editor/releases)
2. In your vault, create the folder:
   ```
   <your-vault>/.obsidian/plugins/html-live-editor/
   ```
3. Copy the three files into that folder
4. Restart Obsidian
5. **Settings → Community Plugins** → enable **HTML Live Editor**

## Option C: Build from source

```bash
git clone https://github.com/elijah/html-live-editor.git
cd html-live-editor
npm install
npm run build
```

The build produces `main.js` in the repo root. Copy `main.js`, `manifest.json`,
and `styles.css` into `<your-vault>/.obsidian/plugins/html-live-editor/`, then
enable the plugin as above.

## Updating

1. Close Obsidian
2. Replace the three files in `.obsidian/plugins/html-live-editor/`
3. Restart Obsidian

## Uninstalling

1. Disable the plugin in **Settings → Community Plugins**
2. Delete the `html-live-editor` folder from `.obsidian/plugins/`

---

For issues or questions, please open an [Issue](https://github.com/elijah/html-live-editor/issues).
