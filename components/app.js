import * as irc from "../lib/irc.js";
import splitMessage from "../lib/split.js";
import { matchesMask, normalizeIgnoreMask } from "../lib/usermask.js";
import { getBanMask } from "../commands.js";
import { describeNumeric, numericTarget } from "../lib/numerics.js";
import { setClock24 } from "../lib/datefmt.js";
import matchNicks, { DEFAULT_IGNORE_CHARS } from "../lib/nickmatch.js";
import Client from "../lib/client.js";
import * as oauth2 from "../lib/oauth2.js";
import Buffer from "./buffer.js";
import BufferList from "./buffer-list.js";
import BufferHeader from "./buffer-header.js";
import MemberList, { memberActions } from "./member-list.js";
import ContextMenu from "./context-menu.js";
import SearchBar from "./search-bar.js";
import ChannelModes from "./channel-modes.js";
import ConfirmOpenBuffer from "./confirm-open-buffer.js";
import ConnectForm from "./connect-form.js";
import ThemeSwitcher, { LanguageSwitcher } from "./theme-switcher.js";
import { initLanguage, t, tn } from "../lib/i18n.js";
import JoinForm from "./join-form.js";
import NickForm from "./nick-form.js";
import WhoisCard from "./whois-card.js";
import Help from "./help.js";
import { applyBranding, Logo } from "./branding.js";
import Radio from "./radio.js";
import { setAvatarConfig, isAllowedAvatar } from "./avatar.js";
import CallWindow, { callRoom, fillURL, callMessage, isMobileCall } from "./call.js";
import { setUploadHost, forcePreview, hidePreview, isMediaLink } from "./previews.js";
import NetworkForm from "./network-form.js";
import AuthForm from "./auth-form.js";
import RegisterForm from "./register-form.js";
import VerifyForm from "./verify-form.js";
import SettingsForm from "./settings-form.js";
import BufferSettingsForm from "./buffer-settings-form.js";
import SwitcherForm from "./switcher-form.js";
import Composer from "./composer.js";
import ScrollManager from "./scroll-manager.js";
import Dialog from "./dialog.js";
import { html, Component, createRef } from "../lib/index.js";
import { strip as stripANSI } from "../lib/ansi.js";
import { SERVER_BUFFER, BufferType, ReceiptType, ServerStatus, Unread, BufferEventsDisplayMode, State, getServerName, receiptFromMessage, isReceiptBefore, isMessageBeforeReceipt, SettingsContext } from "../state.js";
import commands from "../commands.js";
import { setup as setupKeybindings } from "../keybindings.js";
import * as store from "../store.js";

const baseConfig = {
	server: {},
};

const configPromise = fetch("./config.json")
	.then((resp) => {
		if (resp.ok) {
			return resp.json();
		}
		if (resp.status !== 404) {
			console.error("Failed to fetch config: HTTP error:", resp.status, resp.statusText);
		}
		return {};
	})
	.catch((err) => {
		console.error("Failed to fetch config:", err);
		return {};
	})
	.then((config) => {
		return {
			...baseConfig,
			...config,
		};
	});

const CHATHISTORY_MAX_SIZE = 4000;
// Messages loaded per conversation on a fresh page load; older ones come
// in by scrolling up. Keeps connecting fast with hundreds of channels.
const BACKLOG_PAGE_SIZE = 100;

// "auto" follows the system: Cloud when light, Cloud Ash when dark.
// The plain gamja light/dark themes are gone; old saved values migrate.
const darkScheme = window.matchMedia ? window.matchMedia("(prefers-color-scheme: dark)") : null;
let currentTheme = "auto";
if (darkScheme) {
	darkScheme.addEventListener("change", () => {
		if (currentTheme === "auto") {
			applyTheme("auto");
		}
	});
}

function migrateTheme(theme) {
	if (theme === "light" || theme === "discord") {
		return theme === "light" ? "cloud" : "auto";
	}
	if (theme === "dark") {
		return "cloud-ash";
	}
	return theme || "auto";
}

function applyTheme(theme) {
	let root = document.documentElement;
	theme = migrateTheme(theme);
	currentTheme = theme;
	if (theme === "auto") {
		theme = darkScheme && darkScheme.matches ? "cloud-ash" : "cloud";
	}
	// "cloud-dusk" etc. are the Cloud layout with an IRCCloud colour palette.
	let palette = null;
	if (theme && theme.startsWith("cloud-")) {
		palette = theme.slice("cloud-".length);
		theme = "cloud";
	}
	root.setAttribute("data-theme", theme);
	if (palette) {
		root.setAttribute("data-palette", palette);
	} else {
		root.removeAttribute("data-palette");
	}
}

const FONT_SIZE_MIN = 10;
const FONT_SIZE_MAX = 22;

// Chat text size in px, 10-22; also migrates the old Small/Normal/Large.
function chatFontSize(settings) {
	let size = parseInt(settings.fontSize, 10);
	if (isNaN(size)) {
		size = { small: 12, large: 17 }[settings.textSize] || 14;
	}
	return Math.min(FONT_SIZE_MAX, Math.max(FONT_SIZE_MIN, size));
}

// Display settings live as attributes on <html> so CSS can react without
// re-rendering the (memoized) message list.
// settings: the active conversation's effective settings; global: the
// global ones, for things that aren't per conversation (unread counts in the
// channel list show every conversation, so they use per-item classes).
function applyDisplay(settings, global = settings) {
	let root = document.documentElement;
	let attrs = {
		"data-density": settings.density === "extended" ? "extended" : null,
		"data-square-avatars": settings.avatarShape === "square" ? "" : null,
		"data-timestamps": settings.timestamps === "left" ? null : "right",
		"data-realnames": settings.showRealnames === true ? "" : null,
		"data-flat-members": settings.groupMembers === false ? "" : null,
		"data-proportional": settings.monospace === false ? "" : null,
		"data-no-mode-symbols": settings.modeSymbols === false ? "" : null,
		"data-no-nick-colors": settings.nickColors === false ? "" : null,
		"data-no-mention-colors": settings.mentionColors === false ? "" : null,
		"data-no-composer-nick": settings.composerNick === false ? "" : null,
		"data-no-composer-modes": settings.composerModes === false ? "" : null,
		"data-no-unread-counts": global.unreadCounts === false ? "" : null,
		// "Format messages" is the master switch over each formatting option.
		"data-no-format-code": settings.formatMessages === false || settings.formatCode === false ? "" : null,
		"data-no-format-quotes": settings.formatMessages === false || settings.formatQuotes === false ? "" : null,
		"data-no-format-colors": settings.formatMessages === false || settings.formatColors === false ? "" : null,
	};
	setClock24(global.clock24 !== false);
	root.style.setProperty("--chat-font-size", chatFontSize(settings) + "px");
	for (let [name, value] of Object.entries(attrs)) {
		if (value === null) {
			root.removeAttribute(name);
		} else {
			root.setAttribute(name, value);
		}
	}
}

function isProduction() {
	// NODE_ENV is set by the Parcel build system
	try {
		return process.env.NODE_ENV === "production";
	} catch (_err) {
		return false;
	}
}

function parseQueryString() {
	let query = window.location.search.substring(1);
	let params = {};
	query.split("&").forEach((s) => {
		if (!s) {
			return;
		}
		let pair = s.split("=");
		params[decodeURIComponent(pair[0])] = decodeURIComponent(pair[1] || "");
	});
	return params;
}

function splitHostPort(str) {
	let host = str;
	let port = null;

	// Literal IPv6 addresses contain colons and are enclosed in square brackets
	let i = str.lastIndexOf(":");
	if (i > 0 && !str.endsWith("]")) {
		host = str.slice(0, i);
		port = parseInt(str.slice(i + 1), 10);
	}

	if (host.startsWith("[") && host.endsWith("]")) {
		host = host.slice(1, host.length - 1);
	}

	return { host, port };
}

function fillConnectParams(params) {
	let host = window.location.host || "localhost:8080";
	let proto = "wss:";
	if (window.location.protocol !== "https:") {
		proto = "ws:";
	}
	let path = window.location.pathname || "/";
	if (!window.location.host) {
		path = "/";
	}

	params = { ...params };
	if (!params.url) {
		params.url = proto + "//" + host + path + "socket";
	}
	if (params.url.startsWith("/")) {
		params.url = proto + "//" + host + params.url;
	}
	if (params.url.indexOf("://") < 0) {
		params.url = proto + "//" + params.url;
	}
	if (!params.username) {
		params.username = params.nick;
	}
	if (!params.realname) {
		params.realname = params.nick;
	}
	return params;
}

function showNotification(title, options) {
	if (!window.Notification || Notification.permission !== "granted") {
		return null;
	}

	// This can still fail due to:
	// https://bugs.chromium.org/p/chromium/issues/detail?id=481856
	try {
		return new Notification(title, options);
	} catch (err) {
		console.error("Failed to show notification: ", err);
		return null;
	}
}

function getReceipt(stored, type) {
	if (!stored || !stored.receipts) {
		return null;
	}
	return stored.receipts[ReceiptType.READ];
}

function getLatestReceipt(bufferStore, server, type) {
	let buffers = bufferStore.list(server);
	let last = null;
	for (let buf of buffers) {
		if (buf.name === "*") {
			continue;
		}
		let receipt = getReceipt(buf, type);
		if (isReceiptBefore(last, receipt)) {
			last = receipt;
		}
	}
	return last;
}

function parseWindowHash(loc) {
	if (loc.startsWith("#/")) {
		loc = loc.substring(1);
	}

	let host, entity;
	if (loc.startsWith("//")) {
		loc = loc.substring(2);
		let i = loc.indexOf("/");
		if (i < 0) {
			i = loc.length;
		}
		host = loc.substring(0, i);
		loc = loc.substring(i);
	}
	if (loc.startsWith("/")) {
		loc = loc.substring(1);
	}
	entity = loc;

	return { host, entity };
}

let lastErrorID = 0;

export default class App extends Component {
	state = {
		...State.create(),
		connectParams: {
			url: null,
			pass: null,
			username: null,
			realname: null,
			nick: null,
			saslPlain: null,
			saslExternal: false,
			autoconnect: false,
			autojoin: [],
			ping: 0,
		},
		connectForm: true,
		loading: true,
		dialog: null,
		dialogData: null,
		contextMenu: null,
		search: null, // buffer ID the search bar is open in
		error: null,
		openPanels: {
			bufferList: false,
			memberList: false,
		},
		collapsedNetworks: new Set(),
		call: null,
	};
	debug = !isProduction();
	config = { ...baseConfig };
	clients = new Map();
	endOfHistory = new Map();
	receipts = new Map();
	buffer = createRef();
	composer = createRef();
	searchBar = createRef();
	quietModeQueries = new Map(); // "server channel" → when the modes panel asked
	switchToChannel = null;
	/**
	 * Parsed irc:// URL to automatically open. The user will be prompted for
	 * confirmation for security reasons.
	 */
	autoOpenURL = null;
	/**
	 * Initial focused buffer from window hash.
	 */
	initialRoute = null;
	messageNotifications = new Set();
	baseTitle = null;
	lastFocusPingDate = null;

	constructor(props) {
		super(props);

		this.handleConnectSubmit = this.handleConnectSubmit.bind(this);
		this.handleJoinSubmit = this.handleJoinSubmit.bind(this);
		this.handleConfirmOpenBufferSubmit = this.handleConfirmOpenBufferSubmit.bind(this);
		this.handleBufferListClick = this.handleBufferListClick.bind(this);
		this.handleBufferListClose = this.handleBufferListClose.bind(this);
		this.toggleBufferList = this.toggleBufferList.bind(this);
		this.toggleMemberList = this.toggleMemberList.bind(this);
		this.handleToggleNetworkCollapse = this.handleToggleNetworkCollapse.bind(this);
		this.handleComposerSubmit = this.handleComposerSubmit.bind(this);
		this.handleChannelClick = this.handleChannelClick.bind(this);
		this.handleNickClick = this.handleNickClick.bind(this);
		this.handleContextMenu = this.handleContextMenu.bind(this);
		this.autocomplete = this.autocomplete.bind(this);
		this.handleBufferScrollTop = this.handleBufferScrollTop.bind(this);
		this.dismissDialog = this.dismissDialog.bind(this);
		this.handleAddNetworkClick = this.handleAddNetworkClick.bind(this);
		this.handleNetworkSubmit = this.handleNetworkSubmit.bind(this);
		this.handleNetworkRemove = this.handleNetworkRemove.bind(this);
		this.showError = this.showError.bind(this);
		this.handleDismissError = this.handleDismissError.bind(this);
		this.handleAuthSubmit = this.handleAuthSubmit.bind(this);
		this.handleRegisterSubmit = this.handleRegisterSubmit.bind(this);
		this.handleVerifyClick = this.handleVerifyClick.bind(this);
		this.handleVerifySubmit = this.handleVerifySubmit.bind(this);
		this.handleOpenSettingsClick = this.handleOpenSettingsClick.bind(this);
		this.handleSettingsChange = this.handleSettingsChange.bind(this);
		this.handleThemeSwitcherChange = this.handleThemeSwitcherChange.bind(this);
		this.handleSettingsDisconnect = this.handleSettingsDisconnect.bind(this);
		this.handleSwitchSubmit = this.handleSwitchSubmit.bind(this);
		this.handleWindowFocus = this.handleWindowFocus.bind(this);
		this.handleBeforeUnload = this.handleBeforeUnload.bind(this);
		this.handleMemberAction = this.handleMemberAction.bind(this);
		this.removeIgnore = this.removeIgnore.bind(this);
		this.handleWindowHashChange = this.handleWindowHashChange.bind(this);

		// Effective settings = built-in defaults < config.json "settings"
		// (applied in handleConfig) < what the user changed. Only the user's
		// differences from the defaults are stored, so the network's
		// defaults keep applying to everything the user never touched.
		this.defaultSettings = { ...this.state.settings };
		this.state.settings = {
			...this.state.settings,
			...store.settings.load(),
		};
		this.state.settings.theme = migrateTheme(this.state.settings.theme);
		this.state.ignores = store.ignores.load() || [];
		this.state.collapsedNetworks = new Set(store.collapsedNetworks.load() || []);
		this.state.bufferSettings = store.bufferSettings.load();
		if (!this.state.bufferSettings) {
			// Migrate the old per-conversation Notify levels.
			let levels = store.notifyLevels.load() || {};
			let map = { all: { notifyAll: true }, mute: { muteAll: true }, mentions: { notifyAll: false } };
			this.state.bufferSettings = {};
			for (let [key, level] of Object.entries(levels)) {
				if (map[level]) {
					this.state.bufferSettings[key] = map[level];
				}
			}
			store.bufferSettings.put(this.state.bufferSettings);
			store.notifyLevels.put(null);
		}
		// Who is typing where (IRCv3 +typing): { "<serverID>/<buffer>": { nick: expiresAt } }
		this.state.typing = {};
		applyTheme(this.state.settings.theme);
		applyDisplay(this.state.settings);

		this.bufferStore = new store.Buffer();

		configPromise.then((config) => {
			this.handleConfig(config);
			return config;
		});
	}

	/**
	 * Handle configuration data and populate the connection parameters.
	 *
	 * The priority order is:
	 *
	 * - URL params
	 * - Saved parameters in local storage
	 * - Configuration data (fetched from the config.json file)
	 * - Default server URL constructed from the current URL location (this is
	 *   done in fillConnectParams)
	 */
	async handleConfig(config) {
		initLanguage(config.language);
		if (config.settings && typeof config.settings === "object") {
			this.defaultSettings = { ...this.defaultSettings, ...config.settings };
			let settings = { ...this.defaultSettings, ...(store.settings.load() || {}) };
			settings.theme = migrateTheme(settings.theme);
			this.setState({ settings });
			applyTheme(settings.theme);
			applyDisplay(settings);
			this.lastDisplay = null;
		}

		let connectParams = { ...this.state.connectParams };

		if (typeof config.server.url === "string") {
			connectParams.url = config.server.url;
		}
		if (Array.isArray(config.server.autojoin)) {
			connectParams.autojoin = config.server.autojoin;
		} else if (typeof config.server.autojoin === "string") {
			connectParams.autojoin = [config.server.autojoin];
		}
		if (typeof config.server.nick === "string") {
			connectParams.nick = config.server.nick;
		}
		// Fixed ident/realname (e.g. "webchat"), handy for *!webchat@host bans.
		if (typeof config.server.username === "string") {
			connectParams.username = config.server.username;
		}
		if (typeof config.server.realname === "string") {
			connectParams.realname = config.server.realname;
		}
		if (typeof config.server.autoconnect === "boolean") {
			connectParams.autoconnect = config.server.autoconnect;
		}
		if (config.server.auth === "external") {
			connectParams.saslExternal = true;
		}
		if (typeof config.server.ping === "number") {
			connectParams.ping = config.server.ping;
		}

		if (connectParams.autoconnect && config.server.auth === "mandatory") {
			console.error("Error in config.json: cannot set server.autoconnect = true and server.auth = \"mandatory\"");
			connectParams.autoconnect = false;
		}
		if (config.server.auth === "oauth2" && (!config.oauth2 || !config.oauth2.url || !config.oauth2.client_id)) {
			console.error("Error in config.json: server.auth = \"oauth2\" requires oauth2 settings");
			config.server.auth = null;
		}

		let autoconnect = store.autoconnect.load();
		if (autoconnect) {
			connectParams = {
				...connectParams,
				...autoconnect,
				autoconnect: true,
				autojoin: [], // handled by store.Buffer
			};
		}

		let autojoin = [];

		let queryParams = parseQueryString();
		// Don't allow to silently override the server URL if there's one in
		// config.json, because this has security implications. But still allow
		// setting server to an empty string to reveal the server field in the
		// connect form.
		if (typeof queryParams.server === "string" && (!connectParams.url || !queryParams.server)) {
			connectParams.url = queryParams.server;

			// When using a custom server, some configuration options don't
			// make sense anymore.
			config.server.auth = null;
		}
		if (typeof queryParams.nick === "string") {
			connectParams.nick = queryParams.nick;
		}
		if (typeof queryParams.channels === "string") {
			autojoin = queryParams.channels.split(",");
		}
		if (typeof queryParams.open === "string") {
			this.autoOpenURL = irc.parseURL(queryParams.open);
		}
		if (queryParams.debug === "1") {
			this.debug = true;
		} else if (queryParams.debug === "0") {
			this.debug = false;
		}

		if (window.location.hash) {
			if (window.location.hash.startsWith("#/")) {
				this.initialRoute = parseWindowHash(window.location.hash);
			} else {
				autojoin = window.location.hash.split(",");
			}
		}

		this.config = config;
		applyBranding(config.branding);
		if (config.upload && typeof config.upload.url === "string") {
			// filesUrl: where uploaded files are served when that differs
			// from the upload endpoint (bundled filehost: /upload vs /f/)
			setUploadHost(config.upload.filesUrl || config.upload.url);
		}
		setAvatarConfig(config.avatars);
		this.baseTitle = document.title;

		if (!connectParams.nick && connectParams.autoconnect) {
			connectParams.nick = "user-*";
		}
		if (connectParams.nick && connectParams.nick.includes("*")) {
			let placeholder = Math.random().toString(36).substr(2, 7);
			connectParams.nick = connectParams.nick.replace("*", placeholder);
		}
		if (connectParams.nick && connectParams.nick.includes("?")) {
			// TheLounge-style guest nicks: "PTirc-????" -> "PTirc-6683"
			connectParams.nick = connectParams.nick.replace(/\?/g, () => String(Math.floor(Math.random() * 10)));
		}

		if (config.server.auth === "oauth2" && !connectParams.saslOauthBearer) {
			if (queryParams.error) {
				console.error("OAuth 2.0 authorization failed: ", queryParams.error);
				this.showError("Authentication failed: " + (queryParams.error_description || queryParams.error));
				return;
			}

			if (!queryParams.code) {
				this.redirectOauth2Authorize();
				return;
			}

			// Strip code from query params, to prevent page refreshes from
			// trying to exchange the code again
			let url = new URL(window.location.toString());
			url.searchParams.delete("code");
			url.searchParams.delete("state");
			window.history.replaceState(null, "", url.toString());

			let saslOauthBearer;
			try {
				saslOauthBearer = await this.exchangeOauth2Code(queryParams.code);
			} catch (err) {
				this.showError(err);
				return;
			}

			connectParams.saslOauthBearer = saslOauthBearer;

			if (saslOauthBearer.username && !connectParams.nick) {
				connectParams.nick = saslOauthBearer.username;
			}
		}

		if (autojoin.length > 0) {
			if (connectParams.autoconnect) {
				// Ask the user whether they want to join that new channel.
				// TODO: support multiple channels here
				this.autoOpenURL = { host: "", entity: autojoin[0] };
			} else {
				connectParams.autojoin = autojoin;
			}
		}

		this.setState({ loading: false, connectParams });

		if (connectParams.autoconnect) {
			this.setState({ connectForm: false });
			this.connect(connectParams);
		}
	}

	async redirectOauth2Authorize() {
		let serverMetadata;
		try {
			serverMetadata = await oauth2.fetchServerMetadata(this.config.oauth2.url);
		} catch (err) {
			console.error("Failed to fetch OAuth 2.0 server metadata:", err);
			this.showError("Failed to fetch OAuth 2.0 server metadata");
			return;
		}

		oauth2.redirectAuthorize({
			serverMetadata,
			clientId: this.config.oauth2.client_id,
			redirectUri: window.location.toString(),
			scope: this.config.oauth2.scope,
		});
	}

	async exchangeOauth2Code(code) {
		let serverMetadata = await oauth2.fetchServerMetadata(this.config.oauth2.url);

		let redirectUri = new URL(window.location.toString());
		redirectUri.searchParams.delete("code");
		redirectUri.searchParams.delete("state");

		let data = await oauth2.exchangeCode({
			serverMetadata,
			redirectUri: redirectUri.toString(),
			code,
			clientId: this.config.oauth2.client_id,
			clientSecret: this.config.oauth2.client_secret,
		});

		// TODO: handle expires_in/refresh_token
		let token = data.access_token;

		let username = null;
		if (serverMetadata.introspection_endpoint) {
			try {
				let data = await oauth2.introspectToken({
					serverMetadata,
					token,
					clientId: this.config.oauth2.client_id,
					clientSecret: this.config.oauth2.client_secret,
				});
				username = data.username;
				if (!username) {
					console.warn("Username missing from OAuth 2.0 token introspection response");
				}
			} catch (err) {
				console.warn("Failed to introspect OAuth 2.0 token:", err);
			}
		}

		return { token, username };
	}

	showError(err) {
		console.error("App error: ", err);

		let text;
		if (err instanceof Error) {
			let l = [];
			while (err) {
				l.push(err.message);
				err = err.cause;
			}
			text = l.join(": ");
		} else {
			text = String(err);
		}
		this.setState({ error: text });
		lastErrorID++;
		return lastErrorID;
	}

	dismissError(id) {
		if (id && id !== lastErrorID) {
			return;
		}
		this.setState({ error: null });
	}

	handleDismissError(event) {
		event.preventDefault();
		this.dismissError();
	}

	setServerState(id, updater, callback) {
		this.setState((state) => {
			return State.updateServer(state, id, updater);
		}, callback);
	}

	setBufferState(id, updater, callback) {
		this.setState((state) => {
			return State.updateBuffer(state, id, updater);
		}, callback);
	}

	syncBufferUnread(serverID, name) {
		let client = this.clients.get(serverID);

		let stored = this.bufferStore.get({ name, server: client.params });
		if (client.caps.enabled.has("draft/chathistory") && stored) {
			this.setBufferState({ server: serverID, name }, { unread: stored.unread }, () => {
				this.updateDocumentTitle();
			});
		}

		this.bufferStore.put({
			name,
			server: client.params,
			closed: false,
		});
	}

	createBuffer(serverID, name) {
		let client = this.clients.get(serverID);
		let id = null;
		let isNew = false;
		this.setState((state) => {
			let updated;
			[id, updated] = State.createBuffer(state, name, serverID, client);
			isNew = Boolean(updated);
			return updated;
		});
		if (isNew) {
			this.syncBufferUnread(serverID, name);
		}
		return id;
	}

	sendReadReceipt(client, storedBuffer) {
		if (!client.supportsReadMarker()) {
			return;
		}
		let readReceipt = storedBuffer.receipts[ReceiptType.READ];
		if (storedBuffer.name === "*" || !readReceipt) {
			return;
		}
		client.setReadMarker(storedBuffer.name, readReceipt.time);
	}

	switchBuffer(id) {
		let buf, isInitialSwitch;
		this.setState((state) => {
			buf = State.getBuffer(state, id);
			if (!buf) {
				return;
			}

			let client = this.clients.get(buf.server);
			let stored = this.bufferStore.get({ name: buf.name, server: client.params });
			let prevReadReceipt = getReceipt(stored, ReceiptType.READ);
			let update = State.updateBuffer(state, buf.id, { prevReadReceipt });

			isInitialSwitch = !state.activeBuffer;

			return { activeBuffer: buf.id, ...update };
		}, () => {
			if (!buf) {
				return;
			}

			if (this.buffer.current) {
				this.buffer.current.focus();
			}

			let server = this.state.servers.get(buf.server);
			if (buf.type === BufferType.NICK && !server.users.has(buf.name)) {
				this.whoUserBuffer(buf.name, buf.server);
			}

			if (buf.type === BufferType.CHANNEL && !buf.hasInitialWho) {
				this.whoChannelBuffer(buf.name, buf.server);
			}

			if (!(isInitialSwitch && this.initialRoute)) {
				// If this is the first switch and the hash is already
				// populated, don't overwrite it - leave time for the client to
				// connect and find the appropriate buffer.
				this.updateWindowHash();
			}
			this.updateDocumentTitle();
		});

		// TODO: only mark as read if user scrolled at the bottom
		this.markBufferAsRead(id);
	}

	markBufferAsRead(id) {
		let buf;
		this.setState((state) => {
			buf = State.getBuffer(state, id);
			if (!buf) {
				return;
			}
			return State.updateBuffer(state, buf.id, { unread: Unread.NONE, unreadCount: 0 });
		}, () => {
			if (!buf) {
				return;
			}

			let client = this.clients.get(buf.server);

			for (let notif of this.messageNotifications) {
				if (client.cm(notif.data.bufferName) === client.cm(buf.name)) {
					notif.close();
				}
			}

			if (buf.messages.length > 0) {
				let lastMsg = buf.messages[buf.messages.length - 1];
				let stored = {
					name: buf.name,
					server: client.params,
					unread: Unread.NONE,
					receipts: { [ReceiptType.READ]: receiptFromMessage(lastMsg) },
				};
				if (this.bufferStore.put(stored)) {
					this.sendReadReceipt(client, stored);
				}
			}

			this.updateDocumentTitle();
		});
	}

	updateDocumentTitle() {
		let buf = State.getBuffer(this.state, this.state.activeBuffer);
		let server;
		if (buf) {
			server = this.state.servers.get(buf.server);
		}
		let bouncerNetwork;
		if (server.bouncerNetID) {
			bouncerNetwork = this.state.bouncerNetworks.get(server.bouncerNetID);
		}

		let numUnread = 0;
		for (let buffer of this.state.buffers.values()) {
			if (Unread.compare(buffer.unread, Unread.HIGHLIGHT) >= 0) {
				numUnread++;
			}
		}

		let parts = [];
		if (buf && buf.type !== BufferType.SERVER) {
			parts.push(buf.name);
		}
		if (bouncerNetwork) {
			parts.push(getServerName(server, bouncerNetwork));
		}
		parts.push(this.baseTitle);

		let title = "";
		if (numUnread > 0) {
			title = `(${numUnread}) `;
		}
		title += parts.join(" · ");

		document.title = title;
	}

	computeWindowHash() {
		let buf = State.getBuffer(this.state, this.state.activeBuffer);
		let server;
		if (buf) {
			server = this.state.servers.get(buf.server);
		}
		let bouncerNetwork;
		if (server.bouncerNetID) {
			bouncerNetwork = this.state.bouncerNetworks.get(server.bouncerNetID);
		}

		/* Syntax is one of:
		 *
		 *   #/                  server buffer without hostname
		 *   #/<entity>          buffer without hostname
		 *   #//<host>           server buffer with hostname
		 *   #//[host]/<entity>  buffer with hostname
		 */

		let loc = "#";
		if (bouncerNetwork) {
			loc += "//" + bouncerNetwork.host;
		}
		if (buf) {
			if (!bouncerNetwork && buf.name.startsWith("/")) {
				loc += "//"; // for disambiguation
			}
			if (buf.type === BufferType.SERVER) {
				if (loc === "#") {
					loc += "/";
				}
			} else {
				loc += "/" + buf.name;
			}
		}

		return loc;
	}

	updateWindowHash() {
		window.location = this.computeWindowHash();
	}

	// --- Typing indicators (IRCv3 +typing client tag) ---
	// Others' typing is only shown while we share ours (see Composer).

	typingKey(serverID, bufName) {
		return serverID + "/" + bufName.toLowerCase();
	}

	setTyping(serverID, bufName, nick, expiresAt) {
		this.setState((state) => {
			let key = this.typingKey(serverID, bufName);
			let entry = { ...(state.typing[key] || {}) };
			if (expiresAt) {
				entry[nick] = expiresAt;
			} else if (entry[nick]) {
				delete entry[nick];
			} else {
				return null;
			}
			return { typing: { ...state.typing, [key]: entry } };
		});
	}

	pruneTyping() {
		let now = Date.now();
		let changed = false;
		let typing = {};
		for (let [key, entry] of Object.entries(this.state.typing)) {
			let kept = {};
			for (let [nick, expiresAt] of Object.entries(entry)) {
				if (expiresAt > now) {
					kept[nick] = expiresAt;
				} else {
					changed = true;
				}
			}
			typing[key] = kept;
		}
		if (changed) {
			this.setState({ typing });
		}
	}

	handleTypingMessage(serverID, msg) {
		let client = this.clients.get(serverID);
		let state = msg.tags["+typing"];
		if (!state || !msg.prefix || client.isMyNick(msg.prefix.name)) {
			return;
		}
		let target = msg.params[0];
		let bufName = client.isMyNick(target) ? msg.prefix.name : target;
		// "active" lasts 6 s without a refresh; "paused" and "done" clear it.
		this.setTyping(serverID, bufName, msg.prefix.name, state === "active" ? Date.now() + 6000 : null);
	}

	sendTyping(state) {
		let buf = this.state.buffers.get(this.state.activeBuffer);
		if (!buf || buf.type === BufferType.SERVER || this.effectiveSettings(buf.server, buf.name).shareTyping === false) {
			return;
		}
		let client = this.clients.get(buf.server);
		if (!client || !client.caps.enabled.has("message-tags")) {
			return;
		}
		client.send({ tags: { "+typing": state }, command: "TAGMSG", params: [buf.name] });
	}

	activeTypingNicks() {
		let buf = this.state.buffers.get(this.state.activeBuffer);
		if (!buf || this.effectiveSettings(buf.server, buf.name).shareTyping === false) {
			return [];
		}
		let entry = this.state.typing[this.typingKey(buf.server, buf.name)] || {};
		let now = Date.now();
		return Object.keys(entry).filter((nick) => entry[nick] > now);
	}

	// Per-buffer notification level: "mentions" (default), "all" or "mute".
	// Keyed by network (bouncer network ID, else server name) and buffer
	// name, so it survives reloads and reconnects.
	notifyKey(serverID, bufName) {
		let server = this.state.servers.get(serverID);
		let net = (server && (server.bouncerNetID || server.name)) || String(serverID);
		return net + "/" + bufName.toLowerCase();
	}

	// Settings for one conversation: the global settings with that
	// conversation's "Display options" overrides on top.
	effectiveSettings(serverID, bufName) {
		let overrides = bufName ? this.state.bufferSettings[this.notifyKey(serverID, bufName)] : null;
		return overrides ? { ...this.state.settings, ...overrides } : this.state.settings;
	}

	activeSettings() {
		let buf = this.state.buffers.get(this.state.activeBuffer);
		return buf ? this.effectiveSettings(buf.server, buf.name) : this.state.settings;
	}

	setBufferSettings(serverID, bufName, overrides) {
		let bufferSettings = { ...this.state.bufferSettings };
		let key = this.notifyKey(serverID, bufName);
		if (overrides && Object.keys(overrides).length > 0) {
			bufferSettings[key] = overrides;
		} else {
			delete bufferSettings[key];
		}
		store.bufferSettings.put(bufferSettings);
		this.setState({ bufferSettings });
	}

	// "mentions", "all" or "mute", from the conversation's effective settings.
	getNotifyLevel(serverID, bufName) {
		let settings = this.effectiveSettings(serverID, bufName);
		if (settings.muteAll === true) {
			return "mute";
		}
		return settings.notifyAll === true ? "all" : "mentions";
	}

	// Extra highlight words from Settings (comma or space separated),
	// matched like our nick: whole words, case-insensitive.
	isHighlightWord(client, msg) {
		let words = (this.state.settings.highlightWords || "").split(/[\s,]+/).filter(Boolean);
		if (words.length === 0 || (msg.prefix && client.isMyNick(msg.prefix.name))) {
			return false;
		}
		return words.some((word) => irc.isHighlight(msg, word, client.cm));
	}

	prepareChatMessage(serverID, msg) {
		// Treat server-wide broadcasts as highlights. They're sent by server
		// operators and can contain important information.
		if (msg.isHighlight === undefined) {
			let client = this.clients.get(serverID);
			msg.isHighlight = irc.isHighlight(msg, client.nick, client.cm)
				|| this.isHighlightWord(client, msg)
				|| irc.isServerBroadcast(msg);
		}

		if (!msg.tags) {
			// Can happen for outgoing messages for instance
			msg.tags = {};
		}
		if (!msg.tags.time) {
			msg.tags.time = irc.formatDate(new Date());
		}
	}

	handleChatMessage(serverID, bufName, msg) {
		let client = this.clients.get(serverID);

		this.prepareChatMessage(serverID, msg);

		let stored = this.bufferStore.get({ name: bufName, server: client.params });
		let deliveryReceipt = getReceipt(stored, ReceiptType.DELIVERED);
		let readReceipt = getReceipt(stored, ReceiptType.READ);
		let isDelivered = isMessageBeforeReceipt(msg, deliveryReceipt);
		let isRead = isMessageBeforeReceipt(msg, readReceipt);

		if (client.isMyNick(msg.prefix.name)) {
			isRead = true;
		}

		let msgUnread = Unread.NONE;
		if ((msg.command === "PRIVMSG" || msg.command === "NOTICE") && !isRead) {
			let target = msg.params[0];
			let text = msg.params[1];

			let kind;
			if (msg.isHighlight) {
				msgUnread = Unread.HIGHLIGHT;
				kind = "highlight";
			} else if (client.isMyNick(target)) {
				msgUnread = Unread.HIGHLIGHT;
				kind = "private message";
			} else {
				msgUnread = Unread.MESSAGE;
			}

			let notifyLevel = this.getNotifyLevel(serverID, bufName);
			let notify = msgUnread === Unread.HIGHLIGHT
				|| (notifyLevel === "all" && msgUnread === Unread.MESSAGE);
			if (notifyLevel === "mute") {
				notify = false;
			}
			if (!kind) {
				kind = "message";
			}
			if (notify && !isDelivered && !irc.parseCTCP(msg)) {
				let title;
				let isChan = client.isChannel(bufName);
				if (kind === "highlight") {
					title = isChan ? t("New highlight from {nick} in {channel}", { nick: msg.prefix.name, channel: bufName }) : t("New highlight from {nick}", { nick: msg.prefix.name });
				} else if (kind === "private message") {
					title = t("New private message from {nick}", { nick: msg.prefix.name });
				} else {
					title = isChan ? t("New message from {nick} in {channel}", { nick: msg.prefix.name, channel: bufName }) : t("New message from {nick}", { nick: msg.prefix.name });
				}
				let notif = showNotification(title, {
					body: stripANSI(text),
					requireInteraction: true,
					tag: "msg,server=" + serverID + ",from=" + msg.prefix.name + ",to=" + bufName,
					data: { bufferName: bufName, message: msg },
				});
				if (notif) {
					notif.addEventListener("click", () => {
						// TODO: scroll to message
						this.switchBuffer({ server: serverID, name: bufName });
					});
					notif.addEventListener("close", () => {
						this.messageNotifications.delete(notif);
					});
					this.messageNotifications.add(notif);
				}
			}
		}
		if (msg.command === "INVITE" && client.isMyNick(msg.params[0])) {
			msgUnread = Unread.HIGHLIGHT;

			let channel = msg.params[1];
			let notif = new Notification(t("Invitation to {channel}", { channel }), {
				body: t("{nick} has invited you to {channel}", { nick: msg.prefix.name, channel }),
				requireInteraction: true,
				tag: "invite,server=" + serverID + ",from=" + msg.prefix.name + ",channel=" + channel,
				actions: [{
					action: "accept",
					title: t("Accept"),
				}],
			});
			if (notif) {
				notif.addEventListener("click", (event) => {
					if (event.action === "accept") {
						let stored = {
							name: bufName,
							server: client.params,
							receipts: { [ReceiptType.READ]: receiptFromMessage(msg) },
						};
						if (this.bufferStore.put(stored)) {
							this.sendReadReceipt(client, stored);
						}
						this.open(channel, serverID);
					} else {
						// TODO: scroll to message
						this.switchBuffer({ server: serverID, name: bufName });
					}
				});
			}
		}

		if (msg.command !== "PART" && msg.command !== "QUIT" && msg.command !== irc.RPL_MONONLINE && msg.command !== irc.RPL_MONOFFLINE) {
			this.createBuffer(serverID, bufName);
		}

		let bufID = { server: serverID, name: bufName };
		this.setState((state) => State.addMessage(state, msg, bufID));
		this.setBufferState(bufID, (buf) => {
			// TODO: set unread if scrolled up
			let unread = buf.unread;
			let unreadCount = buf.unreadCount;
			let prevReadReceipt = buf.prevReadReceipt;
			let receipts = { [ReceiptType.DELIVERED]: receiptFromMessage(msg) };

			if (this.state.activeBuffer !== buf.id || !document.hasFocus()) {
				unread = Unread.union(unread, msgUnread);
				if (msgUnread !== Unread.NONE) {
					unreadCount++;
				}
			} else {
				receipts[ReceiptType.READ] = receiptFromMessage(msg);
			}

			// Don't show unread marker for my own messages
			if (client.isMyNick(msg.prefix.name) && !isMessageBeforeReceipt(msg, prevReadReceipt)) {
				prevReadReceipt = receiptFromMessage(msg);
			}

			let stored = {
				name: buf.name,
				server: client.params,
				unread,
				receipts,
			};
			if (this.bufferStore.put(stored)) {
				this.sendReadReceipt(client, stored);
			}
			return { unread, unreadCount, prevReadReceipt };
		}, () => {
			if (msgUnread === Unread.HIGHLIGHT) {
				this.updateDocumentTitle();
			}
		});
	}

	connect(params) {
		// Merge our previous connection params so that config options such as
		// the ping interval are applied
		params = {
			...this.state.connectParams,
			...params,
		};

		let serverID = null;
		this.setState((state) => {
			let update;
			[serverID, update] = State.createServer(state);
			return update;
		});
		this.setState({ connectParams: params });

		let client = new Client({
			...fillConnectParams(params),
			eventPlayback: this.state.settings.bufferEvents !== BufferEventsDisplayMode.HIDE,
		});
		client.debug = this.debug;

		this.clients.set(serverID, client);
		this.setServerState(serverID, { status: client.status });

		let errorID = null;

		client.addEventListener("status", () => {
			this.setServerState(serverID, { status: client.status });
			switch (client.status) {
			case Client.Status.DISCONNECTED:
				this.setServerState(serverID, { account: null });
				this.setState((state) => {
					let buffers = new Map(state.buffers);
					state.buffers.forEach((buf) => {
						if (buf.server !== serverID) {
							return;
						}
						buffers.set(buf.id, { ...buf, joined: false });
					});
					return { buffers };
				});
				break;
			case Client.Status.REGISTERED:
				this.setState({ connectForm: false });
				if (errorID) {
					this.dismissError(errorID);
				}
				break;
			}
		});

		client.addEventListener("message", (event) => {
			this.handleMessage(serverID, event.detail.message);
		});

		client.addEventListener("error", (event) => {
			errorID = this.showError(event.detail);
		});

		this.createBuffer(serverID, SERVER_BUFFER);
		if (!this.state.activeBuffer) {
			this.switchBuffer({ server: serverID, name: SERVER_BUFFER });
		}

		if (params.autojoin.length > 0) {
			this.switchToChannel = params.autojoin[0];
		}
	}

	disconnect(serverID) {
		if (!serverID) {
			serverID = State.getActiveServerID(this.state);
		}

		let client = this.clients.get(serverID);
		if (client) {
			this.clients.delete(serverID);
			client.disconnect();
		}
	}

	reconnect(serverID) {
		if (!serverID) {
			serverID = State.getActiveServerID(this.state);
		}

		let client = this.clients.get(serverID);
		if (client) {
			client.reconnect();
		}
	}

	serverFromBouncerNetwork(bouncerNetworkID) {
		for (let [id, client] of this.clients) {
			if (client.params.bouncerNetwork === bouncerNetworkID) {
				return id;
			}
		}
		return null;
	}

	routeMessage(serverID, msg) {
		let client = this.clients.get(serverID);
		let chatHistoryBatch = irc.findBatchByType(msg, "chathistory");

		// Reply triggered by some command sent by us, not worth displaying to
		// the user
		if (msg.internal) {
			return [];
		}

		let target, channel, affectedBuffers;
		switch (msg.command) {
		case "MODE":
			target = msg.params[0];
			if (client.isChannel(target)) {
				return [target];
			}
			return [SERVER_BUFFER];
		case "NOTICE":
		case "PRIVMSG":
			target = msg.params[0];
			if (client.isMyNick(target)) {
				if (client.cm(msg.prefix.name) === client.cm(client.serverPrefix.name)) {
					target = SERVER_BUFFER;
				} else {
					let context = msg.tags["+draft/channel-context"];
					if (context && client.isChannel(context) && State.getBuffer(this.state, { server: serverID, name: context })) {
						target = context;
					} else {
						target = msg.prefix.name;
					}
				}
			}

			let allowedPrefixes = client.isupport.statusMsg();
			if (allowedPrefixes) {
				let parts = irc.parseTargetPrefix(target, allowedPrefixes);
				if (client.isChannel(parts.name)) {
					target = parts.name;
				}
			}

			// Don't open a new buffer if this is just a NOTICE or a garbage
			// CTCP message
			let openNewBuffer = true;
			if (msg.command !== "PRIVMSG") {
				openNewBuffer = false;
			} else {
				let ctcp = irc.parseCTCP(msg);
				if (ctcp && ctcp.command !== "ACTION") {
					openNewBuffer = false;
				}
			}
			if (!openNewBuffer && !State.getBuffer(this.state, { server: serverID, name: target })) {
				target = SERVER_BUFFER;
			}

			return [target];
		case "JOIN":
			// Our own join is shown too (TheLounge/KiwiIRC style)
			return [msg.params[0]];
		case "PART":
			channel = msg.params[0];
			return [channel];
		case "KICK":
			channel = msg.params[0];
			return [channel];
		case "QUIT":
			affectedBuffers = [];
			if (chatHistoryBatch) {
				affectedBuffers.push(chatHistoryBatch.params[0]);
			} else {
				this.state.buffers.forEach((buf) => {
					if (buf.server !== serverID) {
						return;
					}
					if (!buf.members.has(msg.prefix.name)) {
						return;
					}
					affectedBuffers.push(buf.name);
				});
			}
			return affectedBuffers;
		case "NICK":
			let newNick = msg.params[0];

			affectedBuffers = [];
			if (chatHistoryBatch) {
				affectedBuffers.push(chatHistoryBatch.params[0]);
			} else {
				this.state.buffers.forEach((buf) => {
					if (buf.server !== serverID) {
						return;
					}
					if (!buf.members.has(msg.prefix.name)) {
						return;
					}
					affectedBuffers.push(buf.name);
				});
				if (client.isMyNick(newNick)) {
					affectedBuffers.push(SERVER_BUFFER);
				}
			}
			return affectedBuffers;
		case "TOPIC":
			channel = msg.params[0];
			return [channel];
		case "INVITE":
			channel = msg.params[1];

			// TODO: find a more reliable way to do this
			let bufName = channel;
			if (!State.getBuffer(this.state, { server: serverID, name: channel })) {
				bufName = SERVER_BUFFER;
			}

			return [bufName];
		case irc.RPL_CHANNELMODEIS:
		case irc.RPL_CREATIONTIME:
			// asked by the modes panel: it shows them, the log needn't
			// (for 10 s, in case a server never sends the 329 that ends it)
			let quietKey = serverID + " " + msg.params[1].toLowerCase();
			if (Date.now() - (this.quietModeQueries.get(quietKey) || 0) < 10000) {
				if (msg.command === irc.RPL_CREATIONTIME) {
					this.quietModeQueries.delete(quietKey);
				}
				return [];
			}
			channel = msg.params[1];
			return [channel];
		case irc.RPL_INVITELIST:
		case irc.RPL_ENDOFINVITELIST:
		case irc.RPL_EXCEPTLIST:
		case irc.RPL_ENDOFEXCEPTLIST:
		case irc.RPL_BANLIST:
		case irc.RPL_ENDOFBANLIST:
		case irc.RPL_QUIETLIST:
		case irc.RPL_ENDOFQUIETLIST:
			channel = msg.params[1];
			return [channel];
		case irc.RPL_INVITING:
			channel = msg.params[2];
			return [channel];
		case irc.RPL_MONONLINE:
		case irc.RPL_MONOFFLINE:
			let targets = msg.params[1].split(",");
			affectedBuffers = [];
			for (let target of targets) {
				let prefix = irc.parsePrefix(target);
				affectedBuffers.push(prefix.name);
			}
			return affectedBuffers;
		case irc.RPL_YOURHOST:
		case irc.RPL_MYINFO:
		case irc.RPL_ISUPPORT:
		case irc.RPL_ENDOFMOTD:
		case irc.ERR_NOMOTD:
			return [];
		case irc.RPL_AWAY:
			// Shown as part of a WHOIS, otherwise only tracked as state
			return client.pendingLists.has("WHOIS " + msg.params[1]) ? [SERVER_BUFFER] : [];
		case irc.RPL_NOTOPIC:
		case irc.RPL_TOPIC:
		case irc.RPL_TOPICWHOTIME:
			// Topic on join (or /topic) in the channel's message area
			if (State.getBuffer(this.state, { server: serverID, name: msg.params[1] })) {
				return [msg.params[1]];
			}
			return [];
		case irc.RPL_NAMREPLY:
		case irc.RPL_ENDOFNAMES:
		case irc.RPL_SASLSUCCESS:
		case irc.RPL_CHANNEL_URL:
			return [];
		case irc.RPL_WHOREPLY:
		case irc.RPL_WHOSPCRPL:
			return client.userWhoPending > 0 ? [SERVER_BUFFER] : [];
		case irc.RPL_ENDOFWHO:
			if (client.userWhoPending > 0) {
				client.userWhoPending--;
				return [SERVER_BUFFER];
			}
			return [];
		case "AWAY":
		case "SETNAME":
		case "CHGHOST":
		case "ACCOUNT":
		case "CAP":
		case "AUTHENTICATE":
		case "PING":
		case "PONG":
		case "BATCH":
		case "TAGMSG":
		case "CHATHISTORY":
		case "ACK":
		case "BOUNCER":
		case "MARKREAD":
		case "REDACT":
			// Ignore these
			return [];
		case "EXTJWT": // token for avatar uploads
		case "METADATA":
		case "760": // RPL_WHOISKEYVALUE
		case "761": // RPL_KEYVALUE
		case "762": // RPL_METADATAEND
		case "770": // RPL_METADATASUBOK
		case "771": // RPL_METADATAUNSUBOK
		case "772": // RPL_METADATASUBS
		case "766": // ERR_NOMATCHINGKEY
		case "768": // ERR_KEYNOTSET (our GET avatar when there's none)
		case "774": // ERR_METADATASYNCLATER (retried by itself)
			// The webchat's own requests stay quiet; ones typed with /quote
			// show in the server buffer.
			return client.showRawRepliesUntil > Date.now() ? [SERVER_BUFFER] : [];
		default: {
			// Numerics about a channel/nick we have open go there, so an
			// error shows where the user typed.
			let target = /^\d{3}$/.test(msg.command) ? numericTarget(msg) : null;
			if (target && State.getBuffer(this.state, { server: serverID, name: target })) {
				return [target];
			}
			return [SERVER_BUFFER];
		}
		}
	}

	handleMessage(serverID, msg) {
		let client = this.clients.get(serverID);

		if (irc.findBatchByType(msg, "chathistory")) {
			return; // Handled by the caller
		}

		if (this.isIgnoredMessage(client, msg)) {
			return;
		}

		let destBuffers = this.routeMessage(serverID, msg);

		this.setState((state) => State.handleMessage(state, msg, serverID, client));

		if (msg.command === "TAGMSG") {
			this.handleTypingMessage(serverID, msg);
		} else if ((msg.command === "PRIVMSG" || msg.command === "NOTICE") && msg.prefix) {
			// A message ends that nick's typing in that conversation.
			let target = msg.params[0];
			let bufName = client.isMyNick(target) ? msg.prefix.name : target;
			let entry = this.state.typing[this.typingKey(serverID, bufName)];
			if (entry && entry[msg.prefix.name]) {
				this.setTyping(serverID, bufName, msg.prefix.name, null);
			}
		}

		let target, channel;
		switch (msg.command) {
		case irc.RPL_WELCOME:
			this.fetchBacklog(serverID);
			// Avatars of people we share channels with arrive as METADATA
			// notifications once subscribed (ircv3 draft/metadata).
			if (client.caps.enabled.has("draft/metadata")) {
				client.send({ command: "METADATA", params: ["*", "SUB", "avatar"] });
				this.restoreOwnAvatar(serverID);
			}
			break;
		case "METADATA":
		case "761":
			this.touchOwnAvatar(serverID, msg);
			break;
		case irc.RPL_WHOISUSER:
		case irc.RPL_WHOISSERVER:
		case irc.RPL_WHOISOPERATOR:
		case irc.RPL_WHOISIDLE:
		case irc.RPL_WHOISCHANNELS:
		case irc.RPL_WHOISACCOUNT:
		case irc.RPL_WHOISCOUNTRY:
		case irc.RPL_WHOISGATEWAY:
		case irc.RPL_WHOISASN:
		case irc.RPL_WHOISREGNICK:
		case irc.RPL_WHOISSPECIAL:
		case irc.RPL_WHOISBOT:
		case irc.RPL_WHOISCERTFP:
		case irc.RPL_WHOISHOST:
		case irc.RPL_WHOISMODES:
		case irc.RPL_WHOISSECURE:
		case irc.RPL_WHOISACTUALLY:
		case irc.RPL_AWAY:
		case irc.RPL_ENDOFWHOIS:
		case irc.ERR_NOSUCHNICK:
			this.collectWhoisCard(serverID, client, msg);
			break;
		case "900": // RPL_LOGGEDIN <nick> <prefix> <account> :...
			this.savePendingRegistration(serverID, msg.params[2]);
			break;
		case "774": // ERR_METADATASYNCLATER <target> [<retry-after>]: too much at once
			target = msg.params[1];
			setTimeout(() => {
				if (client.status === Client.Status.REGISTERED) {
					client.send({ command: "METADATA", params: [target, "SYNC"] });
				}
			}, Math.min(60, parseInt(msg.params[2], 10) || 5) * 1000);
			break;
		case irc.RPL_ENDOFMOTD:
		case irc.ERR_NOMOTD:
			// These messages are used to indicate the end of the ISUPPORT list

			// Restore opened channel and user buffers
			let join = [];
			for (let buf of this.bufferStore.list(client.params)) {
				if (buf.name === "*" || buf.closed) {
					continue;
				}

				if (client.isChannel(buf.name)) {
					if (client.caps.enabled.has("soju.im/bouncer-networks")) {
						continue;
					}
					join.push(buf.name);
				} else {
					this.createBuffer(serverID, buf.name);
					this.whoUserBuffer(buf.name, serverID);
				}
			}

			// Auto-join channels given at connect-time
			let server = this.state.servers.get(serverID);
			let bouncerNetID = server.bouncerNetID;
			let bouncerNetwork = null;
			if (bouncerNetID) {
				bouncerNetwork = this.state.bouncerNetworks.get(bouncerNetID);
			}
			if (!bouncerNetwork || bouncerNetwork.state === "connected") {
				join = join.concat(client.params.autojoin);
				client.params.autojoin = [];
			}

			if (join.length > 0) {
				client.send({
					command: "JOIN",
					params: [join.join(",")],
				});
			}

			let serverHost = bouncerNetwork ? bouncerNetwork.host : "";
			if (this.autoOpenURL && serverHost === this.autoOpenURL.host) {
				let url = this.autoOpenURL;
				this.autoOpenURL = null;

				// Roundtrip to ensure we've seen any server-initiated JOIN
				// messages sent right after connection registration
				client.ping().then(() => this.openURL(url));
			} else if (this.initialRoute && serverHost === (this.initialRoute.host || "")) {
				this.initialRoute = null;

				// Roundtrip to ensure we've seen any server-initiated JOIN
				// messages sent right after connection registration
				client.ping().then(() => this.handleWindowHashChange());
			}
			break;
		case "JOIN":
			channel = msg.params[0];

			if (client.isMyNick(msg.prefix.name)) {
				this.syncBufferUnread(serverID, channel);
			}
			if (channel === this.switchToChannel) {
				this.switchBuffer({ server: serverID, name: channel });
				this.switchToChannel = null;
			}
			break;
		case "BOUNCER":
			if (msg.params[0] !== "NETWORK") {
				break; // We're only interested in network updates
			}

			if (client.isupport.bouncerNetID()) {
				// This can happen if the user has specified a network to bind
				// to via other means, e.g. "<username>/<network>".
				break;
			}

			let id = msg.params[1];
			let attrs = null;
			if (msg.params[2] !== "*") {
				attrs = irc.parseTags(msg.params[2]);
			}

			let isNew = false;
			this.setState((state) => {
				if (!attrs) {
					return State.deleteBouncerNetwork(state, id);
				} else {
					isNew = !state.bouncerNetworks.has(id);
					return State.storeBouncerNetwork(state, id, attrs);
				}
			}, () => {
				if (!attrs) {
					let serverID = this.serverFromBouncerNetwork(id);
					if (serverID) {
						this.close({ server: serverID, name: SERVER_BUFFER });
					}
				} else if (isNew) {
					this.connect({
						...client.params,
						bouncerNetwork: id,
					});
				}

				if (attrs && attrs.state === "connected") {
					let serverID = this.serverFromBouncerNetwork(id);
					let client = this.clients.get(serverID);
					if (client && client.status === Client.Status.REGISTERED && client.params.autojoin && client.params.autojoin.length > 0) {
						client.send({
							command: "JOIN",
							params: [client.params.autojoin.join(",")],
						});
						client.params.autojoin = [];
					}
				}
			});
			break;
		case "BATCH":
			if (!msg.params[0].startsWith("-")) {
				break;
			}
			let name = msg.params[0].slice(1);
			let batch = client.batches.get(name);
			if (!batch || batch.type !== "soju.im/bouncer-networks") {
				break;
			}

			// We've received a BOUNCER NETWORK batch. If we have a URL to
			// auto-open and no existing network matches it, ask the user to
			// create a new network.
			if (this.autoOpenURL && this.autoOpenURL.host && !this.findBouncerNetIDByHost(this.autoOpenURL.host)) {
				this.openURL(this.autoOpenURL);
				this.autoOpenURL = null;
			}
			break;
		case "MARKREAD":
			target = msg.params[0];
			let bound = msg.params[1];
			if (bound === "*" || !bound.startsWith("timestamp=")) {
				break;
			}
			let readReceipt = { time: bound.replace("timestamp=", "") };
			let stored = this.bufferStore.get({ name: target, server: client.params });
			if (isReceiptBefore(readReceipt, getReceipt(stored, ReceiptType.READ))) {
				break;
			}
			for (let notif of this.messageNotifications) {
				if (client.cm(notif.data.bufferName) !== client.cm(target)) {
					continue;
				}
				if (isMessageBeforeReceipt(notif.data.message, readReceipt)) {
					notif.close();
				}
			}
			let unread;
			let closed = true;
			this.setBufferState({ server: serverID, name: target }, (buf) => {
				closed = false;

				// Re-compute unread status
				unread = Unread.NONE;
				for (let i = buf.messages.length - 1; i >= 0; i--) {
					let msg = buf.messages[i];
					if (msg.command !== "PRIVMSG" && msg.command !== "NOTICE") {
						continue;
					}
					if (isMessageBeforeReceipt(msg, readReceipt)) {
						break;
					}

					if (msg.isHighlight || client.isMyNick(buf.name)) {
						unread = Unread.HIGHLIGHT;
						break;
					}

					unread = Unread.MESSAGE;
				}

				return { unread };
			}, () => {
				this.bufferStore.put({
					name: target,
					server: client.params,
					unread,
					closed,
					receipts: { [ReceiptType.READ]: readReceipt },
				});
				this.updateDocumentTitle();
			});
			break;
		default:
			if (irc.isError(msg.command) && msg.command !== irc.ERR_NOMOTD && !msg.internal) {
				let description = describeNumeric(msg) || msg.params[msg.params.length - 1];
				this.showError(description);
			}
		}

		destBuffers.forEach((bufName) => {
			this.handleChatMessage(serverID, bufName, msg);
		});
	}

	async fetchBacklog(serverID) {
		let client = this.clients.get(serverID);
		if (!client.caps.enabled.has("draft/chathistory")) {
			return;
		}
		if (client.caps.enabled.has("soju.im/bouncer-networks") && !client.params.bouncerNetwork) {
			return;
		}

		let lastReceipt = getLatestReceipt(this.bufferStore, client.params, ReceiptType.DELIVERED);
		if (!lastReceipt) {
			return;
		}

		let now = irc.formatDate(new Date());
		let targets = await client.fetchHistoryTargets(now, lastReceipt.time);
		// Conversations whose missed messages couldn't be loaded at all;
		// reported once, quietly, instead of one error per conversation.
		let failed = [];
		let pending = targets.length;
		let done = () => {
			pending--;
			if (pending === 0 && failed.length > 0) {
				let shown = failed.slice(0, 5).join(", ");
				if (failed.length > 5) {
					shown = t("{list} and {n} more", { list: shown, n: failed.length - 5 });
				}
				this.showError(t("Couldn't load missed messages for {list}. Scroll up in them to try again.", { list: shown }));
			}
		};
		targets.forEach(async (target) => {
			let from = lastReceipt;
			let to = { time: now };

			// Maybe we've just received a READ update from the
			// server, avoid over-fetching history
			let stored = this.bufferStore.get({ name: target.name, server: client.params });
			let readReceipt = getReceipt(stored, ReceiptType.READ);
			if (isReceiptBefore(from, readReceipt)) {
				from = readReceipt;
			}

			// If we already have messages stored for the target,
			// fetch all messages we've missed
			let buf = State.getBuffer(this.state, { server: serverID, name: target.name });
			if (buf && buf.messages.length > 0) {
				let lastMsg = buf.messages[buf.messages.length - 1];
				from = receiptFromMessage(lastMsg);
			}

			// Query read marker if this is a user (ie, we haven't received
			// the read marker as part of a JOIN burst)
			if (client.supportsReadMarker() && client.isNick(target.name)) {
				client.fetchReadMarker(target.name);
			}

			let result;
			try {
				if (!buf || buf.messages.length === 0) {
					// Fresh page load: just the latest page; scrolling up
					// loads the rest. (With messages already on screen, a
					// reconnect catches up exactly, so there's no hole.)
					result = await client.fetchHistoryBefore(target.name, now, BACKLOG_PAGE_SIZE);
				} else {
					result = await client.fetchHistoryBetween(target.name, from, to, CHATHISTORY_MAX_SIZE);
				}
			} catch (err) {
				// Too much missed (over CHATHISTORY_MAX_SIZE, e.g. a busy
				// channel after days away) or a failed request: fall back
				// to the latest page, so recent messages still show; the
				// gap can be loaded by scrolling up.
				console.warn("Failed to fetch backlog for '" + target.name + "', loading the latest page instead: ", err);
				try {
					result = await client.fetchHistoryBefore(target.name, now, CHATHISTORY_MAX_SIZE);
				} catch (err2) {
					console.error("Failed to fetch backlog for '" + target.name + "': ", err2);
					failed.push(target.name);
					done();
					return;
				}
			}

			for (let msg of result.messages) {
				let destBuffers = this.routeMessage(serverID, msg);
				for (let bufName of destBuffers) {
					this.handleChatMessage(serverID, bufName, msg);
				}
			}
			done();
		});
	}

	handleConnectSubmit(connectParams) {
		this.dismissError();

		if (connectParams.autoconnect) {
			store.autoconnect.put(connectParams);
		} else {
			store.autoconnect.put(null);
		}

		// Disconnect previous server, if any
		let activeBuffer = this.state.buffers.get(this.state.activeBuffer);
		if (activeBuffer) {
			this.close(activeBuffer.server);
		}

		this.connect(connectParams);
	}

	handleChannelClick(event) {
		let handled = this.openURL(event.target.href);
		if (handled) {
			event.preventDefault();
		}
	}

	findBouncerNetIDByHost(host) {
		for (let [id, bouncerNetwork] of this.state.bouncerNetworks) {
			if (bouncerNetwork.host === host) {
				return id;
			}
		}
		return null;
	}

	openURL(url) {
		if (typeof url === "string") {
			url = irc.parseURL(url);
		}
		if (!url) {
			return false;
		}

		let { host, port } = splitHostPort(url.host);

		let serverID;
		if (!url.host) {
			serverID = State.getActiveServerID(this.state);
		} else {
			let bouncerNetID = this.findBouncerNetIDByHost(host);
			if (!bouncerNetID) {
				// Open dialog to create network if bouncer
				let client = this.clients.values().next().value;
				if (!client || !client.caps.enabled.has("soju.im/bouncer-networks")) {
					return false;
				}

				let params = { host };
				if (typeof port === "number") {
					params.port = port;
				}
				this.openDialog("network", { params, autojoin: url.entity });
				return true;
			}

			for (let [id, server] of this.state.servers) {
				if (server.bouncerNetID === bouncerNetID) {
					serverID = id;
					break;
				}
			}
		}
		if (!serverID) {
			return false;
		}

		let buf = State.getBuffer(this.state, { server: serverID, name: url.entity || SERVER_BUFFER });
		if (buf) {
			this.switchBuffer(buf.id);
		} else {
			this.openDialog("confirm-open-buffer", { server: serverID, name: url.entity });
		}
		return true;
	}

	handleNickClick(nick) {
		this.open(nick);
	}

	isIgnoredMessage(client, msg) {
		if (this.state.ignores.length === 0 || !msg.prefix || !msg.prefix.user) {
			return false;
		}
		switch (msg.command) {
		case "PRIVMSG":
		case "NOTICE":
		case "TAGMSG":
		case "INVITE":
			break;
		default:
			return false;
		}
		if (client.isMyNick(msg.prefix.name)) {
			return false;
		}
		return this.state.ignores.some((mask) => matchesMask(mask, msg.prefix));
	}

	addIgnore(mask) {
		let normalized = normalizeIgnoreMask(mask);
		if (this.state.ignores.some((m) => m.toLowerCase() === normalized.toLowerCase())) {
			return;
		}
		let ignores = [...this.state.ignores, normalized];
		store.ignores.put(ignores);
		this.setState({ ignores });
	}

	removeIgnore(mask) {
		let normalized = normalizeIgnoreMask(mask).toLowerCase();
		let ignores = this.state.ignores.filter((m) => m.toLowerCase() !== normalized);
		if (ignores.length === this.state.ignores.length) {
			this.showError(t("“{mask}” is not ignored", { mask }));
			return;
		}
		store.ignores.put(ignores.length > 0 ? ignores : null);
		this.setState({ ignores });
	}

	isNickIgnored(nick) {
		let mask = normalizeIgnoreMask(nick).toLowerCase();
		return this.state.ignores.some((m) => m.toLowerCase() === mask);
	}

	// Right-click (or long-press) on a nick or a buffer: our own menu.
	// Shift+right-click still gives the browser's, e.g. to copy a link.
	handleContextMenu(event) {
		if (event.shiftKey || !(event.target instanceof Element)) {
			return;
		}
		let nickEl = event.target.closest("#buffer [data-nick], #member-list [data-nick]");
		let bufEl = event.target.closest("#buffer-list [data-buffer-id]");
		let inLog = event.target.closest("#buffer");
		let linkEl = inLog ? event.target.closest("a[href]") : null;
		let selection = window.getSelection();
		let selected = inLog && selection && !selection.isCollapsed && selection.containsNode(event.target, true)
			? selection.toString().trim() : "";
		let menu = null;
		if (selected) {
			menu = this.selectionMenu(selected);
		} else if (nickEl) {
			menu = this.nickMenu(nickEl.dataset.nick);
		} else if (linkEl) {
			menu = this.linkMenu(linkEl);
		} else if (event.target.closest("#buffer-header :is(.description, .description-panel)")) {
			menu = this.topicMenu();
		} else if (bufEl) {
			menu = this.bufferMenu(Number(bufEl.dataset.bufferId));
		} else if (inLog && this.state.activeBuffer !== null) {
			menu = this.bufferMenu(this.state.activeBuffer);
			if (menu) {
				menu.items.unshift(...this.logMenuItems(), null);
			}
		}
		if (!menu) {
			return;
		}
		event.preventDefault();
		this.setState({ contextMenu: { ...menu, x: event.clientX, y: event.clientY } });
	}

	selectionMenu(text) {
		return {
			items: [["copy", t("Copy")], ["quote", t("Quote in reply")]],
			onSelect: (action) => {
				if (action === "copy") {
					navigator.clipboard.writeText(text).catch((err) => this.showError(t("Copy failed: {error}", { error: err.message })));
				} else {
					this.composer.current?.insertQuote(text);
				}
			},
		};
	}

	linkMenu(el) {
		let href = el.href;
		let ircURL = irc.parseURL(href);
		if (ircURL) {
			// a #channel in a message
			let name = ircURL.entity;
			if (!name || (ircURL.enttype && ircURL.enttype !== "channel")) {
				return null;
			}
			let buf = this.state.buffers.get(this.state.activeBuffer);
			let existing = buf && State.getBuffer(this.state, { server: buf.server, name });
			return {
				title: name,
				items: [existing ? ["open", t("Open channel")] : ["join", t("Join channel")]],
				onSelect: () => {
					if (existing) {
						this.switchBuffer(existing.id);
					} else if (buf) {
						this.switchToChannel = name;
						this.clients.get(buf.server).send({ command: "JOIN", params: [name] });
					}
				},
			};
		}
		if (!/^https?:/.test(href)) {
			return null;
		}
		let items = [["open", t("Open link")], ["copy", t("Copy link")]];
		let line = el.closest(".logline");
		let shown = line && Array.from(line.querySelectorAll(".previews [src]")).some((m) => m.src === href);
		if (isMediaLink(href)) {
			items.push(shown ? ["hide-preview", t("Hide preview")] : ["preview", t("Show preview")]);
		}
		return {
			items,
			onSelect: (action) => {
				switch (action) {
				case "open":
					window.open(href, "_blank", "noopener,noreferrer");
					break;
				case "copy":
					navigator.clipboard.writeText(href).catch((err) => this.showError(t("Copy failed: {error}", { error: err.message })));
					break;
				case "preview":
					forcePreview(href);
					break;
				case "hide-preview":
					hidePreview(href);
					break;
				}
			},
		};
	}

	// Extra items for a right-click on empty space in the message area.
	logMenuItems() {
		let buf = this.state.buffers.get(this.state.activeBuffer);
		let items = [["search", t("Search…")]];
		if (document.querySelector("#buffer .unread-separator")) {
			items.push(["jump-unread", t("Jump to first unread")]);
		}
		let log = document.getElementById("buffer");
		if (log && log.scrollHeight - log.scrollTop - log.clientHeight > 40) {
			items.push(["jump-bottom", t("Jump to the bottom")]);
		}
		let client = buf && this.clients.get(buf.server);
		if (buf && buf.type !== BufferType.SERVER && client
			&& client.caps.enabled.has("draft/chathistory") && client.caps.enabled.has("server-time")
			&& !this.endOfHistory.get(buf.id)) {
			items.push(["load-older", t("Load older messages")]);
		}
		items.push(null, ["save", t("Save text…")], ["clear", t("Clear window")]);
		return items;
	}

	// The loaded lines as plain text, as shown ("[time] <nick> text").
	saveBufferText(buf) {
		// innerText skips what's hidden, so hide the UI bits while reading
		document.documentElement.classList.add("saving-text");
		let lines = Array.from(document.querySelectorAll("#buffer .logline-list > :not(.unread-separator)"), (el) => {
			return el.innerText.replace(/\s*\n\s*/g, " ").trim();
		}).filter(Boolean);
		document.documentElement.classList.remove("saving-text");
		let blob = new Blob([lines.join("\n") + "\n"], { type: "text/plain;charset=utf-8" });
		let a = document.createElement("a");
		a.href = URL.createObjectURL(blob);
		let day = new Date().toISOString().slice(0, 10);
		a.download = `${buf.name.replace(/[^\p{L}\p{N}#._-]+/gu, "_")}-${day}.txt`;
		a.style.display = "none";
		document.body.appendChild(a);
		a.click();
		a.remove();
		setTimeout(() => URL.revokeObjectURL(a.href), 60000);
	}

	topicMenu() {
		let buf = this.state.buffers.get(this.state.activeBuffer);
		if (!buf || buf.type !== BufferType.CHANNEL) {
			return null;
		}
		let client = this.clients.get(buf.server);
		let mine = (client && buf.members.get(client.nick)) || "";
		let items = [];
		if (buf.topic) {
			items.push(["copy", t("Copy topic")]);
		}
		// +t (when we know it) needs halfop or more; without +t anyone can
		let topicLocked = !buf.chanModes || buf.chanModes.has("t");
		if (!topicLocked || /[~&@%]/.test(mine)) {
			items.push(["edit", t("Edit topic")]);
		}
		if (items.length === 0) {
			return null;
		}
		return {
			items,
			onSelect: (action) => {
				if (action === "copy") {
					navigator.clipboard.writeText(stripANSI(buf.topic)).catch((err) => this.showError(t("Copy failed: {error}", { error: err.message })));
				} else {
					this.composer.current?.setText(`/topic ${buf.topic || ""}`);
				}
			},
		};
	}

	openSearch() {
		let id = this.state.activeBuffer;
		if (id === null || id === undefined) {
			return;
		}
		if (this.state.search === id && this.searchBar.current) {
			this.searchBar.current.focus();
		} else {
			this.setState({ search: id });
		}
	}

	nickMenu(nick) {
		let buf = this.state.buffers.get(this.state.activeBuffer);
		let client = buf && this.clients.get(buf.server);
		if (!client) {
			return null;
		}
		if (client.isMyNick(nick)) {
			return this.ownNickMenu(buf.server);
		}
		let membership = "", myMembership = "";
		if (buf.type === BufferType.CHANNEL && buf.members.has(nick)) {
			membership = buf.members.get(nick) || "";
			myMembership = buf.members.get(client.nick) || "";
		}
		return {
			title: nick,
			items: memberActions(nick, membership, myMembership, this.isNickIgnored(nick)),
			onSelect: (action) => this.handleMemberAction(action, nick),
		};
	}

	// A WHOIS the user asked for (menu or /whois) opens a card with the
	// replies; the lines still go to the server tab as before.
	startWhoisCard(client, nick) {
		let serverID = [...this.clients].find(([, c]) => c === client)?.[0];
		this.whoisCard = { serverID, nick: client.cm(nick), replies: [] };
	}

	collectWhoisCard(serverID, client, msg) {
		let card = this.whoisCard;
		if (!card || card.serverID !== serverID || client.cm(msg.params[1] || "") !== card.nick) {
			return;
		}
		if (msg.command === irc.ERR_NOSUCHNICK) {
			card.notFound = true;
			return;
		}
		if (msg.command !== irc.RPL_ENDOFWHOIS) {
			card.replies.push(msg);
			return;
		}
		this.whoisCard = null;
		this.openDialog("whois", { serverID, nick: msg.params[1], replies: card.replies, notFound: card.notFound });
	}

	// Our own nick: in the composer (left-click), the log and the user list.
	ownNickMenu(serverID) {
		let client = this.clients.get(serverID);
		if (!client) {
			return null;
		}
		let items = [["nick", t("Change nickname…")]];
		if (this.canRegister(serverID)) {
			items.push(["register", t("Register nickname…")]);
		}
		return {
			title: client.nick,
			items,
			onSelect: (action) => {
				if (action === "nick") {
					this.openDialog("nick", { serverID, nick: client.nick });
				} else if (action === "register") {
					this.handleRegisterClick(serverID);
				}
			},
		};
	}

	handleOwnNickClick(event) {
		let buf = this.state.buffers.get(this.state.activeBuffer);
		let menu = buf && this.ownNickMenu(buf.server);
		if (!menu) {
			return;
		}
		let rect = event.currentTarget.getBoundingClientRect();
		this.setState({ contextMenu: { ...menu, x: rect.left, y: rect.top } });
	}

	bufferMenu(id) {
		let buf = this.state.buffers.get(id);
		if (!buf) {
			return null;
		}
		let items = [];
		if (buf.unread !== Unread.NONE) {
			items.push(["read", t("Mark as read")]);
		}
		if (buf.type !== BufferType.SERVER) {
			let muted = this.getNotifyLevel(buf.server, buf.name) === "mute";
			items.push(muted ? ["unmute", t("Unmute")] : ["mute", t("Mute")]);
			items.push(["options", t("Display options…")]);
		}
		if (buf.type === BufferType.NICK) {
			items.push(["whois", t("Whois")]);
		}
		if (buf.type === BufferType.CHANNEL) {
			items.push(["modes", t("Channel modes…")]);
			// Services' autojoin (NickServ AJOIN), so the channel follows
			// the account to any client; only when logged in.
			if (this.state.servers.get(buf.server)?.account) {
				items.push(["ajoin-add", t("Add to account autojoin")], ["ajoin-del", t("Remove from account autojoin")]);
			}
		}
		items.push(null);
		let closeLabel = { [BufferType.CHANNEL]: t("Leave channel"), [BufferType.NICK]: t("Close conversation"), [BufferType.SERVER]: t("Disconnect") };
		items.push(["close", closeLabel[buf.type] || t("Close"), true]);
		let title = buf.type === BufferType.SERVER ? getServerName(this.state.servers.get(buf.server), this.state.bouncerNetworks.get(this.state.servers.get(buf.server)?.bouncerNetID)) : buf.name;
		return { title, items, onSelect: (action) => this.handleBufferMenuAction(action, buf) };
	}

	handleBufferMenuAction(action, buf) {
		switch (action) {
		case "search":
			this.openSearch();
			break;
		case "jump-unread":
			document.querySelector("#buffer .unread-separator")?.scrollIntoView({ block: "center" });
			break;
		case "jump-bottom": {
			let log = document.getElementById("buffer");
			log.scrollTop = log.scrollHeight;
			break;
		}
		case "load-older":
			this.handleBufferScrollTop();
			break;
		case "save":
			this.saveBufferText(buf);
			break;
		case "clear":
			// Only the screen: the server's history is untouched.
			this.setState((state) => State.updateBuffer(state, buf.id, { messages: [] }));
			break;
		case "read":
			this.markBufferAsRead(buf.id);
			break;
		case "mute":
		case "unmute": {
			let key = this.notifyKey(buf.server, buf.name);
			let overrides = { ...(this.state.bufferSettings[key] || {}) };
			let want = action === "mute";
			if ((this.state.settings.muteAll === true) === want) {
				delete overrides.muteAll;
			} else {
				overrides.muteAll = want;
			}
			this.setBufferSettings(buf.server, buf.name, overrides);
			break;
		}
		case "options":
			this.openDialog("display-options", { server: buf.server, name: buf.name });
			break;
		case "whois": {
			let client = this.clients.get(buf.server);
			if (client) {
				this.startWhoisCard(client, buf.name);
				client.send({ command: "WHOIS", params: [buf.name] });
			}
			break;
		}
		case "modes":
			this.openDialog("channel-modes", { id: buf.id });
			break;
		case "ajoin-add":
		case "ajoin-del":
			this.clients.get(buf.server)?.send({ command: "NICKSERV", params: ["AJOIN", action === "ajoin-add" ? "ADD" : "DEL", buf.name] });
			break;
		case "close":
			this.handleBufferListClose(buf.id);
			break;
		}
	}

	// Actions from the member list nick menu.
	async handleMemberAction(action, nick) {
		let buf = this.state.buffers.get(this.state.activeBuffer);
		if (!buf) {
			return;
		}
		let client = this.clients.get(buf.server);
		let channel = buf.name;
		try {
			switch (action) {
			case "query":
				this.open(nick);
				break;
			case "whois":
				this.executeCommand("/whois " + nick);
				break;
			case "mention":
				this.composer.current?.insertMention(nick);
				break;
			case "ignore":
				this.addIgnore(nick);
				break;
			case "unignore":
				this.removeIgnore(nick);
				break;
			case "op": case "deop": case "halfop": case "dehalfop": case "voice": case "devoice": {
				let modes = { op: "+o", deop: "-o", halfop: "+h", dehalfop: "-h", voice: "+v", devoice: "-v" };
				client.send({ command: "MODE", params: [channel, modes[action], nick] });
				break;
			}
			case "kick":
			case "ban":
			case "kickban": {
				if (action !== "kick") {
					let mask = await getBanMask(this, nick);
					client.send({ command: "MODE", params: [channel, "+b", mask] });
				}
				if (action !== "ban") {
					let reason = this.config.kickReason || "";
					let params = [channel, nick];
					if (reason) {
						params.push(reason);
					}
					client.send({ command: "KICK", params });
				}
				break;
			}
			}
		} catch (err) {
			console.error("Member action failed:", err);
			this.showError(err.message);
		}
	}

	whoUserBuffer(target, serverID) {
		let client = this.clients.get(serverID);

		client.who(target, {
			fields: ["flags", "hostname", "nick", "realname", "username", "account"],
		});
		client.monitor(target);

		if (client.supportsReadMarker()) {
			client.fetchReadMarker(target);
		}
	}

	async whoChannelBuffer(target, serverID) {
		let client = this.clients.get(serverID);

		// Prevent multiple WHO commands for the same channel in parallel
		this.setBufferState({ name: target, server: serverID }, { hasInitialWho: true });

		let hasInitialWho = false;
		try {
			await client.who(target, {
				fields: ["flags", "hostname", "nick", "realname", "username", "account"],
			});
			hasInitialWho = true;
		} finally {
			this.setBufferState({ name: target, server: serverID }, { hasInitialWho });
		}
	}

	open(target, serverID, password) {
		if (!serverID) {
			serverID = State.getActiveServerID(this.state);
		}

		let client = this.clients.get(serverID);
		if (client.isServer(target)) {
			this.switchBuffer({ server: serverID });
		} else if (client.isChannel(target)) {
			this.switchToChannel = target;
			client.join(target, password).catch((err) => {
				this.showError(err);
			});
		} else {
			this.whoUserBuffer(target, serverID);
			this.createBuffer(serverID, target);
			this.switchBuffer({ server: serverID, name: target });
		}
	}

	close(id) {
		let buf = State.getBuffer(this.state, id);
		if (!buf) {
			return;
		}

		let client = this.clients.get(buf.server);
		switch (buf.type) {
		case BufferType.SERVER:
			this.setState((state) => {
				let buffers = new Map(state.buffers);
				for (let [id, b] of state.buffers) {
					if (b.server === buf.server) {
						buffers.delete(id);
					}
				}

				let activeBuffer = state.activeBuffer;
				if (activeBuffer && state.buffers.get(activeBuffer).server === buf.server) {
					if (buffers.size > 0) {
						activeBuffer = buffers.keys().next().value;
					} else {
						activeBuffer = null;
					}
				}

				return { buffers, activeBuffer };
			});

			let disconnectAll = client && !client.params.bouncerNetwork && client.caps.enabled.has("soju.im/bouncer-networks");
			let isFirstServer = this.state.servers.keys().next().value === buf.server;

			this.disconnect(buf.server);

			this.setState((state) => {
				let servers = new Map(state.servers);
				servers.delete(buf.server);

				let connectForm = state.connectForm;
				if (servers.size === 0) {
					connectForm = true;
				}

				return { servers, connectForm };
			});

			if (disconnectAll) {
				for (let serverID of this.clients.keys()) {
					this.close({ server: serverID, name: SERVER_BUFFER });
				}
				this.bufferStore.clear();
			} else {
				this.bufferStore.clear(client.params);
			}

			// TODO: only clear autoconnect if this server is stored there
			if (isFirstServer) {
				store.autoconnect.put(null);
			}
			break;
		case BufferType.CHANNEL:
			if (buf.joined) {
				client.send({ command: "PART", params: [buf.name] });
			}
			// fallthrough
		case BufferType.NICK:
			if (this.state.activeBuffer === buf.id) {
				this.switchBuffer({ name: SERVER_BUFFER });
			}
			this.setState((state) => {
				let buffers = new Map(state.buffers);
				buffers.delete(buf.id);
				return { buffers };
			});

			client.unmonitor(buf.name);

			this.bufferStore.put({
				name: buf.name,
				server: client.params,
				closed: true,
			});
			break;
		}
	}

	disconnectAll() {
		this.close(this.state.buffers.keys().next().value);
	}

	executeCommand(s) {
		let parts = s.split(" ");
		let name = parts[0].toLowerCase().slice(1);
		let args = parts.slice(1);

		let cmd = commands.get(name);
		if (!cmd) {
			if (this.state.settings.sendUnknownCommands) {
				this.sendRawCommand(name, args);
			} else {
				this.showError(t("Unknown command “{name}” (run “/help” to get a command list)", { name }));
			}
			return;
		}

		try {
			cmd.execute(this, args);
		} catch (error) {
			console.error(`Failed to execute command "${name}":`, error);
			this.showError(error.message);
		}
	}

	// Sends a slash command gamja doesn't know about verbatim to the
	// server, like WeeChat's irc.network.send_unknown_commands. Lets
	// e.g. "/ns identify ..." reach NickServ without gamja needing to
	// know about every possible service command.
	sendRawCommand(name, args) {
		let buf = this.state.buffers.get(this.state.activeBuffer);
		if (!buf) {
			this.showError(t("Not in a buffer"));
			return;
		}
		let client = this.clients.get(buf.server);
		if (!client) {
			this.showError(t("Not connected to server"));
			return;
		}

		let raw = name.toUpperCase();
		if (args.length > 0) {
			raw += " " + args.join(" ");
		}

		let msg;
		try {
			msg = irc.parseMessage(raw);
		} catch (error) {
			console.error("Failed to parse command:", error);
			this.showError(t("Failed to parse command"));
			return;
		}

		client.send(msg);
	}

	privmsg(target, text) {
		if (target === SERVER_BUFFER) {
			this.showError(t("Cannot send message in server buffer"));
			return;
		}

		let serverID = State.getActiveServerID(this.state);
		let client = this.clients.get(serverID);

		// Split into lines that fit the server's line length (soju doesn't
		// split). CTCP messages such as /me ACTIONs are sent as-is.
		let lines = [text];
		if (!text.startsWith("\x01")) {
			lines = splitMessage(text, irc.getMaxPrivmsgLen(client.isupport, client.nick, target));
		}

		for (let line of lines) {
			let msg = { command: "PRIVMSG", params: [target, line] };
			client.send(msg);

			if (!client.caps.enabled.has("echo-message")) {
				msg.prefix = { name: client.nick };
				this.handleChatMessage(serverID, target, msg);
			}
		}
	}

	handleComposerSubmit(text) {
		if (!text) {
			return;
		}

		if (text.startsWith("//")) {
			text = text.slice(1);
		} else if (text.startsWith("/")) {
			this.executeCommand(text);
			return;
		}

		let buf = this.state.buffers.get(this.state.activeBuffer);
		if (!buf) {
			return;
		}

		this.privmsg(buf.name, text);
	}

	handleBufferListClick(id) {
		this.switchBuffer(id);
		this.closeBufferList();
	}

	handleBufferListClose(id) {
		if (!this.confirmClose(id)) {
			return;
		}
		this.close(id);
		this.closeBufferList();
	}

	// Leave/close clicked in the UI (not a typed /part): ask first, unless
	// the "Ask before leaving a channel" setting is off.
	confirmClose(id) {
		if (this.state.settings.confirmPart === false) {
			return true;
		}
		let buf = State.getBuffer(this.state, id);
		if (!buf) {
			return true;
		}
		switch (buf.type) {
		case BufferType.CHANNEL:
			return !buf.joined || window.confirm(t("Leave {channel}?", { channel: buf.name }));
		case BufferType.SERVER:
		{
			let server = this.state.servers.get(buf.server);
			let net = server && this.state.bouncerNetworks.get(server.bouncerNetID);
			return window.confirm(server ? t("Disconnect from {name}?", { name: getServerName(server, net) }) : t("Disconnect from the server?"));
		}
		default:
			return true;
		}
	}

	toggleBufferList() {
		this.setState((state) => {
			let openPanels = {
				...state.openPanels,
				bufferList: !state.openPanels.bufferList,
			};
			return { openPanels };
		});
	}

	toggleMemberList() {
		this.setState((state) => {
			let openPanels = {
				...state.openPanels,
				memberList: !state.openPanels.memberList,
			};
			return { openPanels };
		});
	}

	handleToggleNetworkCollapse(serverID) {
		this.setState((state) => {
			let collapsedNetworks = new Set(state.collapsedNetworks);
			if (collapsedNetworks.has(serverID)) {
				collapsedNetworks.delete(serverID);
			} else {
				collapsedNetworks.add(serverID);
			}
			store.collapsedNetworks.put(Array.from(collapsedNetworks));
			return { collapsedNetworks };
		});
	}

	closeBufferList() {
		this.setState((state) => {
			let openPanels = {
				...state.openPanels,
				bufferList: false,
			};
			return { openPanels };
		});
	}

	closeMemberList() {
		this.setState((state) => {
			let openPanels = {
				...state.openPanels,
				memberList: false,
			};
			return { openPanels };
		});
	}

	// --- Own avatar (config "avatars".url: extras/avatar) ---

	avatarStoreKey(serverID) {
		let client = this.clients.get(serverID);
		return "avatar:" + (client ? client.params.url : "");
	}

	// Registered users get theirs back from the server's metadata database,
	// so just ask for it (the reply also lets us touch it). Guests have no
	// account to keep it: re-send the one this browser remembers.
	restoreOwnAvatar(serverID) {
		let client = this.clients.get(serverID);
		let server = this.state.servers.get(serverID);
		if (server && server.account) {
			client.send({ command: "METADATA", params: ["*", "GET", "avatar"] });
			return;
		}
		let url = localStorage.getItem(this.avatarStoreKey(serverID));
		if (url) {
			client.send({ command: "METADATA", params: ["*", "SET", "avatar", url] });
		}
	}

	// Our own avatar on our avatar host: tell it the file is still in use
	// (unused ones are purged), once per URL per page load.
	touchOwnAvatar(serverID, msg) {
		let cfg = this.config.avatars;
		let client = this.clients.get(serverID);
		if (!cfg || !cfg.url || !client) {
			return;
		}
		let p = msg.command === "761" ? msg.params.slice(1) : msg.params;
		let url = p[3];
		// only our own avatar host's files: the value comes from the server
		if (p[1] !== "avatar" || !isAllowedAvatar(url) || !client.isMyNick(p[0])) {
			return;
		}
		this.touchedAvatars = this.touchedAvatars || new Set();
		if (this.touchedAvatars.has(url)) {
			return;
		}
		this.touchedAvatars.add(url);
		let form = new FormData();
		form.append("touch", url);
		fetch(cfg.url, { method: "POST", body: form }).catch(() => {});
	}

	async uploadAvatar(serverID, file) {
		let cfg = this.config.avatars;
		let client = this.clients.get(serverID);
		if (!cfg || !cfg.url || !client) {
			throw new Error(t("Avatars aren't set up on this webchat"));
		}
		if (!client.caps.enabled.has("draft/metadata")) {
			throw new Error(t("This IRC server doesn't support avatars (no metadata)"));
		}
		let form = new FormData();
		form.append("file", file, file.name);
		// With extjwt the avatar host can tie the picture to our account
		// (one file, replaced on change); without, it still works.
		let token = await client.extjwt(typeof cfg.jwtService === "string" ? cfg.jwtService : null);
		if (token) {
			form.append("token", token);
		}
		let resp = await fetch(cfg.url, { method: "POST", body: form });
		let text = (await resp.text()).trim();
		if (!resp.ok) {
			throw new Error(text.split("\n")[0].slice(0, 200) || t("Avatar upload failed (HTTP {status})", { status: resp.status }));
		}
		let url = text.split(/\s+/)[0];
		if (!/^https:\/\//.test(url)) {
			throw new Error(t("The avatar host returned no URL"));
		}
		client.send({ command: "METADATA", params: ["*", "SET", "avatar", url] });
		this.touchedAvatars = this.touchedAvatars || new Set();
		this.touchedAvatars.add(url);
		localStorage.setItem(this.avatarStoreKey(serverID), url);
		return url;
	}

	// What the Settings dialog needs for the Avatar row, or null to hide it.
	avatarSettingsProps() {
		let cfg = this.config.avatars;
		let serverID = State.getActiveServerID(this.state);
		let client = this.clients.get(serverID);
		if (!cfg || !cfg.url || !client || !client.caps.enabled.has("draft/metadata")) {
			return null;
		}
		let server = this.state.servers.get(serverID);
		return {
			nick: client.nick,
			user: server ? server.users.get(client.nick) : null,
			account: server ? server.account : null,
			onUpload: (file) => this.uploadAvatar(serverID, file),
			onRemove: () => this.removeAvatar(serverID),
		};
	}

	removeAvatar(serverID) {
		let client = this.clients.get(serverID);
		if (client) {
			client.send({ command: "METADATA", params: ["*", "SET", "avatar"] });
		}
		localStorage.removeItem(this.avatarStoreKey(serverID));
	}

	// Announce a call with a plain text message and open the room: floating
	// window on desktop, new tab on phones (opened synchronously in the click
	// handler so popup blockers allow it).
	startCall(buf) {
		let config = this.config.call;
		let client = this.clients.get(buf.server);
		if (!config || !config.url || !client) {
			return;
		}
		let isChannel = buf.type === BufferType.CHANNEL;
		let room;
		if (this.state.call && this.state.call.server === buf.server && this.state.call.name === buf.name) {
			room = this.state.call.room;
		} else {
			if (this.state.call && !window.confirm(t("Leave the call in {name}?", { name: this.state.call.name }))) {
				return;
			}
			room = callRoom(buf, isChannel);
		}
		// url is posted for everyone; embedUrl (may carry {nick}) is what we open.
		let url = fillURL(config.url, room, client.nick);
		let openURL = config.embedUrl ? fillURL(config.embedUrl, room, client.nick) : url;
		if (isMobileCall()) {
			window.open(openURL, "_blank", "noopener");
			this.setState({ call: null });
		} else {
			this.setState({ call: { server: buf.server, name: buf.name, room, url: openURL } });
		}
		this.privmsg(buf.name, callMessage(config, client.nick, url));
	}

	handleJoinClick(buf) {
		switch (buf.type) {
		case BufferType.SERVER:
			this.openDialog("join", { server: buf.server });
			break;
		case BufferType.CHANNEL:
			let client = this.clients.get(buf.server);
			client.send({ command: "JOIN", params: [buf.name] });
			break;
		}
	}

	handleJoinSubmit(data) {
		this.open(data.channel, this.state.dialogData.server);
		this.dismissDialog();
	}

	handleConfirmOpenBufferSubmit() {
		this.open(this.state.dialogData.name, this.state.dialogData.server);
		this.dismissDialog();
	}

	autocomplete(prefix) {
		function fromList(l, prefix) {
			prefix = prefix.toLowerCase();
			let repl = [];
			for (let item of l) {
				if (item.toLowerCase().startsWith(prefix)) {
					repl.push(item);
				}
			}
			return repl;
		}

		if (prefix.startsWith("/")) {
			let repl = fromList([...commands.keys()], prefix.slice(1));
			return repl.map((cmd) => "/" + cmd);
		}

		// TODO: consider using the CHANTYPES ISUPPORT token here
		if (prefix.startsWith("#")) {
			let chanNames = [];
			for (const buf of this.state.buffers.values()) {
				if (buf.name.startsWith("#")) {
					chanNames.push(buf.name);
				}
			}
			return fromList(chanNames, prefix);
		}

		return this.matchMemberNicks(prefix);
	}

	// Nicks in the active channel matching a typed prefix, ignoring the
	// configured special characters (see lib/nickmatch.js). Used by Tab
	// completion and by the composer's nick suggestions.
	matchMemberNicks(prefix) {
		let buf = this.state.buffers.get(this.state.activeBuffer);
		if (!buf || !buf.members) {
			return [];
		}
		let ignore = this.state.settings.nickIgnoreChars ?? DEFAULT_IGNORE_CHARS;
		return matchNicks(buf.members.keys(), prefix, ignore);
	}

	openHelp() {
		this.openDialog("help");
	}

	async handleBufferScrollTop() {
		let buf = this.state.buffers.get(this.state.activeBuffer);
		if (!buf || buf.type === BufferType.SERVER) {
			return;
		}

		let client = this.clients.get(buf.server);

		if (!client || !client.caps.enabled.has("draft/chathistory") || !client.caps.enabled.has("server-time")) {
			return;
		}
		if (this.endOfHistory.get(buf.id)) {
			return;
		}

		let before;
		if (buf.messages.length > 0) {
			before = buf.messages[0].tags["time"];
		} else {
			before = irc.formatDate(new Date());
		}

		// Avoids sending multiple CHATHISTORY commands in parallel
		this.endOfHistory.set(buf.id, true);

		let limit = 100;
		if (client.caps.enabled.has("draft/event-playback")) {
			limit = 200;
		}

		let result = await client.fetchHistoryBefore(buf.name, before, limit);
		this.endOfHistory.set(buf.id, !result.more);

		if (result.messages.length > 0) {
			let msg = result.messages[result.messages.length - 1];
			let receipts = { [ReceiptType.DELIVERED]: receiptFromMessage(msg) };
			if (this.state.activeBuffer === buf.id) {
				receipts[ReceiptType.READ] = receiptFromMessage(msg);
			}
			let stored = {
				name: buf.name,
				server: client.params,
				receipts,
			};
			if (this.bufferStore.put(stored)) {
				this.sendReadReceipt(client, stored);
			}
			this.setBufferState(buf, ({ prevReadReceipt }) => {
				if (!isMessageBeforeReceipt(msg, prevReadReceipt)) {
					prevReadReceipt = receiptFromMessage(msg);
				}
				return { prevReadReceipt };
			});
		}

		for (let msg of result.messages) {
			this.prepareChatMessage(buf.server, msg);
			let destBuffers = this.routeMessage(buf.server, msg);
			for (let bufName of destBuffers) {
				let bufID = { server: buf.server, name: bufName };
				this.setState((state) => State.addMessage(state, msg, bufID));
			}
		}
	}

	openDialog(name, data) {
		this.setState({ dialog: name, dialogData: data });
	}

	dismissDialog() {
		this.setState({ dialog: null, dialogData: null });
	}

	setDialogLoading(promise) {
		const setLoading = (loading) => {
			this.setState((state) => {
				return { dialogData: { ...state.dialogData, loading } };
			});
		};

		setLoading(true);
		promise.finally(() => setLoading(false));
	}

	handleAuthClick(serverID) {
		let client = this.clients.get(serverID);
		this.openDialog("auth", { username: client.nick });
	}

	handleAuthSubmit(username, password) {
		let serverID = State.getActiveServerID(this.state);
		let client = this.clients.get(serverID);
		let promise = client.authenticate("PLAIN", { username, password }).then(() => {
			this.dismissDialog();

			let firstClient = this.clients.values().next().value;
			if (client !== firstClient) {
				return;
			}

			let autoconnect = store.autoconnect.load();
			if (!autoconnect) {
				return;
			}

			console.log("Saving SASL PLAIN credentials");
			autoconnect = {
				...autoconnect,
				saslPlain: { username, password },
			};
			store.autoconnect.put(autoconnect);
		});
		this.setDialogLoading(promise);
	}

	// config.json "register": NickServ registration where the server has
	// no draft/account-registration. Only while not logged in.
	canRegister(serverID) {
		let server = this.state.servers.get(serverID);
		if (!server || server.account || server.status !== ServerStatus.REGISTERED) {
			return false;
		}
		return server.supportsAccountRegistration || Boolean(this.config.register);
	}

	handleRegisterClick(serverID) {
		let client = this.clients.get(serverID);
		let server = this.state.servers.get(serverID);
		if (!server.supportsAccountRegistration) {
			let cfg = this.config.register || {};
			this.openDialog("register", { serverID, nickserv: true, nick: client.nick, emailRequired: cfg.email === "required", noEmail: cfg.email === "none" });
			return;
		}
		let emailRequired = client.checkAccountRegistrationCap("email-required");
		this.openDialog("register", { emailRequired });
	}

	handleRegisterSubmit(email, password) {
		if (this.state.dialogData && this.state.dialogData.nickserv) {
			this.registerWithNickServ(this.state.dialogData.serverID, email, password);
			return;
		}
		let serverID = State.getActiveServerID(this.state);
		let client = this.clients.get(serverID);
		// TODO: show registration status (pending/error) in dialog
		let promise = client.registerAccount(email, password).then((data) => {
			this.dismissDialog();

			if (data.verificationRequired) {
				this.handleVerifyClick(data.account, data.message);
			}

			let firstClient = this.clients.values().next().value;
			if (client !== firstClient) {
				return;
			}

			let autoconnect = store.autoconnect.load();
			if (!autoconnect) {
				return;
			}

			console.log("Saving account registration credentials");
			autoconnect = {
				...autoconnect,
				saslPlain: { username: data.account, password },
			};
			store.autoconnect.put(autoconnect);
		});
		this.setDialogLoading(promise);
	}

	// NickServ answers in NOTICEs, so the outcome shows in the server tab;
	// the password is only saved for next time once the server says we
	// are logged in (900), i.e. the registration went through.
	registerWithNickServ(serverID, email, password) {
		let client = this.clients.get(serverID);
		let params = ["REGISTER", password];
		if (email) {
			params.push(email);
		}
		client.send({ command: "NICKSERV", params });
		this.pendingRegistration = { serverID, nick: client.nick, password };
		this.dismissDialog();
		if ((this.config.register || {}).confirm) {
			this.openDialog("verify", { serverID, nickserv: true, account: client.nick });
		}
	}

	savePendingRegistration(serverID, account) {
		let pending = this.pendingRegistration;
		if (!pending || pending.serverID !== serverID) {
			return;
		}
		this.pendingRegistration = null;
		// A failed REGISTER followed by IDENTIFY to another account must not
		// save this password for it.
		let client = this.clients.get(serverID);
		if (!account || client.cm(account) !== client.cm(pending.nick)) {
			return;
		}
		let firstClient = this.clients.values().next().value;
		if (this.clients.get(serverID) !== firstClient) {
			return;
		}
		let autoconnect = store.autoconnect.load();
		if (!autoconnect) {
			return;
		}
		store.autoconnect.put({ ...autoconnect, saslPlain: { username: account, password: pending.password } });
	}

	handleVerifyClick(account, message) {
		this.openDialog("verify", { account, message });
	}

	handleVerifySubmit(code) {
		if (this.state.dialogData && this.state.dialogData.nickserv) {
			this.clients.get(this.state.dialogData.serverID)?.send({ command: "NICKSERV", params: ["CONFIRM", "REGISTER", code] });
			this.dismissDialog();
			return;
		}
		let serverID = State.getActiveServerID(this.state);
		let client = this.clients.get(serverID);
		// TODO: display verification status (pending/error) in dialog
		let promise = client.verifyAccount(this.state.dialogData.account, code).then(() => {
			this.dismissDialog();
		});
		this.setDialogLoading(promise);
	}

	hasBouncerServer() {
		for (let server of this.state.servers.values()) {
			if (server.isBouncer && !server.bouncerNetID && server.status === ServerStatus.REGISTERED) {
				return true;
			}
		}
		return false;
	}

	handleAddNetworkClick() {
		this.openDialog("network");
	}

	handleManageNetworkClick(serverID) {
		let server = this.state.servers.get(serverID);
		let bouncerNetID = server.bouncerNetID;
		let bouncerNetwork = this.state.bouncerNetworks.get(bouncerNetID);
		this.openDialog("network", {
			id: bouncerNetID,
			params: bouncerNetwork,
		});
	}

	async handleNetworkSubmit(attrs, autojoin) {
		let client = this.clients.values().next().value;

		this.dismissDialog();

		if (this.state.dialogData && this.state.dialogData.id) {
			if (Object.keys(attrs).length === 0) {
				return;
			}

			client.send({
				command: "BOUNCER",
				params: ["CHANGENETWORK", this.state.dialogData.id, irc.formatTags(attrs)],
			});
		} else {
			attrs = { ...attrs, tls: "1" };
			let id = await client.createBouncerNetwork(attrs);
			if (!autojoin) {
				return;
			}

			// By this point, bouncer-networks-notify should've advertised
			// the new network
			let serverID = this.serverFromBouncerNetwork(id);
			let newClient = this.clients.get(serverID);
			newClient.params.autojoin = [autojoin];

			this.switchToChannel = autojoin;
		}
	}

	handleNetworkRemove() {
		let client = this.clients.values().next().value;

		client.send({
			command: "BOUNCER",
			params: ["DELNETWORK", this.state.dialogData.id],
		});

		this.dismissDialog();
	}

	handleOpenSettingsClick(pane) {
		let showProtocolHandler = false;
		for (let [_id, client] of this.clients) {
			if (client.caps.enabled.has("soju.im/bouncer-networks")) {
				showProtocolHandler = true;
				break;
			}
		}

		let hasFilehost = Boolean(this.config.upload && this.config.upload.url);
		for (let [_id, client] of this.clients) {
			if (client.isupport.filehost()) {
				hasFilehost = true;
				break;
			}
		}

		this.openDialog("settings", { showProtocolHandler, hasFilehost, pane: typeof pane === "string" ? pane : null });
	}

	handleSettingsChange(settings) {
		let changed = {};
		for (let [k, v] of Object.entries(settings)) {
			if (JSON.stringify(v) !== JSON.stringify(this.defaultSettings[k])) {
				changed[k] = v;
			}
		}
		store.settings.put(changed);
		this.setState({ settings });
		applyTheme(settings.theme);
		applyDisplay(settings);
		this.lastDisplay = null;
	}

	handleThemeSwitcherChange(theme) {
		this.handleSettingsChange({ ...this.state.settings, theme });
	}

	handleSettingsDisconnect() {
		this.dismissDialog();
		this.disconnectAll();
	}

	handleSwitchSubmit(buf) {
		this.dismissDialog();
		if (buf) {
			this.switchBuffer(buf);
		}
	}

	handleWindowFocus() {
		if (this.state.activeBuffer) {
			// TODO: only do this if scrolled at the bottom
			this.markBufferAsRead(this.state.activeBuffer);
		}

		// When the user focuses gamja, send a PING to make sure we detect any
		// network errors ASAP

		let now = new Date();
		if (this.lastFocusPingDate && now.getTime() - this.lastFocusPingDate.getTime() < 15 * 1000) {
			return;
		}
		this.lastFocusPingDate = now;

		for (let client of this.clients.values()) {
			if (client.status === Client.Status.REGISTERED) {
				client.send({ command: "PING", params: ["gamja"] });
			}
		}
	}

	handleWindowHashChange() {
		if (window.location.hash === this.computeWindowHash()) {
			return;
		}

		let { host, entity } = parseWindowHash(window.location.hash);

		let serverID;
		if (host) {
			let bouncerNetID = this.findBouncerNetIDByHost(host);
			if (!bouncerNetID) {
				console.error(`No network found with host "${host}"`);
				return;
			}

			for (let [id, server] of this.state.servers) {
				if (server.bouncerNetID === bouncerNetID) {
					serverID = id;
					break;
				}
			}
		} else {
			for (let [id, server] of this.state.servers) {
				if (!server.bouncerNetID) {
					serverID = id;
					break;
				}
			}
		}

		let buf = State.getBuffer(this.state, { server: serverID, name: entity });
		if (!buf) {
			console.error(`No buffer found with entity "${entity || "<none>"}"`);
			return;
		}

		this.switchBuffer(buf.id);
	}

	// Keep the <html> display attributes in step with the active
	// conversation's effective settings (per-conversation overrides).
	componentDidUpdate() {
		let active = this.activeSettings();
		if (active !== this.lastDisplay || this.state.settings !== this.lastGlobal) {
			this.lastDisplay = active;
			this.lastGlobal = this.state.settings;
			applyDisplay(active, this.state.settings);
		}
	}

	componentDidMount() {
		this.typingPruneInterval = setInterval(() => this.pruneTyping(), 1000);
		this.baseTitle = document.title;
		setupKeybindings(this);
		window.addEventListener("focus", this.handleWindowFocus);
		window.addEventListener("hashchange", this.handleWindowHashChange);
		window.addEventListener("beforeunload", this.handleBeforeUnload);
		document.addEventListener("contextmenu", this.handleContextMenu);
	}

	handleBeforeUnload(event) {
		// Ask before a refresh/close drops the IRC connection ("confirmLeave": false disables it)
		if (this.config.confirmLeave === false) {
			return;
		}
		let connected = false;
		for (let client of this.clients.values()) {
			if (client.status !== Client.Status.DISCONNECTED) {
				connected = true;
				break;
			}
		}
		if (connected) {
			event.preventDefault();
			event.returnValue = "";
		}
	}

	componentWillUnmount() {
		clearInterval(this.typingPruneInterval);
		document.title = this.baseTitle;
		window.removeEventListener("focus", this.handleWindowFocus);
		window.removeEventListener("hashchange", this.handleWindowHashChange);
		window.removeEventListener("beforeunload", this.handleBeforeUnload);
		document.removeEventListener("contextmenu", this.handleContextMenu);
	}

	render() {
		if (this.state.loading) {
			let error = null;
			if (this.state.error) {
				error = html`<form><p class="error-text">${this.state.error}</p></form>`;
			}
			return html`<section id="connect">${error}</section>`;
		}

		let activeBuffer = null, activeServer = null, activeBouncerNetwork = null;
		if (this.state.buffers.get(this.state.activeBuffer)) {
			activeBuffer = this.state.buffers.get(this.state.activeBuffer);
			activeServer = this.state.servers.get(activeBuffer.server);

			let bouncerNetID = activeServer.bouncerNetID;
			if (bouncerNetID) {
				activeBouncerNetwork = this.state.bouncerNetworks.get(bouncerNetID);
			}
		}

		let activeClient = null;
		if (activeBuffer) {
			activeClient = this.clients.get(activeBuffer.server);
		}

		if (this.state.connectForm) {
			let status = activeServer ? activeServer.status : ServerStatus.DISCONNECTED;
			let connecting = status === ServerStatus.CONNECTING || status === ServerStatus.REGISTERING;
			return html`
				<section id="connect">
					<div class="connect-switchers">
						<${LanguageSwitcher}/>
						<${ThemeSwitcher}
							theme=${this.state.settings.theme}
							onChange=${this.handleThemeSwitcherChange}
						/>
					</div>
					<${ConnectForm}
						error=${this.state.error}
						params=${this.state.connectParams}
						auth=${this.config.server.auth}
						branding=${this.config.branding || null}
						connect=${this.config.connect || null}
						connecting=${connecting}
						onSubmit=${this.handleConnectSubmit}
					/>
				</section>
			`;
		}

		let bufferHeader = null;
		if (activeBuffer) {
			let activeUser = null;
			if (activeBuffer.type === BufferType.NICK) {
				activeUser = activeServer.users.get(activeBuffer.name);
			}

			bufferHeader = html`
				<section id="buffer-header" role="banner">
					${this.state.search === activeBuffer.id ? html`
						<${SearchBar}
							key=${activeBuffer.id}
							ref=${this.searchBar}
							onClose=${() => this.setState({ search: null })}
						/>
					` : null}
					<${BufferHeader}
						buffer=${activeBuffer}
						server=${activeServer}
						user=${activeUser}
						bouncerNetwork=${activeBouncerNetwork}
						onChannelClick=${this.handleChannelClick}
						onClose=${() => this.confirmClose(activeBuffer) && this.close(activeBuffer)}
						onJoin=${() => this.handleJoinClick(activeBuffer)}
						onCall=${this.config.call && this.config.call.url ? () => this.startCall(activeBuffer) : null}
						callQueries=${!this.config.call || this.config.call.queries !== false}
						onReconnect=${() => this.reconnect()}
						onAddNetwork=${this.handleAddNetworkClick}
						onManageNetwork=${() => this.handleManageNetworkClick(activeBuffer.server)}
						onOpenSettings=${this.handleOpenSettingsClick}
						onDisplayOptions=${() => this.openDialog("display-options", { server: activeBuffer.server, name: activeBuffer.name })}
						hasDisplayOverrides=${Boolean(this.state.bufferSettings[this.notifyKey(activeBuffer.server, activeBuffer.name)])}
					/>
				</section>
			`;
		}

		let memberList = null;
		if (activeBuffer && activeBuffer.type === BufferType.CHANNEL) {
			memberList = html`
				<section
					id="member-list"
					class=${this.state.openPanels.memberList ? "expand" : ""}
					role="complementary"
					aria-label=${t("Members list")}
				>
					<button
						class="expander"
						onClick=${this.toggleMemberList}
					>
						<span></span>
						<span></span>
					</button>
					<section>
						<section id="member-list-header">
							${tn(activeBuffer.members.size, "1 user", "{n} users")}
						</section>
						<${MemberList}
							members=${activeBuffer.members}
							users=${activeServer.users}
							bouncerNetwork=${activeBouncerNetwork}
							onNickClick=${this.handleNickClick}
							myMembership=${activeBuffer.members.get(this.clients.get(activeBuffer.server)?.nick) || ""}
							ignores=${this.state.ignores}
							onAction=${this.handleMemberAction}
						/>
					</section>
				</section>
			`;
		}

		let dialog = null;
		let dialogData = this.state.dialogData || {};
		let dialogBody;
		switch (this.state.dialog) {
		case "network":
			let isNew = !dialogData.id;
			let title = isNew ? t("Add network") : t("Edit network");
			dialog = html`
				<${Dialog} title=${title} onDismiss=${this.dismissDialog}>
					<${NetworkForm}
						onSubmit=${this.handleNetworkSubmit}
						onRemove=${this.handleNetworkRemove}
						params=${dialogData.params}
						autojoin=${dialogData.autojoin}
						isNew=${isNew}
					/>
				</>
			`;
			break;
		case "help":
			dialog = html`
				<${Dialog} title=${t("Help")} onDismiss=${this.dismissDialog}>
					<${Help} branding=${this.config.branding}/>
				</>
			`;
			break;
		case "whois": {
			let client = this.clients.get(dialogData.serverID);
			let who = (dialogData.replies.find((m) => m.command === irc.RPL_WHOISUSER) || { params: [] }).params[1] || dialogData.nick;
			dialog = html`
				<${Dialog} title=${t("Whois: {nick}", { nick: who })} onDismiss=${this.dismissDialog}>
					<${WhoisCard}
						nick=${who}
						user=${this.state.servers.get(dialogData.serverID)?.users.get(who)}
						replies=${dialogData.replies}
						notFound=${dialogData.notFound}
						memberships=${client ? client.isupport.membershipModes() : null}
						onChannelClick=${(e) => {
							this.dismissDialog(); this.handleChannelClick(e); 
						}}
						onJoin=${(channel) => {
							this.dismissDialog(); this.open(channel, dialogData.serverID); 
						}}
						onMessage=${() => {
							this.dismissDialog(); this.open(who, dialogData.serverID); 
						}}
					/>
				</>
			`;
			break;
		}
		case "nick":
			dialog = html`
				<${Dialog} title=${t("Change nickname")} onDismiss=${this.dismissDialog}>
					<${NickForm} nick=${dialogData.nick} onSubmit=${(nick) => {
						this.clients.get(dialogData.serverID)?.send({ command: "NICK", params: [nick] });
						this.dismissDialog();
					}}/>
				</>
			`;
			break;
		case "join":
			dialog = html`
				<${Dialog} title=${t("Join channel")} onDismiss=${this.dismissDialog}>
					<${JoinForm} channel=${dialogData.channel} onSubmit=${this.handleJoinSubmit}/>
				</>
			`;
			break;
		case "confirm-open-buffer":
			let client = this.clients.get(dialogData.server);
			let server = this.state.servers.get(dialogData.server);
			let bouncerNetwork = null;
			if (server.bouncerNetID) {
				bouncerNetwork = this.state.bouncerNetworks.get(server.bouncerNetID);
			}
			dialog = html`
				<${Dialog} title=${t("Open buffer")}>
					<${ConfirmOpenBuffer}
						name=${dialogData.name}
						client=${client}
						server=${server}
						bouncerNetwork=${bouncerNetwork}
						onSubmit=${this.handleConfirmOpenBufferSubmit}
					/>
				</>
			`;
			break;
		case "auth":
			if (dialogData.loading) {
				dialogBody = html`<p>${t("Logging in…")}</p>`;
			} else {
				dialogBody = html`
					<${AuthForm} username=${dialogData.username} onSubmit=${this.handleAuthSubmit}/>
				`;
			}
			dialog = html`
				<${Dialog} title=${t("Login to {name}", { name: getServerName(activeServer, activeBouncerNetwork) })} onDismiss=${this.dismissDialog}>
					${dialogBody}
				</>
			`;
			break;
		case "register":
			if (dialogData.loading) {
				dialogBody = html`<p>${t("Creating account…")}</p>`;
			} else {
				dialogBody = html`
					<${RegisterForm} emailRequired=${dialogData.emailRequired} noEmail=${dialogData.noEmail} nick=${dialogData.nick} onSubmit=${this.handleRegisterSubmit}/>
				`;
			}
			dialog = html`
				<${Dialog} title=${t("Register a new {name} account", { name: getServerName(activeServer, activeBouncerNetwork) })} onDismiss=${this.dismissDialog}>
					${dialogBody}
				</>
			`;
			break;
		case "verify":
			if (dialogData.loading) {
				dialogBody = html`<p>${t("Verifying account…")}</p>`;
			} else {
				dialogBody = html`
					<${VerifyForm} account=${dialogData.account} message=${dialogData.message} nickserv=${dialogData.nickserv} onSubmit=${this.handleVerifySubmit}/>
				`;
			}
			dialog = html`
				<${Dialog} title=${t("Verify {name} account", { name: getServerName(activeServer, activeBouncerNetwork) })} onDismiss=${this.dismissDialog}>
					${dialogBody}
				</>
			`;
			break;
		case "settings":
			dialog = html`
				<${Dialog} title=${t("Settings")} onDismiss=${this.dismissDialog}>
					<${SettingsForm}
						settings=${this.state.settings}
						showProtocolHandler=${dialogData.showProtocolHandler}
						hasFilehost=${dialogData.hasFilehost}
						avatar=${this.avatarSettingsProps()}
						ignores=${this.state.ignores}
						pane=${dialogData.pane}
						onIgnore=${(mask) => this.addIgnore(mask)}
						onUnignore=${this.removeIgnore}
						onChange=${this.handleSettingsChange}
						onDisconnect=${this.handleSettingsDisconnect}
						onClose=${this.dismissDialog}
					/>
				</>
			`;
			break;
		case "channel-modes": {
			let buf = this.state.buffers.get(dialogData.id);
			let client = buf && this.clients.get(buf.server);
			if (!client) {
				break;
			}
			let mine = buf.members.get(client.nick) || "";
			dialog = html`
				<${Dialog} title=${t("Modes of {channel}", { channel: buf.name })} onDismiss=${this.dismissDialog}>
					<${ChannelModes}
						buffer=${buf}
						chanModes=${client.isupport.chanModes()}
						canEdit=${/[~&@%]/.test(mine)}
						onRefresh=${() => {
							this.quietModeQueries.set(buf.server + " " + buf.name.toLowerCase(), Date.now());
							client.send({ command: "MODE", params: [buf.name] });
						}}
						onMode=${(change, arg) => {
							let params = [buf.name, change];
							if (arg) {
								params.push(arg);
							}
							client.send({ command: "MODE", params });
						}}
					/>
				</>
			`;
			break;
		}
		case "display-options":
			dialog = html`
				<${Dialog} title=${t("Display options")} onDismiss=${this.dismissDialog}>
					<${BufferSettingsForm}
						name=${dialogData.name}
						effective=${this.effectiveSettings(dialogData.server, dialogData.name)}
						global=${this.state.settings}
						onSave=${(overrides) => {
							this.setBufferSettings(dialogData.server, dialogData.name, overrides);
							this.dismissDialog();
						}}
						onReset=${() => {
							this.setBufferSettings(dialogData.server, dialogData.name, null);
							this.dismissDialog();
						}}
						onClose=${this.dismissDialog}
					/>
				</>
			`;
			break;
		case "switch":
			dialog = html`
				<${Dialog} title=${t("Switch to a channel or user")} onDismiss=${this.dismissDialog}>
					<${SwitcherForm}
						buffers=${this.state.buffers}
						servers=${this.state.servers}
						bouncerNetworks=${this.state.bouncerNetworks}
						onSubmit=${this.handleSwitchSubmit}/>
				</>
			`;
			break;
		}

		let error = null;
		if (this.state.error) {
			error = html`
				<div id="error-msg" role="alert">
					${this.state.error}
					${" "}
					<button onClick=${this.handleDismissError}>×</button>
				</div>
			`;
		}

		let composerReadOnly = false;
		if (activeServer && activeServer.status !== ServerStatus.REGISTERED) {
			composerReadOnly = true;
		}

		let commandOnly = false;
		let privmsgMaxLen;
		if (activeBuffer && activeBuffer.type === BufferType.SERVER) {
			commandOnly = true;
		} else if (activeBuffer) {
			let client = this.clients.get(activeBuffer.server);
			privmsgMaxLen = irc.getMaxPrivmsgLen(client.isupport, client.nick, activeBuffer.name);
		}

		// Our membership prefix in the active channel (e.g. "@"), for the
		// nick shown next to the composer.
		let composerNickPrefix = "";
		if (activeClient && activeBuffer && activeBuffer.type === BufferType.CHANNEL) {
			let membership = activeBuffer.members.get(activeClient.nick);
			if (membership) {
				composerNickPrefix = membership[0];
			}
		}

		let drawerBackdrop = null;
		if (this.state.openPanels.bufferList || this.state.openPanels.memberList) {
			drawerBackdrop = html`
				<button
					type="button"
					class="drawer-backdrop"
					aria-label=${t("Close panel")}
					onClick=${() => {
						this.closeBufferList();
						this.closeMemberList();
					}}
				></button>
			`;
		}

		let app = html`
			<section
				id="buffer-list"
				class=${this.state.openPanels.bufferList ? "expand" : ""}
			>
				<${BufferList}
					header=${html`
						${this.config.branding && this.config.branding.sidebarLogo ? html`<${Logo} branding=${this.config.branding} className="brand-sidebar"/>` : null}
				${this.config.radio && Array.isArray(this.config.radio.stations) ? html`
					<${Radio}
						config=${this.config.radio}
						onChannelClick=${(ch) => {
							let server = State.getActiveServerID(this.state) || this.state.servers.keys().next().value;
							if (server !== undefined) {
								this.open(ch, server);
							}
						}}
					/>
				` : null}
					`}
					buffers=${this.state.buffers}
					servers=${this.state.servers}
					bouncerNetworks=${this.state.bouncerNetworks}
					activeBuffer=${this.state.activeBuffer}
					collapsedNetworks=${this.state.collapsedNetworks}
					onBufferClick=${this.handleBufferListClick}
					onBufferClose=${this.handleBufferListClose}
					onToggleNetworkCollapse=${this.handleToggleNetworkCollapse}
					isMuted=${(buf) => this.getNotifyLevel(buf.server, buf.name) === "mute"}
					hideCount=${(buf) => this.effectiveSettings(buf.server, buf.name).unreadCounts === false}
					showAddNetwork=${this.hasBouncerServer()}
					onAddNetwork=${this.handleAddNetworkClick}
				/>
				<button
					class="expander"
					onClick=${this.toggleBufferList}
				>
					<span></span>
					<span></span>
				</button>
			</section>
			${bufferHeader}
			<${ScrollManager}
				target=${this.buffer}
				stickTo=".logline"
				scrollKey=${this.state.activeBuffer}
				onScrollTop=${this.handleBufferScrollTop}
			>
				<section id="buffer" ref=${this.buffer} tabindex="-1" role="log">
					<${Buffer}
						buffer=${activeBuffer}
						server=${activeServer}
						bouncerNetwork=${activeBouncerNetwork}
						settings=${this.state.settings}
						onChannelClick=${this.handleChannelClick}
						onNickClick=${this.handleNickClick}
						onAuthClick=${() => this.handleAuthClick(activeBuffer.server)}
						onRegisterClick=${() => this.handleRegisterClick(activeBuffer.server)}
						onVerifyClick=${this.handleVerifyClick}
					/>
				</section>
			</>
			${memberList}
			${drawerBackdrop}
			<${Composer}
				ref=${this.composer}
				client=${activeClient}
				buffer=${activeBuffer}
				upload=${this.config.upload || null}
				readOnly=${composerReadOnly}
				onSubmit=${this.handleComposerSubmit}
				onError=${this.showError}
				autocomplete=${this.autocomplete}
				commandOnly=${commandOnly}
				maxLen=${privmsgMaxLen}
				nick=${activeClient ? activeClient.nick : null}
				matchNicks=${(prefix) => this.matchMemberNicks(prefix)}
				suggestAsYouType=${this.activeSettings().suggestAsYouType !== false}
				suggestAt=${this.state.settings.suggestAt !== false}
				confirmLongMessages=${this.state.settings.confirmLongMessages !== false}
				onTyping=${(state) => this.sendTyping(state)}
				typingNicks=${this.activeTypingNicks()}
				nickPrefix=${composerNickPrefix}
				onOwnNickClick=${(event) => this.handleOwnNickClick(event)}
				userModes=${activeServer ? activeServer.userModes : ""}
			/>
			${this.state.call ? html`
				<${CallWindow}
					key=${this.state.call.url}
					title=${this.state.call.name}
					url=${this.state.call.url}
					onClose=${() => this.setState({ call: null })}
				/>
			` : null}
			${dialog}
			${this.state.contextMenu ? html`
				<${ContextMenu}
					...${this.state.contextMenu}
					onClose=${() => this.setState({ contextMenu: null })}
				/>
			` : null}
			${error}
		`;

		return html`
			<${SettingsContext.Provider} value=${this.activeSettings()}>
				${app}
			</>
		`;
	}
}
