import { html, Component } from "../lib/index.js";
import { strip as stripANSI } from "../lib/ansi.js";
import Membership from "./membership.js";
import Avatar from "./avatar.js";
import * as irc from "../lib/irc.js";

class MemberItem extends Component {
	constructor(props) {
		super(props);

		this.handleClick = this.handleClick.bind(this);
	}

	shouldComponentUpdate(nextProps) {
		return this.props.nick !== nextProps.nick
			|| this.props.membership !== nextProps.membership
			|| this.props.user !== nextProps.user;
	}

	handleClick(event) {
		event.preventDefault();
		this.props.onClick();
	}

	render() {
		let title;
		let user = this.props.user;
		let classes = ["nick"];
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
				title += `\nAuthenticated as ${user.account}`;
			}

			if (user.away) {
				classes.push("away");
				title += "\nAway";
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
					onClick=${this.handleClick}
				>
					<${Avatar} nick=${this.props.nick}/>
					<${Membership} value=${this.props.membership}/>
					${this.props.nick}
				</a>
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

// Membership ranks, highest first; "" is everyone else.
const RANKS = [
	{ prefix: "~", name: "owner", label: "Owners" },
	{ prefix: "&", name: "admin", label: "Admins" },
	{ prefix: "@", name: "operator", label: "Ops" },
	{ prefix: "%", name: "halfop", label: "Halfops" },
	{ prefix: "+", name: "voice", label: "Voiced" },
	{ prefix: "", name: "member", label: "Members" },
];

export default class MemberList extends Component {
	shouldComponentUpdate(nextProps) {
		return this.props.members !== nextProps.members
			|| this.props.users !== nextProps.users;
	}

	render() {
		let item = ([nick, membership]) => html`
			<${MemberItem}
				key=${nick}
				nick=${nick}
				membership=${membership}
				user=${this.props.users.get(nick)}
				bouncerNetwork=${this.props.bouncerNetwork}
				onClick=${() => this.props.onNickClick(nick)}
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
