import { html } from "../lib/index.js";

export function djb2(s) {
	let hash = 5381;
	for (let i = 0; i < s.length; i++) {
		hash = (hash << 5) + hash + s.charCodeAt(i);
		hash = hash >>> 0; // convert to uint32
	}
	return hash;
}

export function nickColorIndex(nick) {
	return djb2(nick) % 16 + 1;
}

// A round initial in the nick's colour. Always rendered; CSS only shows it
// with the "extended" layout density, so switching needs no re-render.
export default function Avatar({ nick }) {
	let letter = nick.replace(/^[^\p{L}\p{N}]+/u, "").charAt(0).toUpperCase() || "?";
	// The nick-N class gives the avatar the same colour as the nick in every
	// theme; CSS paints it as the background and the letter on top.
	return html`<span class="avatar nick-${nickColorIndex(nick)}" aria-hidden="true"><span>${letter}</span></span>`;
}
