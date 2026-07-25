# Project Structure

## Source

### `src/main.ts`
插件入口、HTML 块检测、DOM ↔ 源码映射、原生 popover 与 widget 两条编辑路径、`onunload` 清理。

### `styles.css`
插件样式（wrapper、toolbar、popover、内联编辑器、暗色主题）。位于仓库根目录，Obsidian 自动加载。

## Build & metadata

### `manifest.json`
Obsidian 插件清单：`id`、`name`、`version`、`minAppVersion`、`isDesktopOnly` 等。

### `versions.json`
`minAppVersion` 历史，供 Obsidian 插件目录校验。

### `package.json` / `package-lock.json`
依赖与构建脚本。锁文件需提交，CI 用 `npm ci`。

### `tsconfig.json`
TypeScript 配置。

### `esbuild.config.mjs`
打包配置，产物为根目录 `main.js`（被 `.gitignore` 忽略，由 release 上传）。

## Docs

### `README.md` / `CHANGELOG.md` / `LICENSE`
面向用户与审核的说明文件。

### `docs/`
开发与安装文档。

### `demo/`
演示用 Markdown 文档（含可直接被插件渲染的裸 HTML 块）。
