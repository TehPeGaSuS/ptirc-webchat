import { html, Component, createRef } from "../lib/index.js";
import Formatter, { FORMAT, FORMAT_CODES_RE } from "./formatter.js";
import { EmojiButton, EmojiPicker, hasFinePointer } from "./emoji.js";

const UPLOAD_CACHE_KEY = "ptirc_upload_cache";
import formatMessage from "../lib/format.js";
import splitMessage from "../lib/split.js";
import commands from "../commands.js";
import { t, tx } from "../lib/i18n.js";

const uploadIcon = html`
	<svg width="1em" height="1em" viewBox="0 0 24 24"
		fill="none" xmlns="http://www.w3.org/2000/svg">
		<path d="M12 5L12 19M5 12L19 12" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"/>
	</svg>
`;

const spinnerIcon = html`
	<svg class="spinner-icon" width="1em" height="1em"
		viewBox="0 0 24 24" fill="none" xmlns="http://www.w3.org/2000/svg">
		<path d="M12 6a6 6 0 0 1 0 12" stroke="currentColor" stroke-width="1.5" stroke-linecap="round"/>
	</svg>
`;

const xIcon = html`
	<svg class="x-icon" width="1em" height="1em" viewBox="0 0 24 24"
		fill="none" xmlns="http://www.w3.org/2000/svg">
		<path d="M7 7L17 17M17 7L7 17" stroke="currentColor" stroke-width="1.5"
			stroke-linecap="round" stroke-linejoin="round"/>
	</svg>
`;

function encodeContentDisposition(filename) {
	// Encode filename according to RFC 5987 if necessary. Note,
	// encodeURIComponent will percent-encode a superset of attr-char.
	let encodedFilename = encodeURIComponent(filename);
	if (encodedFilename === filename) {
		return "attachment; filename=\"" + filename + "\"";
	} else {
		return "attachment; filename*=UTF-8''" + encodedFilename;
	}
}

// Messages that would go out as more than this many IRC lines ask first.
const LONG_MESSAGE_LINES = 3;

// Upload limit announced by the host (bundled filehost: GET <url>?limits →
// {"maxSizeMB": 10}), so files are refused before uploading. Asked once;
// hosts without it just answer something else and we skip the check.
let serverLimits = new Map();
function serverMaxMB(url) {
	if (!serverLimits.has(url)) {
		let u = new URL(url, window.location.href);
		u.searchParams.set("limits", "");
		serverLimits.set(url, fetch(u).then((r) => r.ok ? r.json() : null).then((j) => {
			return j && typeof j.maxSizeMB === "number" ? j.maxSizeMB : null;
		}).catch(() => null));
	}
	return serverLimits.get(url);
}

export default class Composer extends Component {
	state = {
		text: "",
		uploading: false,
		dragging: false,
		formatterOpen: false,
		emojiOpen: false,
		// Nick suggestions: { items, index, start, end } or null.
		suggest: null,
		// Input history popup (long press on the empty input).
		historyOpen: false,
		// "Send as N messages / upload as a file?" prompt: { count } or null.
		longPrompt: null,
	};
	longPressTimer = null;
	lastTypingSent = 0;
	longPressStart = null;
	// Caret position to restore after a formatting insert re-renders.
	pendingCaret = null;
	textInput = createRef();
	fileInput = createRef();
	lastAutocomplete = null;
	uploadCount = 0;
	uploadAbortController = null;
	// Per-buffer input history, keyed by buffer ID. Kept outside of state
	// since it doesn't need to trigger re-renders on its own.
	history = new Map();
	// Per-buffer in-progress history navigation, keyed by buffer ID. Holds
	// { index, draft } while the user is cycling through history with
	// Up/Down; absent when not navigating.
	historyNav = new Map();
	maxHistoryLen = 100;

	constructor(props) {
		super(props);

		this.handleInput = this.handleInput.bind(this);
		this.handleSubmit = this.handleSubmit.bind(this);
		this.handleInputKeyDown = this.handleInputKeyDown.bind(this);
		this.handleHistoryKeyDown = this.handleHistoryKeyDown.bind(this);
		this.handleInputPaste = this.handleInputPaste.bind(this);
		this.handleDragEnter = this.handleDragEnter.bind(this);
		this.handleDragLeave = this.handleDragLeave.bind(this);
		this.handleDragOver = this.handleDragOver.bind(this);
		this.handleDrop = this.handleDrop.bind(this);
		this.handleWindowKeyDown = this.handleWindowKeyDown.bind(this);
		this.handleWindowPaste = this.handleWindowPaste.bind(this);
		this.handleUploadClick = this.handleUploadClick.bind(this);
		this.handleCancelClick = this.handleCancelClick.bind(this);
		this.handleFileInputChange = this.handleFileInputChange.bind(this);
	}

	handleInput(event) {
		this.setState({ [event.target.name]: event.target.value });
		if (event.target.name === "text") {
			this.reportTyping(event.target.value);
			this.updateSuggestions(event.target);
			if (this.state.longPrompt) {
				this.setState({ longPrompt: null });
			}
		}

		if (event.target.name === "text" && this.props.buffer) {
			// The user is editing directly rather than cycling through
			// history: drop any in-progress navigation for this buffer, so
			// the next Up press starts fresh from the current text.
			this.historyNav.delete(this.props.buffer.id);
		}

		if (this.props.readOnly && event.target.name === "text" && !event.target.value) {
			event.target.blur();
		}
	}

	pushHistory(id, text) {
		let history = this.history.get(id);
		if (!history) {
			history = [];
			this.history.set(id, history);
		}
		if (history[history.length - 1] !== text) {
			history.push(text);
		}
		if (history.length > this.maxHistoryLen) {
			history.splice(0, history.length - this.maxHistoryLen);
		}
		this.historyNav.delete(id);
	}

	handleSubmit(event) {
		event.preventDefault();
		let text = this.state.text;

		// Long text (a paste, several lines): ask before flooding the
		// channel with many lines, IRCCloud style.
		if (this.props.confirmLongMessages && !text.startsWith("/") && this.props.maxLen) {
			let count = splitMessage(text, this.props.maxLen).length;
			if (count > LONG_MESSAGE_LINES) {
				this.setState({ longPrompt: { count }, formatterOpen: false, suggest: null });
				return;
			}
		}

		this.sendText(text);
	}

	sendText(text) {
		// Sending a message implies "done" typing.
		this.lastTypingSent = 0;
		this.props.onSubmit(text);
		if (this.props.buffer && text.trim()) {
			this.pushHistory(this.props.buffer.id, text);
		}
		this.setState({ text: "", formatterOpen: false, suggest: null, historyOpen: false, longPrompt: null });
	}

	// Uploads the text as a .txt file to the bouncer and sends the link.
	async uploadTextAndSend() {
		let text = this.state.text;
		this.setState({ longPrompt: null, uploading: true });
		let file = new File([text], "message.txt", { type: "text/plain;charset=utf-8" });
		let url;
		try {
			url = await this.uploadFile(file, new AbortController().signal);
		} catch (err) {
			this.props.onError(new Error(t("Failed to upload the message"), { cause: err }));
			return;
		} finally {
			this.setState({ uploading: false });
		}
		if (this.props.buffer) {
			this.pushHistory(this.props.buffer.id, text);
		}
		this.props.onSubmit(url.toString());
		this.setState({ text: "" });
	}

	// Cycle through this buffer's input history on Up/Down. While
	// navigating, the text the user had typed before pressing Up is stashed
	// so that pressing Down back past the most recent history entry
	// restores it.
	handleHistoryKeyDown(event) {
		let buffer = this.props.buffer;
		if (!buffer) {
			return;
		}

		let input = event.target;
		if (input.selectionStart !== input.selectionEnd) {
			return;
		}

		let history = this.history.get(buffer.id) || [];
		if (history.length === 0) {
			return;
		}

		let nav = this.historyNav.get(buffer.id);
		if (event.key === "ArrowUp") {
			if (nav === undefined) {
				nav = { index: history.length, draft: this.state.text };
			}
			if (nav.index <= 0) {
				return;
			}
			nav.index--;
		} else { // ArrowDown
			if (nav === undefined || nav.index >= history.length) {
				return;
			}
			nav.index++;
		}

		event.preventDefault();

		let text;
		if (nav.index >= history.length) {
			text = nav.draft;
			this.historyNav.delete(buffer.id);
		} else {
			text = history[nav.index];
			this.historyNav.set(buffer.id, nav);
		}

		this.setState({ text }, () => {
			input.selectionStart = input.selectionEnd = input.value.length;
		});
	}

	// Tells the app to send +typing: "active" at most every 3 s while
	// writing a message, "done" when the input is cleared.
	reportTyping(text) {
		if (!this.props.onTyping) {
			return;
		}
		let typing = text.length > 0 && !text.startsWith("/");
		let now = Date.now();
		if (typing && now - this.lastTypingSent > 3000) {
			this.lastTypingSent = now;
			this.props.onTyping("active");
		} else if (!typing && this.lastTypingSent) {
			this.lastTypingSent = 0;
			this.props.onTyping("done");
		}
	}

	// Nick suggestions (IRCCloud "as you type", TheLounge "@nick"). Looks at
	// the word ending at the caret and offers matching channel members.
	updateSuggestions(input) {
		let text = input.value;
		let caret = input.selectionStart;
		if (input.selectionEnd === caret && text.startsWith("/") && !text.startsWith("//")) {
			this.updateCommandSuggestions(text, caret);
			return;
		}
		if (input.selectionEnd !== caret || text.startsWith("/") || !this.props.matchNicks) {
			this.setState({ suggest: null });
			return;
		}
		let start = caret;
		while (start > 0 && !/\s/.test(text[start - 1])) {
			start--;
		}
		let word = text.slice(start, caret);
		let query = null;
		// "@" + a nick character; a lone "@" or an email never triggers.
		if (this.props.suggestAt && /^@[A-Za-z[\]\\`_^{|}]/.test(word)) {
			query = word.slice(1);
		} else if (this.props.suggestAsYouType && word.length >= 2 && /^[A-Za-z[\]\\`_^{|}]/.test(word)) {
			query = word;
		}
		let items = query === null ? [] : this.props.matchNicks(query).slice(0, 8);
		// Nothing to suggest if the word already is the only match.
		if (items.length === 1 && items[0].toLowerCase() === word.toLowerCase()) {
			items = [];
		}
		this.setState({ suggest: items.length > 0 ? { items, index: 0, start, end: caret } : null });
	}

	// Commands: while typing the name, a list of matching commands with
	// their parameters; once it's typed, a hint with its parameters.
	updateCommandSuggestions(text, caret) {
		let space = text.search(/\s/);
		if (space === -1 || caret <= space) {
			let query = text.slice(1, caret).toLowerCase();
			let items = [...commands.values()]
				.filter((cmd) => cmd.name.startsWith(query))
				// exact match first, then commands before aliases, shortest first
				.sort((a, b) => (b.name === query) - (a.name === query) ||
					Boolean(a.alias) - Boolean(b.alias) ||
					a.name.length - b.name.length ||
					a.name.localeCompare(b.name))
				.slice(0, 8);
			if (items.length === 1 && items[0].name === query) {
				items = [];
			}
			this.setState({ suggest: items.length > 0 ? { kind: "command", items, index: 0, start: 0, end: space === -1 ? text.length : space } : null });
			return;
		}
		let cmd = commands.get(text.slice(1, space).toLowerCase());
		this.setState({ suggest: cmd && cmd.usage ? { kind: "hint", items: [cmd], index: -1 } : null });
	}

	// Long press (touch) on the empty input opens this buffer's input
	// history. With text in the input, the browser's own long press
	// (select/paste) is left alone.
	handleInputPointerDown(event) {
		if (event.pointerType === "mouse" || this.state.text || !this.props.buffer) {
			return;
		}
		this.longPressStart = { x: event.clientX, y: event.clientY };
		clearTimeout(this.longPressTimer);
		this.longPressTimer = setTimeout(() => {
			this.longPressTimer = null;
			if (!this.state.text) {
				this.setState({ historyOpen: true, suggest: null, formatterOpen: false });
			}
		}, 500);
	}

	handleInputPointerMove(event) {
		if (!this.longPressTimer || !this.longPressStart) {
			return;
		}
		let dx = event.clientX - this.longPressStart.x;
		let dy = event.clientY - this.longPressStart.y;
		if (dx * dx + dy * dy > 100) {
			this.cancelLongPress();
		}
	}

	cancelLongPress() {
		clearTimeout(this.longPressTimer);
		this.longPressTimer = null;
	}

	pickHistory(text) {
		this.pendingCaret = text.length;
		this.setState({ text, historyOpen: false });
		this.textInput.current?.focus();
	}

	acceptSuggestion(nick) {
		let { start, end, kind } = this.state.suggest;
		let text = this.state.text;
		if (kind === "command") {
			let rest = text.slice(end).replace(/^\s+/, "");
			let insert = "/" + nick.name + " ";
			this.pendingCaret = insert.length;
			this.setState({ text: insert + rest, suggest: nick.usage ? { kind: "hint", items: [nick], index: -1 } : null });
			this.textInput.current?.focus();
			return;
		}
		let insert = nick + (start === 0 ? ": " : " ");
		let next = text.slice(0, start) + insert + text.slice(end).replace(/^ /, "");
		this.pendingCaret = start + insert.length;
		this.setState({ text: next, suggest: null });
		this.textInput.current?.focus();
	}

	// Inserts formatting codes: wraps the selection, or starts formatting at
	// the caret when nothing is selected.
	insertFormat(open, close) {
		let input = this.textInput.current;
		if (!input) {
			return;
		}
		let text = this.state.text;
		let start = input.selectionStart ?? text.length;
		let end = input.selectionEnd ?? start;
		let next, caret;
		if (start !== end) {
			next = text.slice(0, start) + open + text.slice(start, end) + close + text.slice(end);
			caret = end + open.length + close.length;
		} else {
			next = text.slice(0, start) + open + text.slice(start);
			caret = start + open.length;
		}
		this.pendingCaret = caret;
		this.setState({ text: next });
		input.focus();
	}

	applyFormat(name) {
		let code = FORMAT[name];
		this.insertFormat(code, name === "reset" ? "" : code);
	}

	applyColor(index, target) {
		let nn = String(index).padStart(2, "0");
		// A background needs a foreground: 99 is "default colour".
		let open = FORMAT.color + (target === "bg" ? "99," + nn : nn);
		this.insertFormat(open, FORMAT.color);
	}

	// Grows the textarea with its content, up to 3 lines (then it scrolls).
	autoGrow() {
		let el = this.textInput.current;
		if (!el) {
			return;
		}
		el.style.height = "auto";
		let style = getComputedStyle(el);
		let lineHeight = parseFloat(style.lineHeight) || 20;
		let extra = parseFloat(style.paddingTop) + parseFloat(style.paddingBottom)
			+ parseFloat(style.borderTopWidth) + parseFloat(style.borderBottomWidth);
		let max = lineHeight * 3 + extra;
		el.style.height = Math.min(el.scrollHeight + parseFloat(style.borderTopWidth) + parseFloat(style.borderBottomWidth), max) + "px";
		el.style.overflowY = el.scrollHeight + extra > max + 1 ? "auto" : "hidden";
	}

	componentDidUpdate() {
		this.autoGrow();
		if (this.pendingCaret !== null && this.textInput.current) {
			this.textInput.current.setSelectionRange(this.pendingCaret, this.pendingCaret);
			this.pendingCaret = null;
		}
	}

	handleInputKeyDown(event) {
		let input = event.target;

		if ((event.ctrlKey || event.metaKey) && !event.altKey && !event.shiftKey) {
			let name = { b: "bold", i: "italic", u: "underline", o: "reset" }[event.key.toLowerCase()];
			if (name) {
				event.preventDefault();
				this.applyFormat(name);
				return;
			}
			if (event.key.toLowerCase() === "k") {
				event.preventDefault();
				this.setState({ formatterOpen: true });
				return;
			}
		}
		let suggest = this.state.suggest;
		if (suggest && suggest.kind === "hint") {
			if (event.key === "Escape") {
				this.setState({ suggest: null });
				return;
			}
		} else if (suggest) {
			let n = suggest.items.length;
			if (event.key === "ArrowDown" || event.key === "ArrowUp") {
				event.preventDefault();
				let index = (suggest.index + (event.key === "ArrowDown" ? 1 : -1) + n) % n;
				this.setState({ suggest: { ...suggest, index } });
				return;
			}
			if (event.key === "Tab" || (event.key === "Enter" && !event.shiftKey && !event.isComposing)) {
				event.preventDefault();
				this.acceptSuggestion(suggest.items[suggest.index]);
				return;
			}
			if (event.key === "Escape") {
				this.setState({ suggest: null });
				return;
			}
		}

		if (event.key === "Escape" && this.state.longPrompt) {
			this.setState({ longPrompt: null });
			return;
		}

		if (event.key === "Escape" && this.state.historyOpen) {
			this.setState({ historyOpen: false });
			return;
		}

		if (event.key === "Escape" && this.state.formatterOpen) {
			this.setState({ formatterOpen: false });
			return;
		}

		// Enter sends, Shift+Enter starts a new line (each line is sent as
		// its own message). Not while an IME is composing.
		if (event.key === "Enter" && !event.shiftKey && !event.isComposing) {
			event.preventDefault();
			input.form.requestSubmit();
			return;
		}

		if (event.key === "ArrowUp" || event.key === "ArrowDown") {
			// In a multi-line message, Up/Down move between lines; only the
			// first (Up) or last (Down) line browses history.
			let caret = input.selectionStart;
			let before = input.value.slice(0, caret);
			let after = input.value.slice(caret);
			if ((event.key === "ArrowUp" && before.includes("\n")) || (event.key === "ArrowDown" && after.includes("\n"))) {
				return;
			}
			this.handleHistoryKeyDown(event);
			return;
		}

		if (!this.props.autocomplete || event.key !== "Tab") {
			return;
		}

		if (input.selectionStart !== input.selectionEnd) {
			return;
		}

		event.preventDefault();

		let carretPos = input.selectionStart;
		let text = this.state.text;
		let autocomplete;
		if (this.lastAutocomplete && this.lastAutocomplete.text === text && this.lastAutocomplete.carretPos === carretPos) {
			autocomplete = this.lastAutocomplete;
		} else {
			this.lastAutocomplete = null;

			let wordStart;
			for (wordStart = carretPos - 1; wordStart >= 0; wordStart--) {
				if (text[wordStart] === " ") {
					break;
				}
			}
			wordStart++;

			let wordEnd;
			for (wordEnd = carretPos; wordEnd < text.length; wordEnd++) {
				if (text[wordEnd] === " ") {
					break;
				}
			}

			let word = text.slice(wordStart, wordEnd);
			if (!word) {
				return;
			}

			let replacements = this.props.autocomplete(word);
			if (replacements.length === 0) {
				return;
			}

			autocomplete = {
				text,
				carretPos: input.selectionStart,
				prefix: text.slice(0, wordStart),
				suffix: text.slice(wordEnd),
				replacements,
				replIndex: -1,
			};
		}

		let n = autocomplete.replacements.length;
		if (event.shiftKey) {
			autocomplete.replIndex--;
		} else {
			autocomplete.replIndex++;
		}
		autocomplete.replIndex = (autocomplete.replIndex + n) % n;

		let repl = autocomplete.replacements[autocomplete.replIndex];
		if (!autocomplete.prefix && !autocomplete.suffix) {
			if (repl.startsWith("/")) {
				repl += " ";
			} else {
				repl += ": ";
			}
		}

		autocomplete.text = autocomplete.prefix + repl + autocomplete.suffix;
		autocomplete.carretPos = autocomplete.prefix.length + repl.length;

		input.value = autocomplete.text;
		input.selectionStart = autocomplete.carretPos;
		input.selectionEnd = input.selectionStart;

		this.lastAutocomplete = autocomplete;

		this.setState({ text: autocomplete.text });
	}

	canUploadFiles() {
		let client = this.props.client;
		let external = this.props.upload && this.props.upload.url;
		return client && (client.isupport.filehost() || external) && !this.props.readOnly;
	}

	// config.json "upload": a plain multipart file host such as
	// single_php_filehost (POST field "file", URL returned as text).
	// soju's own FILEHOST wins when the server offers it.
	async uploadExternal(file, signal) {
		let cfg = this.props.upload;
		let maxMB = typeof cfg.maxSizeMB === "number" ? cfg.maxSizeMB : await serverMaxMB(cfg.url);
		if (maxMB && file.size > maxMB * 1024 * 1024) {
			throw new Error(t("{file} is bigger than the {max} MB upload limit", { file: file.name, max: maxMB }));
		}
		let blocked = Array.isArray(cfg.blockedExtensions) ? cfg.blockedExtensions : ["svg"];
		let ext = (file.name || "").split(".").pop().toLowerCase();
		if (blocked.map((e) => e.toLowerCase()).includes(ext)) {
			throw new Error(t(".{ext} files are not allowed", { ext }));
		}

		let form = new FormData();
		form.append(cfg.field || "file", file, file.name);
		let resp = await fetch(cfg.url, { method: "POST", body: form, signal });
		if (!resp.ok) {
			// The bundled filehost explains itself ("File too large: the
			// limit is 10 MiB"); show that when it's short plain text.
			let detail = "";
			if ((resp.headers.get("Content-Type") || "").startsWith("text/plain")) {
				detail = (await resp.text()).trim().split("\n")[0].slice(0, 200);
			}
			if (resp.status === 413) {
				throw new Error(`${file.name}: ${detail || t("bigger than the upload service accepts")}`);
			}
			throw new Error(detail || t("upload service error (HTTP {status})", { status: resp.status }));
		}
		let loc = resp.headers.get("Location");
		let text = (await resp.text()).trim();
		let url = loc || text.split(/\s+/)[0];
		if (!/^https?:\/\//.test(url)) {
			throw new Error(t("upload service returned no URL"));
		}
		return new URL(url);
	}

	// Same file uploaded again within upload.reuseHours (default 24)?
	// Reuse the earlier link instead of uploading a duplicate. Keyed by the
	// file's SHA-256, kept in this browser's localStorage only.
	async uploadFile(file, signal) {
		let hours = this.props.upload && typeof this.props.upload.reuseHours === "number" ? this.props.upload.reuseHours : 24;
		if (hours <= 0 || !window.crypto || !window.crypto.subtle) {
			return this.uploadFileNow(file, signal);
		}
		let key;
		try {
			let digest = await window.crypto.subtle.digest("SHA-256", await file.arrayBuffer());
			key = Array.from(new Uint8Array(digest), (b) => b.toString(16).padStart(2, "0")).join("");
		} catch {
			return this.uploadFileNow(file, signal);
		}
		let maxAge = hours * 3600 * 1000;
		let now = Date.now();
		let cache;
		try {
			cache = JSON.parse(localStorage.getItem(UPLOAD_CACHE_KEY)) || {};
		} catch {
			cache = {};
		}
		for (let [k, entry] of Object.entries(cache)) {
			if (!entry || now - entry.at > maxAge) {
				delete cache[k];
			}
		}
		if (cache[key]) {
			return new URL(cache[key].url);
		}
		let url = await this.uploadFileNow(file, signal);
		cache[key] = { url: url.toString(), at: now };
		try {
			localStorage.setItem(UPLOAD_CACHE_KEY, JSON.stringify(cache));
		} catch {
			// storage full or disabled: just don't remember it
		}
		return url;
	}

	async uploadFileNow(file, signal) {
		let client = this.props.client;
		if (!client.isupport.filehost()) {
			return this.uploadExternal(file, signal);
		}
		let endpoint = client.isupport.filehost();

		let auth;
		if (client.params.saslPlain) {
			let params = client.params.saslPlain;
			auth = "Basic " + btoa(params.username + ":" + params.password);
		} else if (client.params.saslOauthBearer) {
			auth = "Bearer " + client.params.saslOauthBearer.token;
		}

		let headers = {
			"Content-Length": file.size,
			"Content-Disposition": encodeContentDisposition(file.name),
		};
		if (file.type) {
			headers["Content-Type"] = file.type;
		}
		if (auth) {
			headers["Authorization"] = auth;
		}

		let resp = await fetch(endpoint, {
			method: "POST",
			body: file,
			headers,
			credentials: "include",
			signal,
		});

		if (!resp.ok) {
			throw new Error(`HTTP request failed (${resp.status})`);
		}

		let loc = resp.headers.get("Location");
		if (!loc) {
			throw new Error("filehost response missing Location header field");
		}

		return new URL(loc, endpoint);
	}

	async uploadFileList(fileList) {
		if (!this.uploadAbortController) {
			this.uploadAbortController = new AbortController();
		}
		let signal = this.uploadAbortController.signal;
		this.uploadCount++;
		this.setState({ uploading: true });

		let promises = [];
		for (let file of fileList) {
			promises.push(this.uploadFile(file, signal));
		}

		let urls;
		try {
			urls = await Promise.all(promises);
		} catch (err) {
			if (!signal.aborted) {
				this.props.onError(new Error(t("Failed to upload files"), { cause: err }));
			}
			return;
		} finally {
			this.uploadCount--;
			if (this.uploadCount === 0) {
				this.uploadAbortController = null;
				this.setState({ uploading: false });
			}
		}

		this.setState((state) => {
			if (state.text) {
				return { text: state.text + " " + urls.join(" ") };
			} else {
				return { text: urls.join(" ") };
			}
		});
	}

	async handleInputPaste(event) {
		if (event.clipboardData.files.length === 0 || !this.canUploadFiles()) {
			return;
		}

		event.preventDefault();
		event.stopImmediatePropagation();

		await this.uploadFileList(event.clipboardData.files);
	}

	isDraggingFiles(event) {
		return Array.from(event.dataTransfer.items).every((item) => item.kind === "file");
	}

	handleDragEnter(event) {
		if (!this.canUploadFiles() || !this.isDraggingFiles(event)) {
			return;
		}
		this.setState({ dragging: true });
	}

	handleDragLeave(event) {
		// ignore spurious dragleave events triggered by moving over child elements
		if (this.base.contains(event.relatedTarget)) {
			return;
		}
		this.setState({ dragging: false });
	}

	handleDragOver(event) {
		if (!this.canUploadFiles() || !this.isDraggingFiles(event)) {
			return;
		}
		event.preventDefault();
	}

	async handleDrop(event) {
		if (event.dataTransfer.files.length === 0 || !this.canUploadFiles()) {
			return;
		}

		event.preventDefault();
		event.stopImmediatePropagation();

		// dragleave does not fire after a drop, so reset manually.
		this.setState({ dragging: false });
		this.textInput.current.focus();
		await this.uploadFileList(event.dataTransfer.files);
	}

	handleUploadClick(event) {
		event.preventDefault();
		this.textInput.current.focus();
		this.fileInput.current.click();
	}

	handleCancelClick(event) {
		event.preventDefault();
		this.uploadAbortController.abort();
	}

	async handleFileInputChange(event) {
		let files = event.target.files;
		if (files.length === 0) {
			return;
		}
		await this.uploadFileList(files);
		event.target.value = "";
	}

	handleWindowKeyDown(event) {
		// If an <input> or <button> is focused, ignore.
		if (document.activeElement && document.activeElement !== document.body) {
			switch (document.activeElement.tagName.toLowerCase()) {
			case "section":
			case "a":
				break;
			default:
				return;
			}
		}

		// If a modifier is pressed, reserve for key bindings.
		if (event.altKey || event.ctrlKey || event.metaKey) {
			return;
		}

		// Ignore events that don't produce a Unicode string. If the key event
		// result in a character being typed by the user, KeyboardEvent.key
		// will contain the typed string. The key string may contain one
		// Unicode non-control character and multiple Unicode combining
		// characters. String.prototype.length cannot be used since it would
		// return the number of Unicode code-points. Instead, the spread
		// operator is used to count the number of non-combining Unicode
		// characters.
		if ([...event.key].length !== 1) {
			return;
		}

		if (this.state.text) {
			return;
		}

		if (this.props.readOnly || (this.props.commandOnly && event.key !== "/")) {
			return;
		}

		event.preventDefault();
		this.setState({ text: event.key }, () => {
			this.focus();
		});
	}

	handleWindowPaste(event) {
		// If an <input> is focused, ignore.
		if (document.activeElement !== document.body && document.activeElement.tagName !== "SECTION") {
			return;
		}

		if (this.props.readOnly) {
			return;
		}

		if (!this.textInput.current) {
			return;
		}

		if (event.clipboardData.files.length > 0) {
			this.handleInputPaste(event);
			return;
		}

		let text = event.clipboardData.getData("text");

		event.preventDefault();
		event.stopImmediatePropagation();

		this.textInput.current.focus();
		this.textInput.current.setRangeText(text, undefined, undefined, "end");
		this.setState({ text: this.textInput.current.value });
	}

	// "nick: " on an empty line, otherwise "nick " at the cursor.
	insertMention(nick) {
		let input = this.textInput.current;
		if (!input) {
			return;
		}
		input.focus();
		if (!input.value.trim()) {
			input.value = "";
			input.setRangeText(nick + ": ", 0, 0, "end");
		} else {
			let start = input.selectionStart ?? input.value.length;
			let end = input.selectionEnd ?? start;
			let before = start > 0 && !/\s/.test(input.value[start - 1]) ? " " : "";
			input.setRangeText(before + nick + " ", start, end, "end");
		}
		this.setState({ text: input.value });
	}

	// Replace the whole input (e.g. "/topic <current topic>" to edit it).
	setText(text) {
		let input = this.textInput.current;
		if (!input) {
			return;
		}
		input.value = text;
		input.focus();
		input.setSelectionRange(text.length, text.length);
		this.setState({ text });
		this.autoGrow();
	}

	// "Quote in reply" from the message menu: "> quoted text " at the
	// start, on one line (an IRC message can't hold line breaks).
	insertQuote(text) {
		let input = this.textInput.current;
		if (!input) {
			return;
		}
		let quote = "> " + text.replace(/\s+/g, " ").trim() + " ";
		input.focus();
		input.setRangeText(quote, 0, 0, "end");
		input.setSelectionRange(input.value.length, input.value.length);
		this.setState({ text: input.value });
	}

	// spaced: emoticons are words, so they get a space on each side
	// (":)" glued to text, or two kaomoji glued together, read badly).
	insertEmoji(unicode, spaced = false) {
		let input = this.textInput.current;
		if (!input) {
			return;
		}
		let start = input.selectionStart ?? input.value.length;
		let end = input.selectionEnd ?? start;
		if (spaced) {
			if (start > 0 && !/\s/.test(input.value[start - 1])) {
				unicode = " " + unicode;
			}
			if (!/^\s/.test(input.value.slice(end))) {
				unicode += " ";
			}
		}
		input.setRangeText(unicode, start, end, "end");
		this.setState({ text: input.value });
	}

	// Clicking anywhere outside the composer closes the formatter. Clicks in
	// the input keep it open, so text can be selected and then formatted.
	handleDocumentClick(event) {
		if (this.state.formatterOpen && !event.target.closest("#composer")) {
			this.setState({ formatterOpen: false });
		}
		if (this.state.emojiOpen && !event.target.closest(".emoji-popup, #composer-emoji")) {
			this.setState({ emojiOpen: false });
		}
		if (this.state.suggest && !event.target.closest(".composer-suggest")) {
			this.setState({ suggest: null });
		}
		// The click that ends the long press lands on the input: keep open.
		if (this.state.historyOpen && !event.target.closest(".composer-history, #composer textarea")) {
			this.setState({ historyOpen: false });
		}
	}

	componentDidMount() {
		this.handleDocumentClick = this.handleDocumentClick.bind(this);
		document.addEventListener("click", this.handleDocumentClick);
		window.addEventListener("keydown", this.handleWindowKeyDown);
		window.addEventListener("paste", this.handleWindowPaste);
	}

	componentWillUnmount() {
		document.removeEventListener("click", this.handleDocumentClick);
		window.removeEventListener("keydown", this.handleWindowKeyDown);
		window.removeEventListener("paste", this.handleWindowPaste);
	}

	focus() {
		if (!this.textInput.current) {
			return;
		}
		document.activeElement.blur(); // in case we're read-only
		this.textInput.current.focus();
	}

	render() {
		let classes = [];
		if (this.props.readOnly && !this.state.text) {
			classes.push("read-only");
		}
		if (this.state.uploading) {
			classes.push("uploading");
		}
		if (this.state.dragging) {
			classes.push("dragging");
		}
		let className = classes.join(" ");

		let placeholder = t("Type a message");
		if (this.props.commandOnly) {
			placeholder = t("Type a command (see /help)");
		}

		let uploadButton = null;
		if (this.canUploadFiles()) {
			uploadButton = html`
				<div id="composer-buttons">
					${this.state.uploading && html`
						<button
							type="button"
							id="composer-spinner"
							title=${t("Cancel upload")}
							onClick=${this.handleCancelClick}
						>
							${spinnerIcon}${xIcon}
						</button>
					`}
					<button
						type="button"
						id="composer-upload"
						title=${t("Upload file")}
						onClick=${this.handleUploadClick}
					>
						${uploadIcon}
					</button>
				</div>
				<input
					type="file"
					ref=${this.fileInput}
					multiple
					style="display: none"
					onChange=${this.handleFileInputChange}
				/>
			`;
		}

		// WeeChat-style "nick (modes)" in front of the input. Clicking it
		// opens the own-nick menu (or starts a /nick command without one).
		let nickLabel = null;
		if (this.props.nick) {
			let modes = this.props.userModes ? html` <span class="composer-modes">(+${this.props.userModes})</span>` : null;
			nickLabel = html`
				<button
					type="button"
					id="composer-nick"
					title=${this.props.onOwnNickClick ? null : t("Change nickname")}
					onClick=${(event) => {
						if (this.props.onOwnNickClick) {
							this.props.onOwnNickClick(event);
							return;
						}
						this.setState({ text: "/nick " });
						this.pendingCaret = "/nick ".length;
						this.textInput.current?.focus();
					}}
				><span class="composer-prefix">${this.props.nickPrefix}</span>${this.props.nick}${modes}</button>
			`;
		}

		let formatButton = html`
			<button
				type="button"
				id="composer-format"
				class=${this.state.formatterOpen ? "active" : ""}
				title=${t("Formatting (Ctrl+K for colours)")}
				aria-label=${t("Formatting")}
				aria-expanded=${this.state.formatterOpen}
				onMouseDown=${(event) => event.preventDefault()}
				onClick=${() => this.setState((s) => ({ formatterOpen: !s.formatterOpen }))}
			><span aria-hidden="true">A</span></button>
		`;

		let emojiButton = null;
		let emojiPopup = null;
		if (hasFinePointer() && !this.props.readOnly) {
			emojiButton = html`
				<${EmojiButton}
					open=${this.state.emojiOpen}
					onToggle=${() => this.setState((s) => ({ emojiOpen: !s.emojiOpen, formatterOpen: false }))}
				/>
			`;
			if (this.state.emojiOpen) {
				emojiPopup = html`
					<${EmojiPicker}
						onPick=${(unicode, spaced) => this.insertEmoji(unicode, spaced)}
						onFocusInput=${() => this.textInput.current?.focus()}
						onClose=${() => {
							this.setState({ emojiOpen: false });
							this.textInput.current?.focus();
						}}
					/>
				`;
			}
		}

		let formatter = null;
		if (this.state.formatterOpen) {
			formatter = html`
				<${Formatter}
					onFormat=${(name) => this.applyFormat(name)}
					onColor=${(index, target) => this.applyColor(index, target)}
				/>
			`;
		}

		// Long messages are split on send (lib/split.js): say so up front.
		let splitInfo = null;
		if (this.props.maxLen && this.state.text && !this.state.text.startsWith("/")) {
			let count = splitMessage(this.state.text, this.props.maxLen).length;
			if (count > 1) {
				splitInfo = html`<span class="composer-split" title=${t("Too long for one IRC line: it will be sent as {n} messages", { n: count })}>${t("{n} msgs", { n: count })}</span>`;
			}
		}

		let suggestions = null;
		if (this.state.suggest) {
			let { items, index, kind } = this.state.suggest;
			const usage = (cmd) => html`<strong>/${cmd.name}</strong>${cmd.usage ? " " + t(cmd.usage) : ""}`;
			const desc = (cmd) => (cmd.alias ? t("Alias for /{command}", { command: cmd.alias }) : t(cmd.description));
			if (kind === "hint") {
				let cmd = items[0];
				suggestions = html`
					<div class="composer-suggest composer-command-hint" role="status">
						<code>${usage(cmd)}</code>
						<span class="composer-command-desc">${desc(cmd)}</span>
					</div>
				`;
			} else if (kind === "command") {
				suggestions = html`
					<ul class="composer-suggest composer-commands" role="listbox" aria-label=${t("Commands")}>
						${items.map((cmd, i) => html`
							<li
								role="option"
								aria-selected=${i === index}
								class=${i === index ? "selected" : ""}
								onMouseDown=${(event) => event.preventDefault()}
								onClick=${() => this.acceptSuggestion(cmd)}
							>
								<code>${usage(cmd)}</code>
								<span class="composer-command-desc">${desc(cmd)}</span>
							</li>
						`)}
					</ul>
				`;
			} else {
				suggestions = html`
					<ul class="composer-suggest" role="listbox" aria-label=${t("Nick suggestions")}>
						${items.map((nick, i) => html`
							<li
								role="option"
								aria-selected=${i === index}
								class=${i === index ? "selected" : ""}
								onMouseDown=${(event) => event.preventDefault()}
								onClick=${() => this.acceptSuggestion(nick)}
							>${nick}</li>
						`)}
					</ul>
				`;
			}
		}

		let historyPopup = null;
		if (this.state.historyOpen) {
			let entries = (this.props.buffer && this.history.get(this.props.buffer.id)) || [];
			entries = entries.slice(-10).reverse();
			historyPopup = html`
				<ul class="composer-suggest composer-history" role="listbox" aria-label=${t("Sent messages")}>
					${entries.length === 0 ? html`<li class="empty">${t("Nothing sent here yet")}</li>` : null}
					${entries.map((text) => html`
						<li
							role="option"
							onMouseDown=${(event) => event.preventDefault()}
							onClick=${() => this.pickHistory(text)}
						>${text}</li>
					`)}
				</ul>
			`;
		}

		let longPrompt = null;
		if (this.state.longPrompt) {
			let { count } = this.state.longPrompt;
			let uploadButton = null;
			if (this.canUploadFiles()) {
				uploadButton = html`
					<button type="button" onClick=${() => this.uploadTextAndSend()}>${t("Upload as a text file")}</button>
				`;
			}
			longPrompt = html`
				<div class="composer-prompt" role="alertdialog" aria-label=${t("Long message")}>
					<div class="composer-prompt-text">${tx("This message will be sent as {count} separate IRC lines.", { count: html`<strong>${count}</strong>` })}</div>
					<div class="composer-prompt-actions">
						<button type="button" onClick=${() => this.sendText(this.state.text)}>${t("Send as {n} messages", { n: count })}</button>
						${uploadButton}
						<button type="button" class="secondary" onClick=${() => {
							this.setState({ longPrompt: null });
							this.textInput.current?.focus();
						}}>${t("Keep editing")}</button>
					</div>
				</div>
			`;
		}

		let typingLine = null;
		let nicks = this.props.typingNicks || [];
		if (nicks.length > 0) {
			let who;
			if (nicks.length === 1) {
				who = tx("{nick} is typing…", { nick: html`<strong>${nicks[0]}</strong>` });
			} else if (nicks.length === 2) {
				who = tx("{nick1} and {nick2} are typing…", { nick1: html`<strong>${nicks[0]}</strong>`, nick2: html`<strong>${nicks[1]}</strong>` });
			} else {
				who = t("Several people are typing…");
			}
			typingLine = html`<div class="composer-typing" aria-live="polite">${who}</div>`;
		}

		// Control codes are invisible in the input: preview them.
		let preview = null;
		if (FORMAT_CODES_RE.test(this.state.text)) {
			preview = html`
				<div class="composer-preview" aria-hidden="true">
					${formatMessage(this.state.text, () => {})}
				</div>
			`;
		}

		return html`
			<form
				id="composer"
				class=${className}
				onInput=${this.handleInput}
				onSubmit=${this.handleSubmit}
				onDragEnter=${this.handleDragEnter}
				onDragLeave=${this.handleDragLeave}
				onDragOver=${this.handleDragOver}
				onDrop=${this.handleDrop}
			>
				${typingLine}
				${formatter}
				${emojiPopup}
				${suggestions}
				${historyPopup}
				${longPrompt}
				${preview}
				${nickLabel}
				<textarea
					name="text"
					rows="1"
					onPointerDown=${(event) => this.handleInputPointerDown(event)}
					onPointerMove=${(event) => this.handleInputPointerMove(event)}
					onPointerUp=${() => this.cancelLongPress()}
					onPointerCancel=${() => this.cancelLongPress()}
					onContextMenu=${(event) => {
						if (this.state.historyOpen) {
							event.preventDefault();
						}
					}}
					ref=${this.textInput}
					value=${this.state.text}
					autocomplete="off"
					placeholder=${placeholder}
					enterkeyhint="send"
					onKeyDown=${this.handleInputKeyDown}
					onPaste=${this.handleInputPaste}
				></textarea>
				${splitInfo}
				${uploadButton}
				${emojiButton}
				${formatButton}
			</form>
		`;
	}
}
