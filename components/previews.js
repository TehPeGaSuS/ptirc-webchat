import { html } from "../lib/index.js";
import { linkifyjs } from "../lib/index.js";
import { strip as stripANSI } from "../lib/ansi.js";
import { SettingsContext } from "../state.js";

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

// Inline previews under a message. Each kind is only rendered (and so
// only fetched) when its setting is on: hiding with CSS would still load
// third-party images and reveal the user's IP to that site.
export default function Previews({ text, filehost }) {
	let items = findMedia(text, filehost);
	if (items.length === 0) {
		return null;
	}
	return html`
		<${SettingsContext.Consumer}>
			${(settings) => {
				if (settings.previews === false) {
					return null;
				}
				let shown = items.filter((item) => item.uploaded
					? settings.previewUploads !== false
					: settings.previewThirdParty === true);
				if (shown.length === 0) {
					return null;
				}
				return html`<div class="previews">${shown.map((item) => html`<${Preview} item=${item}/>`)}</div>`;
			}}
		</>
	`;
}
