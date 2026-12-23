import { html, Component } from "../lib/index.js";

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

// config.json "avatars": which pictures we're willing to load.
//   allow:    URL prefixes an "avatar" METADATA value may point to (our own
//             avatar host). Anything else is ignored: a raw client can set
//             any URL, e.g. a tracking pixel that logs every viewer's IP.
//   anyHttps: accept any https: URL. Off by default: every host named in an
//             avatar then sees the IP of everyone who sees that nick, and
//             nobody vets what the pictures show.
//   irccloud: show IRCCloud users' own avatars, found from their uid/sid
//             ident. Only safe where the network kills fake IRCCloud idents.
//   gravatar: show the Gravatar of an email address in the realname (a
//             habit some clients cater for). Only its SHA-256 hash is sent.
let config = { allow: [], anyHttps: false, irccloud: false, gravatar: false };

export function setAvatarConfig(cfg) {
	cfg = cfg || {};
	let allow = [];
	for (let prefix of Array.isArray(cfg.allow) ? cfg.allow : []) {
		try {
			allow.push(new URL(prefix, window.location.href).href);
		} catch {
			// ignore a broken entry
		}
	}
	config = { allow, anyHttps: cfg.anyHttps === true, irccloud: cfg.irccloud === true, gravatar: cfg.gravatar === true };
}

const EMAIL = /[A-Za-z0-9._%+-]+@[A-Za-z0-9-]+(?:\.[A-Za-z0-9-]+)*\.[A-Za-z]{2,}/;

// email → Gravatar URL, or a promise while its hash is being computed
const gravatars = new Map();

function gravatarURL(realname, onReady) {
	let m = config.gravatar && realname && window.crypto && window.crypto.subtle ? realname.match(EMAIL) : null;
	if (!m) {
		return null;
	}
	let email = m[0].trim().toLowerCase();
	let entry = gravatars.get(email);
	if (typeof entry === "string") {
		return entry;
	}
	if (!entry) {
		entry = window.crypto.subtle.digest("SHA-256", new TextEncoder().encode(email)).then((buf) => {
			let hex = Array.from(new Uint8Array(buf), (b) => b.toString(16).padStart(2, "0")).join("");
			// d=404: no picture means "not found", so the initial stays
			let url = `https://gravatar.com/avatar/${hex}?s=128&d=404`;
			gravatars.set(email, url);
			return url;
		});
		gravatars.set(email, entry);
	}
	entry.then(onReady);
	return null;
}

// Pictures that failed to load (no IRCCloud avatar, deleted file...), so
// they aren't asked for again on every render.
const failed = new Set();

const IRCCLOUD_IDENT = /^~?[us]id(\d+)$/;

// An avatar URL from METADATA that we're willing to load, link to or ask
// our avatar host about: https and under one of config.avatars.allow.
export function isAllowedAvatar(value) {
	if (typeof value !== "string") {
		return false;
	}
	let url;
	try {
		url = new URL(value);
	} catch {
		return false;
	}
	return url.protocol === "https:" && (config.anyHttps || config.allow.some((p) => url.href.startsWith(p)));
}

export function avatarURL(user) {
	if (!user) {
		return null;
	}
	if (isAllowedAvatar(user.avatar)) {
		return new URL(user.avatar).href;
	}
	if (config.irccloud && user.username) {
		let m = user.username.match(IRCCLOUD_IDENT);
		if (m) {
			return `https://static.irccloud-cdn.com/avatar-redirect/${m[1]}`;
		}
	}
	return null;
}

// Order: uploaded avatar (METADATA), IRCCloud, Gravatar, initial. A picture
// that failed to load gives way to the next one.
function pickAvatar(user, onReady) {
	let src = avatarURL(user);
	if (src && !failed.has(src)) {
		return src;
	}
	if (config.irccloud && user && user.username && IRCCLOUD_IDENT.test(user.username) && typeof user.avatar === "string") {
		// metadata avatar failed: still try IRCCloud
		let m = user.username.match(IRCCLOUD_IDENT);
		let cloud = `https://static.irccloud-cdn.com/avatar-redirect/${m[1]}`;
		if (!failed.has(cloud)) {
			return cloud;
		}
	}
	let grav = user ? gravatarURL(user.realname, onReady) : null;
	if (grav && !failed.has(grav)) {
		return grav;
	}
	return null;
}

// A round initial in the nick's colour, with the user's picture on top when
// there is one we trust. Always rendered; CSS only shows it with the
// "extended" layout density, so switching needs no re-render.
export default class Avatar extends Component {
	constructor(props) {
		super(props);
		this.handleError = this.handleError.bind(this);
		this.handleReady = () => {
			if (!this.unmounted) {
				this.forceUpdate();
			}
		};
	}

	componentWillUnmount() {
		this.unmounted = true;
	}

	handleError(event) {
		failed.add(event.target.getAttribute("src"));
		this.forceUpdate();
	}

	render() {
		let { nick, user } = this.props;
		let letter = nick.replace(/^[^\p{L}\p{N}]+/u, "").charAt(0).toUpperCase() || "?";
		let src = pickAvatar(user, this.handleReady);
		// The nick-N class gives the avatar the same colour as the nick in
		// every theme; CSS paints it as the background and the letter on top.
		return html`
			<span class="avatar nick-${nickColorIndex(nick)}${src ? " has-picture" : ""}" aria-hidden="true">
				<span>${letter}</span>
				${src ? html`
					<img
						src=${src}
						alt=""
						loading="lazy"
						decoding="async"
						referrerpolicy="no-referrer"
						onError=${this.handleError}
					/>
				` : null}
			</span>
		`;
	}
}
