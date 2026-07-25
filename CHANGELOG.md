# Changelog

All notable changes to HTML Live Editor will be documented in this file.

The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.0.0/),
and this project adheres to [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

## [1.2.2] - 2026-07-25

### Fixed
- **Unload callback accumulation**: `revealBlock` previously appended a new
  cleanup callback to Obsidian's register list on every call, leaking memory
  across long sessions. Now tracked in a single instance field and cancelled
  properly on unload.
- **Text-node offset collision**: when an HTML block contained named entities
  that `escapeHtmlText` can't reverse (e.g. `&copy;`, `&mdash;`), repeated
  segments could collapse onto the same source offset, making one of them
  uneditable. Offsets are now deduplicated via a used-offset set.

## [1.2.1] - 2026-07-25

### Fixed
- **Memory leak**: Popover scroll/resize listeners are now registered globally in `onload()` once, not per popover close.
- **Short single-line HTML blocks** (e.g., `<div>test</div>`) were invisible; removed over-aggressive filtering by length.
- **Timer cleanup**: Changed hacky `setTimeout` + `registerInterval` to proper `setTimeout` + `this.register(() => clearTimeout(timer))`.
- **Fallback matching**: When DOM text node index doesn't match source nodes, add content-based fallback instead of silently failing.
- **Last-resort node mapping**: Avoid pushing duplicate/ambiguous text nodes when entity decoding fails.

## [1.2.0] - 2026-07-25

### Added
- Initial release on the Obsidian Community Plugin Directory.
- Click any text inside an HTML block in Live Preview to edit it inline.
- Native popover editor with viewport-aware positioning.
- `Enter` to save, `Esc` to cancel; click-outside / scroll / resize dismiss.
- Commands: toggle HTML render/source, reveal all HTML source.
- Dark theme support.

### Security
- HTML rendering now goes through Obsidian's built-in `sanitizeHTMLToDom`
  (DOMPurify-backed) instead of a regex-based filter. Closes gaps that
  previously let `javascript:` URLs, `<iframe>`, `<embed>` and similar
  payloads through.

### Changed
- Desktop-only (`isDesktopOnly: true`): the click-to-edit path relies on
  `caretRangeFromPoint`, which is unreliable on mobile WebViews.
- Reported version in `data-hle-version` and startup log now tracks
  `manifest.json` instead of a hardcoded string.
