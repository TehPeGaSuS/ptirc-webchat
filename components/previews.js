import { html, Component } from "../lib/index.js";
import { linkifyjs } from "../lib/index.js";
import { strip as stripANSI } from "../lib/ansi.js";
import { SettingsContext } from "../state.js";
import { t } from "../lib/i18n.js";

const IMAGE_RE = /\.(png|jpe?g|gif|webp|avif|bmp)$/i;
const VIDEO_RE = /\.(mp4|webm|mov|m4v|ogv)$/i;
const AUDIO_RE = /\.(mp3|ogg|oga|opus|wav|flac|m4a|aac)$/i;

function mediaKind(url) {
	let path = url.pathname;
	if (IMAGE_RE.test(path)) {
		return "image";
	}
	if (VIDEO_RE.test(path)) {
		return "video";
	}
	if (AUDIO_RE.test(path)) {
		return "audio";
	}
	return null;
}

// Media links in a message, tagged as coming from the bouncer's file host
// (soju.im/FILEHOST) or from a third-party site.
// External upload host from config.json "upload" (when no soju FILEHOST):
// its links count as uploads, not third-party media.
let configUploadHost = null;
export function setUploadHost(url) {
	configUploadHost = url || null;
}

function findMedia(text, filehost) {
	filehost = filehost || configUploadHost;
	let base = null;
	if (filehost) {
		try {
			base = new URL(filehost, window.location.href);
		} catch {
			base = null;
		}
		// A server's FILEHOST covering a whole origin, or not https, would
		// make every link there an "upload", loaded without the third-party
		// preview setting.
		if (base && (base.pathname === "/" || (base.protocol !== "https:" && base.origin !== window.location.origin))) {
			base = null;
		}
	}
	let out = [];
	for (let match of linkifyjs.find(stripANSI(text))) {
		if (match.type !== "url") {
			continue;
		}
		let url;
		try {
			url = new URL(match.href);
		} catch {
			continue;
		}
		if (url.protocol !== "https:" && url.protocol !== "http:") {
			continue;
		}
		let kind = mediaKind(url);
		if (!kind) {
			continue;
		}
		let uploaded = base !== null && url.origin === base.origin && url.pathname.startsWith(base.pathname);
		out.push({ href: url.href, kind, uploaded });
	}
	return out;
}

// A preview that finishes loading grows the log; if the user was at the
// bottom, keep them there.
function keepAtBottom(event) {
	let log = document.getElementById("buffer");
	if (!log) {
		return;
	}
	let grown = event.target.getBoundingClientRect().height;
	if (log.scrollHeight - log.scrollTop - log.clientHeight <= grown + 80) {
		log.scrollTop = log.scrollHeight;
	}
}

function Preview({ item }) {
	switch (item.kind) {
	case "image":
		return html`
			<a class="preview preview-image" href=${item.href} target="_blank" rel="noreferrer noopener">
				<img src=${item.href} loading="lazy" referrerpolicy="no-referrer" alt="" onLoad=${keepAtBottom}/>
			</a>
		`;
	case "video":
		return html`<video class="preview preview-video" src=${item.href} controls preload="metadata" onLoadedMetadata=${keepAtBottom}></video>`;
	case "audio":
		return html`<audio class="preview preview-audio" src=${item.href} controls preload="none"></audio>`;
	}
	return null;
}

// Links the user asked to preview from the link menu, even with the
// third-party previews setting off ("preview on demand").
// Links whose preview the user closed with its [x] (TheLounge style),
// for this session; "Show preview" in the link menu brings them back.
const forced = new Set();
const hidden = new Set();
const forcedListeners = new Set();

function notify() {
	for (let listener of forcedListeners) {
		listener();
	}
}

export function isMediaLink(href) {
	try {
		let url = new URL(href);
		return (url.protocol === "https:" || url.protocol === "http:") && mediaKind(url) !== null;
	} catch {
		return false;
	}
}

export function forcePreview(href) {
	href = new URL(href).href;
	hidden.delete(href);
	forced.add(href);
	notify();
}

export function hidePreview(href) {
	href = new URL(href).href;
	forced.delete(href);
	hidden.add(href);
	notify();
}

// Inline previews under a message. Each kind is only rendered (and so
// only fetched) when its setting is on: hiding with CSS would still load
// third-party images and reveal the user's IP to that site.
export default class Previews extends Component {
	constructor(props) {
		super(props);
		this.handleForced = () => {
			if (this.items && this.items.length > 0) {
				this.forceUpdate();
			}
		};
	}

	componentDidMount() {
		forcedListeners.add(this.handleForced);
	}

	componentWillUnmount() {
		forcedListeners.delete(this.handleForced);
	}

	render() {
		let items = findMedia(this.props.text, this.props.filehost);
		this.items = items;
		if (items.length === 0) {
			return null;
		}
		return html`
			<${SettingsContext.Consumer}>
				${(settings) => {
					let allowed = (item) => settings.previews !== false && (item.uploaded
						? settings.previewUploads !== false
						: settings.previewThirdParty === true);
					let shown = items.filter((item) => !hidden.has(item.href) && (forced.has(item.href) || allowed(item)));
					if (shown.length === 0) {
						return null;
					}
					return html`
						<div class="previews">
							${shown.map((item) => html`
								<div class="preview-wrap" key=${item.href}>
									<${Preview} item=${item}/>
									<button
										type="button"
										class="preview-close"
										title=${t("Hide preview")}
										aria-label=${t("Hide preview")}
										onClick=${() => hidePreview(item.href)}
									>×</button>
								</div>
							`)}
						</div>
					`;
				}}
			</>
		`;
	}
}
