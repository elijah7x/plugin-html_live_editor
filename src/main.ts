import { Plugin, MarkdownView, sanitizeHTMLToDom } from "obsidian";
import { Decoration, DecorationSet, EditorView, ViewPlugin, WidgetType, ViewUpdate } from "@codemirror/view";
import { Prec, RangeSetBuilder, StateEffect, StateField } from "@codemirror/state";

// Set at onload() from this.manifest.version so the version reported in
// data-hle-version attributes and the startup log always tracks manifest.json.
let RUNTIME_VERSION = "0.0.0";

// ─── Types ───────────────────────────────────────────────────────────────────

interface HtmlBlock {
	from: number;
	to: number;
	html: string;
}

interface TextNodeInfo {
	text: string;
	offsetInHtml: number;
	length: number;
}

interface HtmlBlockRange {
	from: number;
	to: number;
}

interface InlineEditTarget extends HtmlBlockRange {
	nodeIndex: number;
}

interface HtmlEditorFieldState {
	decorations: DecorationSet;
	revealed: HtmlBlockRange[];
	inlineEdit: InlineEditTarget | null;
}

// ─── State Effects for revealing blocks ─────────────────────────────────────

const revealBlockEffect = StateEffect.define<{ from: number; to: number }>();
const hideBlockEffect = StateEffect.define<{ from: number; to: number }>();
const clearRevealedEffect = StateEffect.define<null>();
const revealAllEffect = StateEffect.define<null>();
const beginInlineEditEffect = StateEffect.define<InlineEditTarget>();
const endInlineEditEffect = StateEffect.define<null>();

// ─── HTML Block Detector ─────────────────────────────────────────────────────

const VOID_TAGS = new Set([
	"br", "hr", "img", "input", "meta", "link", "area", "base",
	"col", "embed", "source", "track", "wbr",
]);

const LINE_STARTS_HTML = /^<[a-zA-Z]/;

function countDepthDelta(lineText: string, inOpenTag: boolean): { delta: number; stillInOpenTag: boolean } {
	let delta = 0;
	let stillInOpenTag = inOpenTag;

	// If we're continuing from a previous line inside an open tag,
	// look for the closing '>' first.
	let text = lineText;
	if (stillInOpenTag) {
		const closeIdx = lineText.indexOf('>');
		if (closeIdx === -1) {
			// Still inside the tag, no depth change
			return { delta: 0, stillInOpenTag: true };
		}
		// Check if it's self-closing
		const tagContent = lineText.slice(0, closeIdx);
		if (tagContent.endsWith('/')) {
			// self-closing, no depth change
		} else {
			delta++; // opening tag completed
		}
		text = lineText.slice(closeIdx + 1);
		stillInOpenTag = false;
	}

	// Process remaining text for complete tags
	const tagRe = /<\/?([a-zA-Z][a-zA-Z0-9]*)((?:"[^"]*"|'[^']*'|[^"'>])*)\/?>/g;
	let m: RegExpExecArray | null;
	let lastMatchEnd = 0;
	while ((m = tagRe.exec(text)) !== null) {
		const full = m[0];
		const tagName = m[1].toLowerCase();
		lastMatchEnd = tagRe.lastIndex;
		if (VOID_TAGS.has(tagName)) continue;
		if (full.endsWith("/>")) continue;
		if (full.startsWith("</")) {
			delta--;
		} else {
			delta++;
		}
	}

	// Check if there's an unclosed '<' at the end (tag continues on next line)
	const remaining = text.slice(lastMatchEnd);
	const openBracket = remaining.lastIndexOf('<');
	if (openBracket >= 0 && remaining.indexOf('>', openBracket) === -1) {
		// There's a '<' without matching '>' — tag continues next line
		stillInOpenTag = true;
		// Don't count this incomplete tag yet
	}

	return { delta, stillInOpenTag };
}

function detectHtmlBlocks(state: any): HtmlBlock[] {
	const doc = state.doc;
	const totalLines = doc.lines;
	const blocks: HtmlBlock[] = [];
	let i = 1;

	while (i <= totalLines) {
		const line = doc.line(i);
		const trimmed = line.text.trimStart();

		if (!LINE_STARTS_HTML.test(trimmed)) {
			i++;
			continue;
		}

		let depth = 0;
		let endLineNum = i;
		let balanced = false;
		let inOpenTag = false;

		for (let j = i; j <= totalLines; j++) {
			const l = doc.line(j);
			const result = countDepthDelta(l.text, inOpenTag);
			depth += result.delta;
			inOpenTag = result.stillInOpenTag;
			endLineNum = j;
			if (depth <= 0 && !inOpenTag) {
				balanced = true;
				break;
			}
		}

		// Boundary check - if not balanced, treat as single line
		if (balanced && endLineNum <= totalLines) {
			try {
				const endLine = doc.line(endLineNum);
				const html = doc.sliceString(line.from, endLine.to);
				if (html && typeof html === 'string') {
					blocks.push({ from: line.from, to: endLine.to, html });
				}
			} catch (e) {
				console.warn("HTML Live Editor: block detection error at line", i, e);
				blocks.push({ from: line.from, to: line.to, html: line.text });
			}
			i = endLineNum + 1;
		} else {
			// Unbalanced or out of bounds — single line
			blocks.push({ from: line.from, to: line.to, html: line.text });
			i++;
		}
	}

	return blocks;
}

// ─── Text Node Extractor ─────────────────────────────────────────────────────

// Use DOM parsing instead of regex to extract text nodes. This guarantees the
// same node order and content as TreeWalker(SHOW_TEXT) used in tagTextNodes,
// avoiding index misalignment caused by HTML entities, comments, or <style>.
function extractTextNodes(html: string): TextNodeInfo[] {
	const nodes: TextNodeInfo[] = [];
	// Track offsets already assigned to prevent two DOM text nodes from
	// collapsing onto the same source position (which would make one of them
	// uneditable). This matters for repeated segments containing entities
	// (e.g. two `<p>a&copy;b</p>` blocks) where neither exact nor encoded
	// search can disambiguate.
	const usedOffsets = new Set<number>();
	const fragment = sanitizeHTMLToDom(html);
	const walker = document.createTreeWalker(fragment, NodeFilter.SHOW_TEXT);
	let node: Node | null;
	while ((node = walker.nextNode())) {
		const text = node.textContent || "";
		if (text.trim().length > 0) {
			// Search progressively from the end of the last match so that
			// duplicate segments pick the next occurrence each time.
			const searchFrom = nodes.length > 0
				? nodes[nodes.length - 1].offsetInHtml + nodes[nodes.length - 1].length
				: 0;
			const offsetInHtml = html.indexOf(text, searchFrom);
			if (offsetInHtml >= 0) {
				nodes.push({ text, offsetInHtml, length: text.length });
				usedOffsets.add(offsetInHtml);
				continue;
			}
			// Fallback 1: the DOM decoded entities (e.g. &gt; → >), so the exact
			// string isn't in the source. Try the encoded form.
			const encoded = escapeHtmlText(text);
			const encodedOffset = html.indexOf(encoded, searchFrom);
			if (encodedOffset >= 0) {
				nodes.push({ text: encoded, offsetInHtml: encodedOffset, length: encoded.length });
				usedOffsets.add(encodedOffset);
				continue;
			}
			// Fallback 2 (rare, e.g. &copy;/&mdash;/&nbsp; that escapeHtmlText
			// doesn't reverse): best-effort offset. NOTE — editing such nodes
			// may write to a slightly wrong position; see README "known limits".
			// Use searchFrom unless it's already taken, in which case advance
			// to the next free offset to avoid two nodes sharing a position.
			let bestEffort = searchFrom;
			while (bestEffort < html.length && usedOffsets.has(bestEffort)) {
				bestEffort++;
			}
			if (!usedOffsets.has(bestEffort)) {
				nodes.push({ text, offsetInHtml: bestEffort, length: text.length });
				usedOffsets.add(bestEffort);
			}
			// else: genuinely cannot place this node — skip it.
		}
	}
	return nodes;
}

// ─── Sanitizer ───────────────────────────────────────────────────────────────

// Use Obsidian's built-in sanitizer (DOMPurify-backed) instead of regex-based
// filtering. The previous regex approach missed javascript: URLs, <iframe>,
// <embed>, <object>, and malformed tag bypasses. sanitizeHTMLToDom returns a
// sanitized DocumentFragment we can append directly.
function renderSanitizedHtml(html: string): DocumentFragment {
	return sanitizeHTMLToDom(html);
}

function escapeHtmlText(text: string): string {
	return text
		.replace(/&/g, "&amp;")
		.replace(/</g, "&lt;")
		.replace(/>/g, "&gt;");
}

// ─── Render Widget ───────────────────────────────────────────────────────────

class HtmlRenderWidget extends WidgetType {
	constructor(
		private html: string,
		private blockFrom: number,
		private blockTo: number,
		private editingNodeIndex: number | null,
		private dispatchReveal: (view: EditorView, from: number, to: number) => void,
		private dispatchInlineEdit: (view: EditorView, target: InlineEditTarget) => void
	) {
		super();
	}

	eq(other: HtmlRenderWidget): boolean {
		return (
			other instanceof HtmlRenderWidget &&
			this.html === other.html &&
			this.blockFrom === other.blockFrom &&
			this.blockTo === other.blockTo &&
			this.editingNodeIndex === other.editingNodeIndex
		);
	}

	toDOM(view: EditorView): HTMLElement {
		const wrapper = document.createElement("div");
		wrapper.addClass("hle-wrapper");
		wrapper.dataset.hleVersion = RUNTIME_VERSION;

		// Toolbar
		const toolbar = document.createElement("div");
		toolbar.addClass("hle-toolbar");
		const editBtn = document.createElement("button");
		editBtn.addClass("hle-btn");
		editBtn.setAttribute("aria-label", "编辑源码");
		editBtn.innerHTML = `<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><polyline points="16 18 22 12 16 6"/><polyline points="8 6 2 12 8 18"/></svg>`;
		editBtn.addEventListener("click", (e) => {
			e.preventDefault();
			e.stopPropagation();
			this.dispatchReveal(view, this.blockFrom, this.blockTo);
		});
		toolbar.appendChild(editBtn);
		wrapper.appendChild(toolbar);

		// Rendered content
		const container = document.createElement("div");
		container.addClass("hle-render");
		container.appendChild(renderSanitizedHtml(this.html));
		this.tagTextNodes(container);

		if (this.editingNodeIndex !== null) {
			const editable = container.querySelector(
				`[data-hle-idx="${this.editingNodeIndex}"]`
			) as HTMLElement | null;
			if (editable) this.renderInlineEditor(view, editable);
		}

		container.addEventListener("click", (e) => {
			const target = e.target;
			if (!(target instanceof Element) || target.closest(".hle-inline-editor")) return;

			const editable = target.closest("[data-hle-idx]") as HTMLElement | null;
			if (editable) {
				e.preventDefault();
				e.stopPropagation();
				const nodeIndex = Number(editable.getAttribute("data-hle-idx"));
				if (!Number.isInteger(nodeIndex)) return;
				this.dispatchInlineEdit(view, {
					from: this.blockFrom,
					to: this.blockTo,
					nodeIndex,
				});
			}
		});

		wrapper.appendChild(container);
		return wrapper;
	}

	private tagTextNodes(container: HTMLElement) {
		const walker = document.createTreeWalker(container, NodeFilter.SHOW_TEXT);
		const textNodes: Text[] = [];
		let node: Node | null;
		while ((node = walker.nextNode())) {
			if (node.textContent && node.textContent.trim().length > 0) {
				const parent = node.parentElement;
				if (parent && !parent.closest(".hle-toolbar")) {
					textNodes.push(node as Text);
				}
			}
		}

		textNodes.forEach((textNode, idx) => {
			const editable = document.createElement("span");
			editable.setAttribute("data-hle-idx", String(idx));
			editable.addClass("hle-editable");
			textNode.replaceWith(editable);
			editable.appendChild(textNode);
		});
	}

	private renderInlineEditor(view: EditorView, el: HTMLElement) {
		const idx = this.editingNodeIndex;
		if (idx === null) return;
		const sourceNodes = extractTextNodes(this.html);
		const source = sourceNodes[idx];
		if (!source) return;
		const currentText = el.textContent || "";
		el.addClass("hle-editing");

		const box = document.createElement("div");
		box.addClass("hle-inline-editor");

		const textarea = document.createElement("textarea");
		textarea.addClass("hle-inline-input");
		textarea.value = currentText.trim();
		textarea.rows = Math.max(1, Math.min(6, Math.ceil(currentText.trim().length / 50)));

		const btns = document.createElement("div");
		btns.addClass("hle-inline-btns");
		const saveBtn = document.createElement("button");
		saveBtn.addClass("hle-btn", "hle-btn-save");
		saveBtn.textContent = "✓";
		const cancelBtn = document.createElement("button");
		cancelBtn.addClass("hle-btn", "hle-btn-cancel");
		cancelBtn.textContent = "✕";
		btns.appendChild(saveBtn);
		btns.appendChild(cancelBtn);
		box.appendChild(textarea);
		box.appendChild(btns);

		el.innerHTML = "";
		el.appendChild(box);
		requestAnimationFrame(() => {
			if (!textarea.isConnected) return;
			textarea.focus();
			textarea.select();
		});

		const commit = () => {
			const newText = textarea.value;
			if (newText !== currentText.trim()) {
				const absFrom = this.blockFrom + source.offsetInHtml;
				const absTo = absFrom + source.length;
				const lead = source.text.match(/^\s*/)?.[0] || "";
				const trail = source.text.match(/\s*$/)?.[0] || "";
				view.dispatch({
					changes: { from: absFrom, to: absTo, insert: lead + escapeHtmlText(newText) + trail },
					effects: [endInlineEditEffect.of(null)],
				});
			} else {
				view.dispatch({ effects: [endInlineEditEffect.of(null)] });
			}
		};
		const cancel = () => {
			view.dispatch({ effects: [endInlineEditEffect.of(null)] });
		};

		textarea.addEventListener("keydown", (e) => {
			e.stopPropagation();
			if (e.key === "Enter" && !e.shiftKey) { e.preventDefault(); commit(); }
			else if (e.key === "Escape") { e.preventDefault(); cancel(); }
		});
		saveBtn.addEventListener("click", (e) => { e.stopPropagation(); commit(); });
		cancelBtn.addEventListener("click", (e) => { e.stopPropagation(); cancel(); });
	}

	ignoreEvent(): boolean {
		return true;
	}
}

// ─── Main Plugin ─────────────────────────────────────────────────────────────

export default class HtmlLiveEditorPlugin extends Plugin {
	private activePopover: HTMLElement | null = null;
	// Track the pending reveal-focus timer so we can cancel the previous one
	// when a new reveal is requested, and clear it on unload. Avoids the leak
	// of appending a new cleanup callback to the register list on every reveal.
	private revealTimer: number | null = null;

	async onload() {
		RUNTIME_VERSION = this.manifest.version;
		console.info(`[HTML Live Editor] loaded ${RUNTIME_VERSION}`);

		const plugin = this;

		const htmlDecorField = StateField.define<HtmlEditorFieldState>({
			create(state): HtmlEditorFieldState {
				const revealed: HtmlBlockRange[] = [];
				const inlineEdit = null;
				return {
					decorations: plugin.buildDecorations(state, revealed, inlineEdit),
					revealed,
					inlineEdit,
				};
			},
			update(value, tr): HtmlEditorFieldState {
				let revealed = tr.docChanged
					? value.revealed
						.map(({ from, to }) => ({
							from: tr.changes.mapPos(from, -1),
							to: tr.changes.mapPos(to, 1),
						}))
						.filter(({ from, to }) => from < to)
					: [...value.revealed];
				let inlineEdit = value.inlineEdit && tr.docChanged
					? {
						...value.inlineEdit,
						from: tr.changes.mapPos(value.inlineEdit.from, -1),
						to: tr.changes.mapPos(value.inlineEdit.to, 1),
					}
					: value.inlineEdit;

				for (const effect of tr.effects) {
					if (effect.is(revealBlockEffect)) {
						if (!revealed.some(({ from, to }) => from === effect.value.from && to === effect.value.to)) {
							revealed.push(effect.value);
						}
						inlineEdit = null;
					} else if (effect.is(hideBlockEffect)) {
						revealed = revealed.filter(
							({ from, to }) => from !== effect.value.from || to !== effect.value.to
						);
					} else if (effect.is(clearRevealedEffect)) {
						revealed = [];
					} else if (effect.is(revealAllEffect)) {
						revealed = detectHtmlBlocks(tr.state).map(({ from, to }) => ({ from, to }));
						inlineEdit = null;
					} else if (effect.is(beginInlineEditEffect)) {
						inlineEdit = effect.value;
					} else if (effect.is(endInlineEditEffect)) {
						inlineEdit = null;
					}
				}

				if (tr.docChanged || tr.effects.length > 0) {
					return {
						decorations: plugin.buildDecorations(tr.state, revealed, inlineEdit),
						revealed,
						inlineEdit,
					};
				}
				return value;
			},
			provide: (field) => EditorView.decorations.from(field, (value) => value.decorations),
		});

		const nativeHtmlClickBridge = ViewPlugin.fromClass(class {
			private readonly onClick = (event: MouseEvent) => {
				plugin.handleNativeHtmlClick(this.view, event);
			};

			constructor(private readonly view: EditorView) {
				view.dom.addEventListener("click", this.onClick, true);
			}

			destroy() {
				this.view.dom.removeEventListener("click", this.onClick, true);
			}
		});
		this.registerEditorExtension(Prec.highest(nativeHtmlClickBridge));

		// Auto-hide on cursor move
		this.registerEditorExtension(
			EditorView.updateListener.of((update: ViewUpdate) => {
				if (!update.selectionSet) return;
				const fieldState = update.state.field(htmlDecorField, false);
				if (!fieldState || fieldState.revealed.length === 0) return;

				const cursor = update.state.selection.main.head;
				const effects = fieldState.revealed
					.filter(({ from, to }) => cursor < from || cursor > to)
					.map(({ from, to }) => hideBlockEffect.of({ from, to }));
				if (effects.length > 0) {
					update.view.dispatch({ effects });
				}
			})
		);

		// Global popover cleanup on window scroll/resize.
		// Registered once in onload so unload tears all listeners down at once.
		const onWindowScroll = () => {
			if (this.activePopover) {
				this.activePopover.remove();
				this.activePopover = null;
			}
		};
		const onWindowResize = () => {
			if (this.activePopover) {
				this.activePopover.remove();
				this.activePopover = null;
			}
		};
		this.registerDomEvent(window, "scroll", onWindowScroll, { passive: true });
		this.registerDomEvent(window, "resize", onWindowResize, { passive: true });

		// Commands
		this.addCommand({
			id: "toggle-html-render",
			name: "Toggle HTML block render/source",
			editorCallback: (_editor: any, view: MarkdownView) => {
				const cm = (view as any).editor?.cm as EditorView | undefined;
				if (cm) cm.dispatch({ effects: [clearRevealedEffect.of(null)] });
			},
		});

		this.addCommand({
			id: "reveal-all-html-source",
			name: "Reveal all HTML block source",
			editorCallback: (_editor: any, view: MarkdownView) => {
				const cm = (view as any).editor?.cm as EditorView | undefined;
				if (cm) cm.dispatch({ effects: [revealAllEffect.of(null)] });
			},
		});
	}

	onunload() {
		// Remove any popover still attached to the DOM (created via
		// document.body.appendChild in openNativePopover).
		this.activePopover?.remove();
		this.activePopover = null;
		// Cancel any pending reveal-focus timer.
		if (this.revealTimer !== null) {
			window.clearTimeout(this.revealTimer);
			this.revealTimer = null;
		}
	}

	// This is the key fix: use 'inline' decorations instead of 'block'
	buildDecorations(
		state: any,
		revealed: readonly HtmlBlockRange[],
		inlineEdit: InlineEditTarget | null
	): DecorationSet {
		try {
			const builder = new RangeSetBuilder<Decoration>();
			const blocks = detectHtmlBlocks(state);
			const docLen = state.doc.length;

			// Sort by `from` and filter overlapping blocks to guarantee
			// strictly increasing order required by RangeSetBuilder.
			const sorted = blocks
				.filter((b) => b && b.html && typeof b.html === 'string')
				.filter((b) => b.from >= 0 && b.to <= docLen && b.from < b.to)
				.filter((b) => !revealed.some(({ from, to }) => from === b.from && to === b.to))
				.sort((a, b) => a.from - b.from);

			let lastTo = -1;
			for (const block of sorted) {
				// Skip overlapping blocks (can happen with malformed HTML)
				if (block.from < lastTo) continue;
				lastTo = block.to;

				const editingNodeIndex = inlineEdit &&
					inlineEdit.from === block.from &&
					inlineEdit.to === block.to
					? inlineEdit.nodeIndex
					: null;

				builder.add(
					block.from,
					block.to,
					Decoration.replace({
						widget: new HtmlRenderWidget(
							block.html || "",
							block.from,
							block.to,
							editingNodeIndex,
							(view, from, to) => this.revealBlock(view, from, to),
							(view, target) => this.beginInlineEdit(view, target)
						),
					})
				);
			}
			return builder.finish();
		} catch (e) {
			console.error("[HTML Live Editor] build failed:", e);
			return Decoration.none;
		}
	}

	revealBlock(view: EditorView, from: number, to: number) {
		view.dispatch({ effects: [revealBlockEffect.of({ from, to })] });
		// Cancel any previous pending reveal timer before scheduling a new one,
		// so rapid repeated reveals don't queue up multiple deferred dispatches.
		if (this.revealTimer !== null) {
			window.clearTimeout(this.revealTimer);
		}
		// Defer focus/scroll so the revealed source is rendered first.
		this.revealTimer = window.setTimeout(() => {
			this.revealTimer = null;
			if (!view.dom.isConnected) return;
			view.dispatch({ selection: { anchor: from }, scrollIntoView: true });
			view.focus();
		}, 50);
	}

	beginInlineEdit(view: EditorView, target: InlineEditTarget) {
		view.dispatch({ effects: [beginInlineEditEffect.of(target)] });
	}

	private handleNativeHtmlClick(view: EditorView, event: MouseEvent) {
		const target = event.target;
		if (!(target instanceof Element)) return;
		const embed = target.closest(".cm-html-embed.cm-embed-block");
		if (!(embed instanceof HTMLElement)) return;

		const caret = document.caretRangeFromPoint(event.clientX, event.clientY);
		let posAtCoords: number | null = null;
		try {
			posAtCoords = view.posAtCoords({ x: event.clientX, y: event.clientY });
		} catch {
			// Diagnostic only.
		}

		if (!caret || caret.startContainer.nodeType !== Node.TEXT_NODE || posAtCoords === null) return;
		const clickedTextNode = caret.startContainer as Text;
		if (!clickedTextNode.textContent?.trim()) return;

		const blocks = detectHtmlBlocks(view.state);
		const block = blocks.find(({ from, to }) => posAtCoords >= from - 2 && posAtCoords <= to + 2);
		if (!block) return;

		const domWalker = document.createTreeWalker(embed, NodeFilter.SHOW_TEXT);
		const domTextNodes: Text[] = [];
		let domNode: Node | null;
		while ((domNode = domWalker.nextNode())) {
			if (domNode.textContent?.trim()) domTextNodes.push(domNode as Text);
		}

		const domIndex = domTextNodes.indexOf(clickedTextNode);
		const sourceNodes = extractTextNodes(block.html);

		// Priority 1: Direct index match (most stable)
		let source = domIndex >= 0 ? sourceNodes[domIndex] : undefined;

		// Priority 2: Content-based fallback for non-deterministic DOM traversal
		if (!source) {
			for (const sn of sourceNodes) {
				if (sn.text.trim() === clickedTextNode.textContent?.trim()) {
					source = sn;
					break;
				}
			}
			if (!source) return; // Still no match — nothing to do
		}

		event.preventDefault();
		event.stopPropagation();
		event.stopImmediatePropagation();
		this.openNativePopover(view, clickedTextNode, block, source);
	}

	private setupPopoverInteractions(popover: HTMLElement) {
		const close = () => {
			if (this.activePopover === popover) this.activePopover = null;
			popover.remove();
		};

		// Click-outside auto-clears itself ({ once: true }), so it doesn't leak
		// across popovers.
		document.addEventListener("click", (event) => {
			if (popover.contains(event.target as Node)) return;
			close();
		}, { once: true });

		return close;
	}

	private openNativePopover(
		view: EditorView,
		textNode: Text,
		block: HtmlBlock,
		source: TextNodeInfo
	) {
		this.activePopover?.remove();

		const range = document.createRange();
		range.selectNodeContents(textNode);
		const rect = range.getBoundingClientRect();
		const popover = document.createElement("div");
		popover.addClass("hle-native-popover");
		popover.setAttribute("data-hle-version", RUNTIME_VERSION);

		const textarea = document.createElement("textarea");
		textarea.addClass("hle-inline-input");
		textarea.setAttribute("aria-label", "编辑 HTML 文本");
		textarea.value = textNode.textContent?.trim() ?? "";
		textarea.rows = Math.max(2, Math.min(8, Math.ceil(textarea.value.length / 42)));

		const buttons = document.createElement("div");
		buttons.addClass("hle-inline-btns");
		const saveButton = document.createElement("button");
		saveButton.addClass("hle-btn", "hle-btn-save");
		saveButton.textContent = "保存";
		const cancelButton = document.createElement("button");
		cancelButton.addClass("hle-btn", "hle-btn-cancel");
		cancelButton.textContent = "取消";
		buttons.append(saveButton, cancelButton);
		popover.append(textarea, buttons);
		document.body.appendChild(popover);
		this.activePopover = popover;

		const left = Math.max(12, Math.min(rect.left, window.innerWidth - popover.offsetWidth - 12));
		const below = rect.bottom + 8;
		const top = below + popover.offsetHeight <= window.innerHeight - 12
			? below
			: Math.max(12, rect.top - popover.offsetHeight - 8);
		popover.style.left = `${left}px`;
		popover.style.top = `${top}px`;

		const close = this.setupPopoverInteractions(popover);
		const commit = () => {
			const lead = source.text.match(/^\s*/)?.[0] || "";
			const trail = source.text.match(/\s*$/)?.[0] || "";
			const absFrom = block.from + source.offsetInHtml;
			const absTo = absFrom + source.length;
			const insert = lead + escapeHtmlText(textarea.value) + trail;
			view.dispatch({ changes: { from: absFrom, to: absTo, insert } });
			close();
		};

		textarea.addEventListener("keydown", (keyEvent) => {
			keyEvent.stopPropagation();
			if (keyEvent.key === "Enter" && !keyEvent.shiftKey) {
				keyEvent.preventDefault();
				commit();
			} else if (keyEvent.key === "Escape") {
				keyEvent.preventDefault();
				close();
			}
		});
		saveButton.addEventListener("click", (clickEvent) => {
			clickEvent.preventDefault();
			commit();
		});
		cancelButton.addEventListener("click", (clickEvent) => {
			clickEvent.preventDefault();
			close();
		});

		textarea.focus();
		textarea.select();
	}
}
