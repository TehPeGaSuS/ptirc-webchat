import { html, Component } from "../lib/index.js";
import formatMessage from "../lib/format.js";
import { BufferType, ServerStatus, getServerName } from "../state.js";
import * as irc from "../lib/irc.js";
import { t } from "../lib/i18n.js";

const UserStatus = {
	HERE: "here",
	GONE: "gone",
	OFFLINE: "offline",
};

function NickStatus(props) {
	let textMap = {
		[UserStatus.HERE]: "User is online",
		[UserStatus.GONE]: "User is away",
		[UserStatus.OFFLINE]: "User is offline",
	};
	let text = t(textMap[props.status]);
	return html`<span class="status status-${props.status}" title=${text}>●</span>`;
}

// The topic/description line. On phones CSS clamps it to one line with an
// ellipsis; tapping it toggles the full text. Taps on links inside it are
// left alone.
class Description extends Component {
	state = { expanded: false };

	constructor(props) {
		super(props);
		this.handleClick = this.handleClick.bind(this);
		this.handleKeyDown = this.handleKeyDown.bind(this);
		this.handleDocumentClick = this.handleDocumentClick.bind(this);
	}

	componentDidUpdate(prevProps, prevState) {
		if (this.state.expanded && !prevState.expanded) {
			document.addEventListener("click", this.handleDocumentClick);
		} else if (!this.state.expanded && prevState.expanded) {
			document.removeEventListener("click", this.handleDocumentClick);
		}
	}

	componentWillUnmount() {
		document.removeEventListener("click", this.handleDocumentClick);
	}

	// A tap anywhere outside the topic closes the panel.
	handleDocumentClick(event) {
		if (!event.target.closest(".description, .description-panel")) {
			this.setState({ expanded: false });
		}
	}

	handleClick(event) {
		if (event.target.closest("a")) {
			return;
		}
		this.setState((state) => ({ expanded: !state.expanded }));
	}

	handleKeyDown(event) {
		if (event.key === "Enter" || event.key === " ") {
			event.preventDefault();
			this.setState((state) => ({ expanded: !state.expanded }));
		}
	}

	render() {
		// On phones the full text opens in a separate full-width panel under
		// the header (see style.css); desktop CSS never shows the panel.
		let panel = null;
		if (this.state.expanded) {
			panel = html`
				<div class="description-panel" onClick=${this.handleClick}>
					${this.props.children}
				</div>
			`;
		}
		return html`
			<div
				class="description"
				tabindex="0"
				aria-expanded=${this.state.expanded}
				onClick=${this.handleClick}
				onKeyDown=${this.handleKeyDown}
			>${this.props.children}</div>
			${panel}
		`;
	}
}

// The header's action buttons. On phones (CSS) they fold into a "⋮" menu
// so the title keeps its room; on wider screens the menu button is hidden
// and the actions show inline as before.
class HeaderActions extends Component {
	state = { open: false };

	constructor(props) {
		super(props);
		this.handleDocumentClick = this.handleDocumentClick.bind(this);
	}

	componentDidUpdate(prevProps, prevState) {
		if (this.state.open && !prevState.open) {
			document.addEventListener("click", this.handleDocumentClick);
		} else if (!this.state.open && prevState.open) {
			document.removeEventListener("click", this.handleDocumentClick);
		}
	}

	componentWillUnmount() {
		document.removeEventListener("click", this.handleDocumentClick);
	}

	handleDocumentClick(event) {
		if (!event.target.closest(".header-menu-button")) {
			// Clicks on a menu item (a button) or outside close the menu;
			// a select stays open until its value changes.
			if (event.target.closest(".actions select")) {
				return;
			}
			this.setState({ open: false });
		}
	}

	render() {
		return html`
			<button
				type="button"
				class="header-menu-button"
				aria-label=${t("More actions")}
				aria-expanded=${this.state.open}
				onClick=${() => this.setState((s) => ({ open: !s.open }))}
			>⋮</button>
			<div
				class="actions${this.state.open ? " open" : ""}"
				onChange=${() => this.setState({ open: false })}
			>${this.props.children}</div>
		`;
	}
}

export default function BufferHeader(props) {
	let fullyConnected = props.server.status === ServerStatus.REGISTERED;
	if (props.bouncerNetwork) {
		fullyConnected = fullyConnected && props.bouncerNetwork.state === "connected";
	}

	let settingsButton = html`
		<button
			key="settings"
			onClick="${props.onOpenSettings}"
		>${t("Settings")}</button>
	`;

	let description = null, actions = [];
	let callButton = html`
		<button
			key="call"
			title=${t("Start a call and post its link here")}
			onClick=${props.onCall}
		>${t("Call")}</button>
	`;
	// Per-conversation display options (notifications, events, embeds...).
	let displayOptionsButton = html`
		<button
			key="display-options"
			class=${props.hasDisplayOverrides ? "has-overrides" : ""}
			title=${t("Display options for this conversation")}
			onClick=${props.onDisplayOptions}
		>${t("Display options")}</button>
	`;

	switch (props.buffer.type) {
	case BufferType.SERVER:
		switch (props.server.status) {
		case ServerStatus.DISCONNECTED:
			description = t("Disconnected");
			break;
		case ServerStatus.CONNECTING:
			description = t("Connecting...");
			break;
		case ServerStatus.REGISTERING:
			description = t("Logging in...");
			break;
		case ServerStatus.REGISTERED:
			if (props.bouncerNetwork) {
				switch (props.bouncerNetwork.state) {
				case "disconnected":
					description = t("Bouncer disconnected from network");
					if (props.bouncerNetwork.error) {
						description += ": " + props.bouncerNetwork.error;
					}
					break;
				case "connecting":
					description = t("Bouncer connecting to network...");
					break;
				case "connected":
					// host can be undefined e.g. when using UNIX domain sockets
					description = props.bouncerNetwork.host ? t("Connected to {host}", { host: props.bouncerNetwork.host }) : t("Connected to network");
					break;
				}
			} else if (props.buffer.serverInfo) {
				let serverInfo = props.buffer.serverInfo;
				description = t("Connected to {host}", { host: serverInfo.name });
			} else {
				description = t("Connected");
			}
			break;
		}

		let joinButton = html`
			<button
				key="join"
				onClick=${props.onJoin}
			>${t("Join channel")}</button>
		`;
		let reconnectButton = html`
			<button
				key="reconect"
				onClick=${props.onReconnect}
			>${t("Reconnect")}</button>
		`;

		if (props.server.isBouncer) {
			if (props.server.bouncerNetID) {
				if (fullyConnected) {
					actions.push(joinButton);
				}
				if (props.server.status === ServerStatus.REGISTERED) {
					actions.push(html`
						<button
							key="manage"
							onClick=${props.onManageNetwork}
						>${t("Manage network")}</button>
					`);
				}
				actions.push(settingsButton);
			} else {
				if (fullyConnected) {
					actions.push(html`
						<button
							key="add"
							onClick=${props.onAddNetwork}
						>${t("Add network")}</button>
					`);
				} else if (props.server.status === ServerStatus.DISCONNECTED) {
					actions.push(reconnectButton);
				}
				actions.push(settingsButton);
			}
		} else {
			if (fullyConnected) {
				actions.push(joinButton);
			} else if (props.server.status === ServerStatus.DISCONNECTED) {
				actions.push(reconnectButton);
			}
			actions.push(settingsButton);
		}
		break;
	case BufferType.CHANNEL:
		if (props.buffer.topic) {
			description = formatMessage(props.buffer.topic, props.onChannelClick);
		}
		if (props.buffer.joined) {
			if (props.onCall) {
				actions.push(callButton);
			}
			actions.push(html`
				<button
					key="part"
					class="danger"
					onClick=${props.onClose}
				>${t("Leave")}</button>
			`);
		} else {
			if (fullyConnected) {
				actions.push(html`
					<button
						key="join"
						onClick=${props.onJoin}
					>${t("Join")}</button>
				`);
			}
			actions.push(html`
				<button
					key="part"
					class="danger"
					onClick=${props.onClose}
				>${t("Close")}</button>
			`);
		}
		actions.push(displayOptionsButton);
		actions.push(settingsButton);
		break;
	case BufferType.NICK:
		if (props.user) {
			let status = UserStatus.HERE;
			if (props.user.offline) {
				status = UserStatus.OFFLINE;
			} else if (props.user.away) {
				status = UserStatus.GONE;
			}

			let realname = props.buffer.name;
			if (irc.isMeaningfulRealname(props.user.realname, props.buffer.name)) {
				realname = formatMessage(props.user.realname || "", props.onChannelClick);
			}

			let details = [];
			if (props.user.username && props.user.hostname) {
				details.push(`${props.user.username}@${props.user.hostname}`);
			}
			if (props.user.account) {
				let desc = t("This user is verified and has logged in to the server with the account {account}.", { account: props.user.account });
				let item;
				if (props.user.account === props.buffer.name) {
					item = t("authenticated");
				} else {
					item = t("authenticated as {account}", { account: props.user.account });
				}
				details.push(html`<abbr title=${desc}>${item}</abbr>`);
			} else if (props.server.reliableUserAccounts) {
				// If the server supports MONITOR and WHOX, we can faithfully
				// keep user.account up-to-date for user queries
				let desc = t("This user has not been verified and is not logged in.");
				details.push(html`<abbr title=${desc}>${t("unauthenticated")}</abbr>`);
			}
			if (props.user.operator) {
				let desc = t("This user is a server operator, they have administrator privileges.");
				details.push(html`<abbr title=${desc}>${t("server operator")}</abbr>`);
			}
			if (props.user.bot) {
				let desc = t("This user is an automated bot.");
				details.push(html`<abbr title=${desc}>${t("bot")}</abbr>`);
			}
			details = details.map((item, i) => {
				if (i === 0) {
					return item;
				}
				return [", ", item];
			});
			if (details.length > 0) {
				details = ["(", details, ")"];
			}

			description = html`<${NickStatus} status=${status}/> ${realname} ${details}`;
		}

		if (props.onCall && props.callQueries && fullyConnected) {
			actions.push(callButton);
		}
		actions.push(html`
			<button
				key="close"
				class="danger"
				onClick=${props.onClose}
			>${t("Close")}</button>
		`);
		actions.push(displayOptionsButton);
		actions.push(settingsButton);
		break;
	}

	let name = props.buffer.name;
	if (props.buffer.type === BufferType.SERVER) {
		name = getServerName(props.server, props.bouncerNetwork);
	}

	return html`
		<div class="title">${name}</div>
		${description ? html`<${Description} key=${props.buffer.id}>${description}</${Description}>` : null}
		<${HeaderActions} key=${props.buffer.id}>${actions}</${HeaderActions}>
	`;
}
