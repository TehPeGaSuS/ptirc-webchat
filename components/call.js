// Voice/video calls on an external conference server (e.g. Galène). The
// webchat only announces the call with a plain text message and opens the
// room: in a floating, draggable window on desktop, in a new tab on phones.

import { html, Component, createRef } from "../lib/index.js";
import { t } from "../lib/i18n.js";

const MOBILE_QUERY = "(max-width: 640px)";

export function isMobileCall() {
	return window.matchMedia(MOBILE_QUERY).matches;
}

// Room name safe for a URL path segment: "#Foo.Bar" → "foo-bar",
// "#Português" → "portugues" (accents dropped).
function slug(name) {
	let s = name.normalize("NFD").replace(/[\u0300-\u036f]/g, "");
	s = s.toLowerCase().replace(/^[#&!+]+/, "");
	s = s.replace(/[^a-z0-9_-]+/g, "-").replace(/^-+|-+$/g, "");
	return s || "room";
}

// Private calls get a random room, so nobody can guess and walk in.
function randomRoom() {
	let bytes = new Uint8Array(6);
	crypto.getRandomValues(bytes);
	return "pm-" + Array.from(bytes, (b) => b.toString(16).padStart(2, "0")).join("");
}

export function callRoom(buffer, isChannel) {
	return isChannel ? slug(buffer.name) : randomRoom();
}

// Fill a link template: {room}, and {nick} (only in embedUrl, so the
// posted link never carries the caller's nick).
export function fillURL(tpl, room, nick) {
	return tpl.replaceAll("{room}", encodeURIComponent(room))
		.replaceAll("{nick}", encodeURIComponent(nick || ""));
}

export function callMessage(config, nick, url) {
	let tpl = config.message || "{nick} started a call: {url}";
	return tpl.replace("{nick}", nick).replace("{url}", url);
}

// Size/position the user last gave the window, kept in localStorage and
// clamped to the current viewport. 640x520 fits Galène's join form.
const GEOMETRY_KEY = "callWindow";

function loadGeometry() {
	let g = { x: null, y: null, w: 640, h: 520 };
	try {
		Object.assign(g, JSON.parse(localStorage.getItem(GEOMETRY_KEY)) || {});
	} catch (_err) {
		// ignore a broken entry
	}
	g.w = Math.min(Math.max(280, g.w), window.innerWidth - 32);
	g.h = Math.min(Math.max(200, g.h), window.innerHeight - 120);
	if (g.x !== null) {
		g.x = Math.min(Math.max(0, g.x), window.innerWidth - 120);
		g.y = Math.min(Math.max(0, g.y), window.innerHeight - 40);
	}
	return g;
}

function saveGeometry({ x, y, w, h }) {
	try {
		localStorage.setItem(GEOMETRY_KEY, JSON.stringify({ x, y, w, h }));
	} catch (_err) {
		// storage full or disabled: not worth bothering the user
	}
}

export default class CallWindow extends Component {
	state = { minimized: false, moving: false, ...loadGeometry() };
	win = createRef();

	constructor(props) {
		super(props);
		this.handleMoveStart = this.handleMoveStart.bind(this);
		this.handleResizeStart = this.handleResizeStart.bind(this);
	}

	// Drag via the title bar, resize via the corner grip. The iframe is made
	// click-through meanwhile, otherwise it swallows the pointer events.
	track(event, onMove) {
		if (event.button !== 0 || event.target.closest("button")) {
			return;
		}
		event.preventDefault();
		let el = event.currentTarget;
		el.setPointerCapture(event.pointerId);
		this.setState({ moving: true });
		let move = (e) => onMove(e);
		let up = () => {
			el.removeEventListener("pointermove", move);
			el.removeEventListener("pointerup", up);
			el.removeEventListener("pointercancel", up);
			this.setState({ moving: false });
			saveGeometry(this.state);
		};
		el.addEventListener("pointermove", move);
		el.addEventListener("pointerup", up);
		el.addEventListener("pointercancel", up);
	}

	handleMoveStart(event) {
		let rect = this.win.current.getBoundingClientRect();
		let dx = event.clientX - rect.left, dy = event.clientY - rect.top;
		this.track(event, (e) => {
			let x = Math.min(Math.max(0, e.clientX - dx), window.innerWidth - 120);
			let y = Math.min(Math.max(0, e.clientY - dy), window.innerHeight - 40);
			this.setState({ x, y });
		});
	}

	handleResizeStart(event) {
		let rect = this.win.current.getBoundingClientRect();
		this.track(event, (e) => {
			this.setState({
				w: Math.max(280, e.clientX - rect.left),
				h: Math.max(200, e.clientY - rect.top),
			});
		});
	}

	render() {
		let { title, url, onClose } = this.props;
		let s = this.state;
		let style = { width: s.w + "px" };
		if (s.x !== null) {
			style.left = s.x + "px";
			style.top = s.y + "px";
			style.right = "auto";
			style.bottom = "auto";
		}
		return html`
			<div
				class="call-window${s.minimized ? " minimized" : ""}${s.moving ? " moving" : ""}"
				style=${style}
				ref=${this.win}
				role="dialog"
				aria-label=${t("Call: {title}", { title })}
			>
				<div class="call-bar" onPointerDown=${this.handleMoveStart}>
					<span class="call-title">${t("Call: {title}", { title })}</span>
					<button
						type="button"
						title=${s.minimized ? t("Restore") : t("Minimize")}
						onClick=${() => this.setState({ minimized: !s.minimized })}
					>${s.minimized ? "▢" : "–"}</button>
					<a
						href=${url}
						target="_blank"
						rel="noopener noreferrer"
						title=${t("Open in a new tab")}
						class="call-popout"
						onClick=${onClose}
					>↗</a>
					<button
						type="button"
						class="danger"
						title=${t("Leave the call")}
						onClick=${onClose}
					>✕</button>
				</div>
				<iframe
					src=${url}
					style=${{ height: s.h + "px" }}
					allow="camera; microphone; display-capture; autoplay; fullscreen; clipboard-write"
					allowfullscreen
				></iframe>
				<div class="call-resize" onPointerDown=${this.handleResizeStart} aria-hidden="true"></div>
			</div>
		`;
	}
}
