import { html, Component } from "../lib/index.js";
import { strip as stripANSI } from "../lib/ansi.js";
import Membership from "./membership.js";
import Avatar from "./avatar.js";
import * as irc from "../lib/irc.js";
import { normalizeIgnoreMask } from "../lib/usermask.js";
import { t } from "../lib/i18n.js";

// Actions offered for a nick; op ones only when we hold the rank.
export function memberActions(nick, membership, myMembership, ignored) {
	let items = [
		["query", t("Private message")],
		["whois", t("Whois")],
		["mention", t("Mention")],
		ignored ? ["unignore", t("Unignore")] : ["ignore", t("Ignore")],
	];
	let isOp = /[~&@]/.test(myMembership);
	let isHalfop = isOp || myMembership.includes("%");
	if (isHalfop) {
		items.push(null);
		if (isOp) {
			items.push(membership.includes("@") ? ["deop", t("Remove op")] : ["op", t("Give op")]);
			items.push(membership.includes("%") ? ["dehalfop", t("Remove halfop")] : ["halfop", t("Give halfop")]);
		}
		items.push(membership.includes("+") ? ["devoice", t("Remove voice")] : ["voice", t("Give voice")]);
		items.push(["kick", t("Kick"), true]);
		items.push(["ban", t("Ban"), true]);
		items.push(["kickban", t("Kick + ban"), true]);
	}
	return items;
}

class MemberMenu extends Component {
	ref = null;

	constructor(props) {
		super(props);
		this.handleDocumentClick = this.handleDocumentClick.bind(this);
		this.handleKeyDown = this.handleKeyDown.bind(this);
	}

	componentDidMount() {
		// Next tick, so the click that opened the menu doesn't close it.
		setTimeout(() => document.addEventListener("click", this.handleDocumentClick), 0);
		document.addEventListener("keydown", this.handleKeyDown);
	}

	componentWillUnmount() {
		document.removeEventListener("click", this.handleDocumentClick);
		document.removeEventListener("keydown", this.handleKeyDown);
	}

	handleDocumentClick(event) {
		if (!event.target.closest(".member-menu")) {
			this.props.onClose();
		}
	}

	handleKeyDown(event) {
		if (event.key === "Escape") {
			this.props.onClose();
		}
	}

	render() {
		let items = memberActions(this.props.nick, this.props.membership, this.props.myMembership, this.props.ignored);
		return html`
			<div class="member-menu" role="menu">
				<div class="member-menu-title">${this.props.nick}</div>
				${items.map((item, i) => item ? html`
					<button
						type="button"
						role="menuitem"
						key=${item[0]}
						class=${["kick", "ban", "kickban"].includes(item[0]) ? "danger" : ""}
						onClick=${(event) => {
							event.preventDefault();
							event.stopPropagation();
							this.props.onClose();
							this.props.onAction(item[0], this.props.nick);
						}}
					>${item[1]}</button>
				` : html`<hr key=${"sep" + i}/>`)}
			</div>
		`;
	}
}

class MemberItem extends Component {
	constructor(props) {
		super(props);

		this.handleClick = this.handleClick.bind(this);
	}

	shouldComponentUpdate(nextProps) {
		return this.props.nick !== nextProps.nick
			|| this.props.membership !== nextProps.membership
			|| this.props.user !== nextProps.user
			|| this.props.menuOpen !== nextProps.menuOpen
			|| this.props.myMembership !== nextProps.myMembership
			|| this.props.ignored !== nextProps.ignored;
	}

	handleClick(event) {
		event.preventDefault();
		this.props.onClick();
	}

	render() {
		let title;
		let user = this.props.user;
		let classes = ["nick"];
		if (this.props.ignored) {
			classes.push("ignored");
		}
		if (user) {
			let mask = "";
			if (user.username && user.hostname) {
				mask = `${user.username}@${user.hostname}`;
			}

			if (irc.isMeaningfulRealname(user.realname, this.props.nick)) {
				title = stripANSI(user.realname);
				if (mask) {
					title = `${title} (${mask})`;
				}
			} else {
				title = mask;
			}

			if (user.account) {
				title += "\n" + t("Authenticated as {account}", { account: user.account });
			}

			if (user.away) {
				classes.push("away");
				title += "\n" + t("Away");
			}
		}

		let url = irc.formatURL({
			host: this.props.bouncerNetwork?.host,
			entity: this.props.nick,
			enttype: "user",
		});

		return html`
			<li>
				<a
					href=${url}
					class=${classes.join(" ")}
					title=${title}
					data-nick=${this.props.nick}
					onClick=${this.handleClick}
				>
					<${Avatar} nick=${this.props.nick} user=${this.props.user}/>
					<${Membership} value=${this.props.membership}/>
					${this.props.nick}
				</a>
				${this.props.menuOpen ? html`
					<${MemberMenu}
						nick=${this.props.nick}
						membership=${this.props.membership || ""}
						myMembership=${this.props.myMembership || ""}
						ignored=${this.props.ignored}
						onAction=${this.props.onAction}
						onClose=${this.props.onMenuClose}
					/>
				` : null}
			</li>
		`;
	}
}

function sortMembers(a, b) {
	let [nickA, membA] = a, [nickB, membB] = b;

	const prefixPrivs = ["~", "&", "@", "%", "+"]; // TODO: grab it from ISUPPORT PREFIX
	let i = prefixPrivs.indexOf(membA[0]), j = prefixPrivs.indexOf(membB[0]);
	if (i < 0) {
		i = prefixPrivs.length;
	}
	if (j < 0) {
		j = prefixPrivs.length;
	}
	if (i !== j) {
		return i - j;
	}

	return nickA.localeCompare(nickB);
}

// Membership ranks, highest first; "" is everyone else. Labels stay in
// English in every language: they are IRC terms people know.
const RANKS = [
	{ prefix: "~", name: "owner", label: "Owners" },
	{ prefix: "&", name: "admin", label: "Admins" },
	{ prefix: "@", name: "operator", label: "Ops" },
	{ prefix: "%", name: "halfop", label: "Halfops" },
	{ prefix: "+", name: "voice", label: "Voiced" },
	{ prefix: "", name: "member", label: "Members" },
];

export default class MemberList extends Component {
	state = { menuNick: null };

	shouldComponentUpdate(nextProps, nextState) {
		return this.props.members !== nextProps.members
			|| this.props.users !== nextProps.users
			|| this.props.myMembership !== nextProps.myMembership
			|| this.props.ignores !== nextProps.ignores
			|| this.state.menuNick !== nextState.menuNick;
	}

	render() {
		let ignored = new Set((this.props.ignores || []).map((m) => m.toLowerCase()));
		let closeMenu = () => this.setState({ menuNick: null });
		let item = ([nick, membership]) => html`
			<${MemberItem}
				key=${nick}
				nick=${nick}
				membership=${membership}
				user=${this.props.users.get(nick)}
				bouncerNetwork=${this.props.bouncerNetwork}
				myMembership=${this.props.myMembership}
				ignored=${ignored.has(normalizeIgnoreMask(nick).toLowerCase())}
				menuOpen=${this.state.menuNick === nick}
				onAction=${this.props.onAction}
				onMenuClose=${closeMenu}
				onClick=${() => {
					if (this.props.onAction) {
						this.setState((st) => ({ menuNick: st.menuNick === nick ? null : nick }));
					} else {
						this.props.onNickClick(nick);
					}
				}}
			/>
		`;
		let sorted = Array.from(this.props.members).sort(sortMembers);

		// Grouped by highest rank, IRCCloud style: a coloured band per
		// group with "OPS   @ 3" headers. The flat list stays available.
		let groups = new Map(RANKS.map((rank) => [rank.prefix, []]));
		for (let entry of sorted) {
			let prefix = entry[1] ? entry[1][0] : "";
			(groups.get(prefix) || groups.get("")).push(entry);
		}
		let grouped = RANKS.filter((rank) => groups.get(rank.prefix).length > 0).map((rank) => html`
			<li class="member-group" data-rank=${rank.name} key=${"group-" + rank.name}>
				<div class="member-group-header">
					<span>${rank.label}</span>
					<span>${rank.prefix ? rank.prefix + " " : ""}${groups.get(rank.prefix).length}</span>
				</div>
				<ul>${groups.get(rank.prefix).map(item)}</ul>
			</li>
		`);

		return html`
			<ul class="member-list-flat">${sorted.map(item)}</ul>
			<ul class="member-list-grouped">${grouped}</ul>
		`;
	}
}
