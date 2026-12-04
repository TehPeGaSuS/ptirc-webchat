import { html, Component, createContext } from "../lib/index.js";
import linkify from "../lib/linkify.js";
import formatMessage from "../lib/format.js";
import Previews from "./previews.js";
import * as irc from "../lib/irc.js";
import { strip as stripANSI } from "../lib/ansi.js";
import { describeNumeric } from "../lib/numerics.js";
import { formatDay, formatDateTime, formatTimestamp } from "../lib/datefmt.js";
import { BufferType, ServerStatus, BufferEventsDisplayMode, getMessageURL, isMessageBeforeReceipt, SettingsContext } from "../state.js";
import * as store from "../store.js";
import Membership from "./membership.js";
import Avatar, { djb2 } from "./avatar.js";
import { t, tx } from "../lib/i18n.js";


function Nick(props) {
	function handleClick(event) {
		event.preventDefault();
		props.onClick();
	}

	let title;
	if (props.user && irc.isMeaningfulRealname(props.user.realname, props.nick)) {
		title = stripANSI(props.user.realname);
	}

	let url = irc.formatURL({ host: props.bouncerNetwork?.host, entity: props.nick, enttype: "user" });
	let colorIndex = djb2(props.nick) % 16 + 1;
	return html`
		<a
			href=${url}
			title=${title}
			class="nick nick-${colorIndex}"
			data-nick=${props.nick}
			onClick=${handleClick}
		>${props.nick}</a>
	`;
}

function _Timestamp({ date, url, showSeconds, clock24 }) {
	if (!date) {
		let timestamp = "--:--";
		if (showSeconds) {
			timestamp += ":--";
		}
		return html`<span class="timestamp" aria-hidden="true">${timestamp}</span>`;
	}

	let hours = date.getHours();
	let suffix = "";
	if (!clock24) {
		suffix = hours < 12 ? " AM" : " PM";
		hours = hours % 12 || 12;
	}
	let hh = clock24 ? hours.toString().padStart(2, "0") : hours.toString();
	let mm = date.getMinutes().toString().padStart(2, "0");
	let timestamp = `${hh}:${mm}`;
	if (showSeconds) {
		let ss = date.getSeconds().toString().padStart(2, "0");
		timestamp += ":" + ss;
	}
	timestamp += suffix;
	return html`
		<a
			href=${url}
			class="timestamp"
			title=${formatDateTime(date)}
			onClick=${(event) => event.preventDefault()}
		>
			${timestamp}
		</a>
	`;
}

// The server's user map, provided by Buffer. Message lines don't re-render
// once drawn (shouldComponentUpdate), but context consumers still do: real
// names learned after history was drawn (WHO, extended-join) then show up
// without re-rendering every line.
const UsersContext = createContext(null);

function Realname({ nick }) {
	return html`
		<${UsersContext.Consumer}>
			${(users) => {
				let user = users ? users.get(nick) : null;
				let realname = user && user.realname ? stripANSI(user.realname).trim() : "";
				// Skip unknown names and ones that are just the nick again.
				if (!realname || !irc.isMeaningfulRealname(user.realname, nick) || realname.toLowerCase() === nick.toLowerCase()) {
					return null;
				}
				return html`<span class="realname">${formatMessage(user.realname.trim())}</span>`;
			}}
		</>
	`;
}

// The channel's member map (null outside channels), for the same reason:
// a sender's mode symbol and presence change after their lines are drawn.
const MembersContext = createContext(null);

// Nick with its current mode symbol; greyed with "offline" when the
// sender is no longer in the channel (WeeChat's chat_nick_offline).
function SenderNick({ nick, children }) {
	return html`
		<${MembersContext.Consumer}>
			${(members) => {
				let membership = members ? members.get(nick) : null;
				let offline = members !== null && members.size > 0 && !members.has(nick);
				return html`<span class="nick-with-mode${offline ? " offline" : ""}" title=${offline ? t("Not in the channel") : null}>${membership ? html`<${Membership} value=${membership[0]}/>` : null}${children}</span>`;
			}}
		</>
	`;
}

// The sender's real name, shown greyed after the nick in the extended
// layout when "Show real names" is on (CSS).
function realnameOf(server, nick) {
	return html`<${Realname} nick=${nick}/>`;
}

// " (user@host)" after a nick in join/part/quit lines, when known.
function userHost(prefix) {
	if (!prefix || !prefix.user || !prefix.host) {
		return null;
	}
	return html` <span class="userhost">(${prefix.user}@${prefix.host})</span>`;
}

// " (reason)" for part/quit lines, with mIRC formatting and links.
function eventReason(reason, onChannelClick) {
	if (!reason) {
		return null;
	}
	return html` <span class="event-reason"><span class="ev-paren">(</span>${formatMessage(reason, onChannelClick)}<span class="ev-paren">)</span></span>`;
}

function Timestamp(props) {
	return html`
		<${SettingsContext.Consumer}>
			${(settings) => html`
				<${_Timestamp} ...${props} showSeconds=${settings.secondsInTimestamps} clock24=${settings.clock24 !== false}/>
			`}
		</>
	`;
}

/**
 * Check whether a message can be folded.
 *
 * Unimportant and noisy messages that may clutter the discussion should be
 * folded.
 */
// "+o" -> "opped", "-q" -> "demoted from owner", ...
const MEMBERSHIP_VERBS = {
	"~": ["promoted to owner", "demoted from owner"],
	"&": ["promoted to admin", "demoted from admin"],
	"@": ["opped", "deopped"],
	"%": ["halfopped", "dehalfopped"],
	"+": ["voiced", "devoiced"],
};

// Parses a channel MODE that only changes memberships (+o, -v, +qo ...).
// Returns [{ nick, prefix, mode, add }] or null when the MODE changes
// anything else (those keep the generic wording).
function membershipChanges(msg, server) {
	if (msg.command !== "MODE" || !server || !server.membershipModes) {
		return null;
	}
	let prefixByMode = new Map(server.membershipModes.map((m) => [m.mode, m.prefix]));
	let modeStr = msg.params[1] || "";
	let args = msg.params.slice(2);
	let changes = [];
	let add = null;
	for (let ch of modeStr) {
		if (ch === "+" || ch === "-") {
			add = ch === "+";
			continue;
		}
		let prefix = prefixByMode.get(ch);
		if (add === null || prefix === undefined || args.length === 0) {
			return null;
		}
		changes.push({ nick: args.shift(), prefix, mode: ch, add });
	}
	return changes.length > 0 && args.length === 0 ? changes : null;
}

// Groups membership changes per nick: [[nick, [change...]], ...].
function changesByNick(changes) {
	let byNick = new Map();
	for (let c of changes) {
		if (!byNick.has(c.nick)) {
			byNick.set(c.nick, []);
		}
		byNick.get(c.nick).push(c);
	}
	return [...byNick];
}

// Net effect of a sequence of membership changes: +v then -v on the same
// nick cancel out, so a folded summary shows only what actually changed.
function netChanges(changes) {
	let net = new Map();
	for (let c of changes) {
		let key = c.nick.toLowerCase() + " " + c.mode;
		let prev = net.get(key);
		if (prev && prev.add !== c.add) {
			net.delete(key);
		} else {
			net.set(key, c);
		}
	}
	return [...net.values()];
}

function membershipVerb(change) {
	let verbs = MEMBERSHIP_VERBS[change.prefix];
	if (verbs) {
		return t(verbs[change.add ? 0 : 1]);
	}
	return t(change.add ? "given +{mode}" : "removed from +{mode}", { mode: change.mode });
}

function canFoldMessage(msg, server) {
	switch (msg.command) {
	case "JOIN":
	case "PART":
	case "QUIT":
	case "NICK":
		return true;
	case "MODE":
		return membershipChanges(msg, server) !== null;
	}
	return false;
}

class LogLine extends Component {
	shouldComponentUpdate(nextProps) {
		return this.props.message !== nextProps.message
			|| this.props.redacted !== nextProps.redacted
			|| this.props.continuation !== nextProps.continuation;
	}

	render() {
		let msg = this.props.message;
		let buf = this.props.buffer;
		let server = this.props.server;
		let bouncerNetwork = this.props.bouncerNetwork;

		let onNickClick = this.props.onNickClick;
		let onChannelClick = this.props.onChannelClick;
		let onVerifyClick = this.props.onVerifyClick;

		function createNick(nick) {
			return html`
				<${Nick}
					nick=${nick}
					user=${server.users.get(nick)}
					bouncerNetwork=${bouncerNetwork}
					onClick=${() => onNickClick(nick)}
				/>
			`;
		}
		function createChannel(channel) {
			let url = irc.formatURL({ host: bouncerNetwork?.host, entity: channel });
			return html`
				<a href=${url} onClick=${onChannelClick}>
					${channel}
				</a>
			`;
		}

		let lineClass = "";
		let content;
		// WeeChat-style prefix column: the nick for talk lines, a symbol
		// for events. Compact layout lines these up in a column; extended
		// layout flows them inline.
		let prefix = "--";
		let invitee, target, account;
		switch (msg.command) {
		case "NOTICE":
		case "PRIVMSG":
			target = msg.params[0];
			let text = msg.params[1];

			let ctcp = irc.parseCTCP(msg);
			if (ctcp) {
				if (ctcp.command === "ACTION") {
					lineClass = "me-tell";
					prefix = "*";
					content = html`${createNick(msg.prefix.name)} ${formatMessage(ctcp.param, onChannelClick, buf.members)}`;
				} else {
					content = html`
						${tx("{nick} has sent a CTCP command: {command}", { nick: createNick(msg.prefix.name), command: `${ctcp.command} ${ctcp.param}` })}
					`;
				}
			} else {
				let open = "<", close = ">";
				if (msg.command === "NOTICE") {
					lineClass += " notice";
					open = close = "-";
				}
				if (this.props.redacted) {
					content = html`<i>${t("This message has been deleted.")}</i>`;
				} else {
					content = html`
						${formatMessage(text, onChannelClick, buf.members)}
						<${Previews} text=${text} filehost=${server.filehost}/>
					`;
					lineClass += " talk";
				}
				prefix = html`<${Avatar} nick=${msg.prefix.name} user=${server.users.get(msg.prefix.name)}/><span class="nick-caret" aria-hidden="true">${open}</span><${SenderNick} nick=${msg.prefix.name}>${createNick(msg.prefix.name)}${realnameOf(server, msg.prefix.name)}</><span class="nick-caret" aria-hidden="true">${close}</span>`;
			}

			let allowedPrefixes = server.statusMsg;
			if (target !== buf.name && allowedPrefixes) {
				let parts = irc.parseTargetPrefix(target, allowedPrefixes);
				if (parts.name === buf.name) {
					content = [html`(<${Membership} value=${parts.prefix}/>)`, " ", content];
				}
			}

			if (msg.tags["+draft/channel-context"]) {
				content = html`<em>${t("(only visible to you)")}</em> ${content}`;
			}

			if (msg.isHighlight) {
				lineClass += " highlight";
			}
			break;
		// WeeChat style: "nick (user@host) has joined #chan", with the
		// part/quit reason in parentheses.
		case "JOIN":
			lineClass = "event";
			prefix = html`<span class="prefix-join">${"-->"}</span>`;
			content = html`
				<span class="ev-arrow">→ </span>${createNick(msg.prefix.name)}<span class="ev-short"> ${t("joined")}</span>${userHost(msg.prefix)}<span class="ev-long"> ${t("has joined {channel}", { channel: msg.params[0] })}</span>
			`;
			break;
		case "PART":
			lineClass = "event";
			prefix = html`<span class="prefix-leave">${"<--"}</span>`;
			content = html`
				<span class="ev-arrow">← </span>${createNick(msg.prefix.name)}<span class="ev-short"> ${t("left")}</span>${userHost(msg.prefix)}<span class="ev-long"> ${t("has left {channel}", { channel: msg.params[0] })}</span>${eventReason(msg.params[1], onChannelClick)}
			`;
			break;
		case "QUIT":
			lineClass = "event";
			prefix = html`<span class="prefix-leave">${"<--"}</span>`;
			content = html`
				<span class="ev-arrow">← </span>${createNick(msg.prefix.name)}<span class="ev-short"> ${t("quit")}</span>${userHost(msg.prefix)}<span class="ev-long"> ${t("has quit")}</span>${eventReason(msg.params[0], onChannelClick)}
			`;
			break;
		case "NICK":
			let newNick = msg.params[0];
			content = html`
				${tx("{nick} is now known as {newNick}", { nick: createNick(msg.prefix.name), newNick: createNick(newNick) })}
			`;
			break;
		case "KICK":
			content = html`
				${tx("{nick} was kicked by {by} ({reason})", { nick: createNick(msg.params[1]), by: createNick(msg.prefix.name), reason: msg.params.slice(2) })}
			`;
			break;
		case "MODE":
			target = msg.params[0];
			let modeStr = msg.params[1];

			let user = html`${createNick(msg.prefix.name)}`;

			// "@rui was opped (+o) by tester", "~rui was promoted to owner
			// (+q), opped (+o) by tester": any number of membership changes.
			let memberChanges = buf.type === BufferType.CHANNEL ? membershipChanges(msg, server) : null;
			if (memberChanges) {
				lineClass = "event mode-event";
				let parts = changesByNick(memberChanges).map(([nick, changes], i) => {
					// Show the highest membership granted (membershipModes is
					// ordered highest first): "+oa" shows & (admin), not @.
					let rank = (c) => server.membershipModes.findIndex((m) => m.prefix === c.prefix);
					let top = changes.filter((c) => c.add).sort((a, b) => rank(a) - rank(b))[0];
					let symbol = top ? html`<${Membership} value=${top.prefix}/>` : null;
					let list = changes.map((c, j) => html`${j > 0 ? ", " : ""}${membershipVerb(c)} <span class="mode-letter membership ${irc.STD_MEMBERSHIP_NAMES[c.prefix] || ""}">(${c.add ? "+" : "-"}${c.mode})</span>`);
					return html`${i > 0 ? "; " : ""}${tx("{nick} was {changes}", { nick: html`${symbol}${createNick(nick)}`, changes: list })}`;
				});
				content = tx("{changes} by {nick}", { changes: parts, nick: user });
				break;
			}

			// TODO: use irc.forEachChannelModeUpdate()
			if (buf.type === BufferType.CHANNEL && modeStr.length === 2 && server.cm(buf.name) === server.cm(target)) {
				let plusMinus = modeStr[0];
				let mode = modeStr[1];
				let arg = msg.params[2];

				switch (mode) {
				case "b":
					content = tx(plusMinus === "+" ? "{nick} has added a ban on {mask}" : "{nick} has removed a ban on {mask}", { nick: user, mask: arg });
					break;
				case "e":
					content = tx(plusMinus === "+" ? "{nick} has added a ban exemption on {mask}" : "{nick} has removed a ban exemption on {mask}", { nick: user, mask: arg });
					break;
				case "l":
					if (plusMinus === "+") {
						content = tx("{nick} has set the channel user limit to {limit}", { nick: user, limit: arg });
					} else {
						content = tx("{nick} has unset the channel user limit", { nick: user });
					}
					break;
				case "i":
					content = tx(plusMinus === "+" ? "{nick} has marked as invite-only" : "{nick} has unmarked as invite-only", { nick: user });
					break;
				case "m":
					content = tx(plusMinus === "+" ? "{nick} has marked as moderated" : "{nick} has unmarked as moderated", { nick: user });
					break;
				case "s":
					content = tx(plusMinus === "+" ? "{nick} has marked as secret" : "{nick} has unmarked as secret", { nick: user });
					break;
				case "t":
					content = tx(plusMinus === "+" ? "{nick} has locked the channel topic" : "{nick} has unlocked the channel topic", { nick: user });
					break;
				case "n":
					content = tx(plusMinus === "+" ? "{nick} has allowed external messages to this channel" : "{nick} has denied external messages to this channel", { nick: user });
					break;
				}
				if (content) {
					break;
				}

				// Channel membership modes
				let membershipName;
				for (let membership of server.membershipModes) {
					if (membership.mode === mode) {
						membershipName = irc.STD_MEMBERSHIP_NAMES[membership.prefix];
						break;
					}
				}
				if (membershipName && arg) {
					content = tx(plusMinus === "+" ? "{nick} has granted {privilege} privileges to {target}" : "{nick} has revoked {privilege} privileges from {target}", { nick: user, privilege: t(membershipName), target: createNick(arg) });
					break;
				}
			}

			content = html`
				${tx("{nick} sets mode {modes}", { nick: user, modes: msg.params.slice(1).join(" ") })}
			`;
			if (server.cm(buf.name) !== server.cm(target)) {
				content = tx("{change} on {target}", { change: content, target });
			}
			break;
		case "TOPIC":
			let topic = msg.params[1];
			if (topic) {
				content = html`
					${tx("{nick} changed the topic to: {topic}", { nick: createNick(msg.prefix.name), topic: formatMessage(topic, onChannelClick) })}
				`;
			} else {
				content = html`
					${tx("{nick} cleared the topic", { nick: createNick(msg.prefix.name) })}
				`;
			}
			break;
		case "INVITE":
			invitee = msg.params[0];
			let channel = msg.params[1];
			// TODO: instead of checking buffer type, check if invitee is our nick
			if (buf.type === BufferType.SERVER) {
				lineClass = "talk";
				content = html`
					${tx("You have been invited to {channel} by {nick}", { channel: createChannel(channel), nick: createNick(msg.prefix.name) })}
				`;
			} else {
				content = html`
					${tx("{nick} has invited {invitee} to the channel", { nick: createNick(msg.prefix.name), invitee: createNick(invitee) })}
				`;
			}
			break;
		case irc.RPL_WELCOME:
			let nick = msg.params[0];
			content = t("Connected to server, your nickname is {nick}", { nick });
			break;
		case irc.RPL_INVITING:
			invitee = msg.params[1];
			content = tx("{nick} has been invited to the channel", { nick: createNick(invitee) });
			break;
		case irc.RPL_MOTD:
			lineClass = "motd";
			content = formatMessage(msg.params[1], onChannelClick);
			break;
		case irc.RPL_LOGGEDIN:
			account = msg.params[2];
			content = t("You are now authenticated as {account}", { account });
			break;
		case irc.RPL_LOGGEDOUT:
			content = t("You are now unauthenticated");
			break;
		case "REGISTER":
			account = msg.params[1];
			let reason = msg.params[2];

			function handleVerifyClick(event) {
				event.preventDefault();
				onVerifyClick(account, reason);
			}

			switch (msg.params[0]) {
			case "SUCCESS":
				content = t("A new account has been created, you are now authenticated as {account}", { account });
				break;
			case "VERIFICATION_REQUIRED":
				content = tx("A new account has been created, but you need to {verify}: {reason}", { verify: html`<a href="#" onClick=${handleVerifyClick}>${t("verify it")}</a>`, reason: linkify(reason, onChannelClick) });
				break;
			}
			break;
		case "VERIFY":
			account = msg.params[1];
			content = t("The new account has been verified, you are now authenticated as {account}", { account });
			break;
		case irc.RPL_UMODEIS:
			let mode = msg.params[1];
			if (mode) {
				content = t("Your user mode is {mode}", { mode });
			} else {
				content = t("You have no user mode");
			}
			break;
		case irc.RPL_CHANNELMODEIS:
			content = t("Channel mode is {modes}", { modes: msg.params.slice(2).join(" ") });
			break;
		case irc.RPL_CREATIONTIME:
			let date = new Date(parseInt(msg.params[2], 10) * 1000);
			content = t("Channel was created on {date}", { date: formatDateTime(date) });
			break;
		case irc.RPL_TOPIC:
			lineClass = "event";
			content = tx("Topic for {channel}: {topic}", { channel: createChannel(msg.params[1]), topic: formatMessage(msg.params[2] || "", onChannelClick) });
			break;
		case irc.RPL_TOPICWHOTIME: {
			lineClass = "event";
			let setter = irc.parsePrefix(msg.params[2] || "").name;
			let ts = parseInt(msg.params[3], 10);
			content = ts ? tx("Topic set by {nick} on {date}", { nick: createNick(setter), date: formatTimestamp(ts) }) : tx("Topic set by {nick}", { nick: createNick(setter) });
			break;
		}
		case irc.RPL_NOTOPIC:
			lineClass = "event";
			content = tx("No topic is set for {channel}", { channel: createChannel(msg.params[1]) });
			break;
		// WHOIS replies, readable instead of raw numerics
		case irc.RPL_WHOISUSER: {
			let [, nick, user, host, , realname] = msg.params;
			content = html`${createNick(nick)} (${user}@${host}): ${formatMessage(realname || "", onChannelClick)}`;
			break;
		}
		case irc.RPL_WHOISSERVER:
			content = tx("{nick} is on {server} ({info})", { nick: createNick(msg.params[1]), server: msg.params[2], info: formatMessage(msg.params[3] || "", onChannelClick) });
			break;
		case irc.RPL_WHOISCHANNELS:
			content = tx("{nick} is in {channels}", { nick: createNick(msg.params[1]), channels: linkify(msg.params[2].trim(), onChannelClick) });
			break;
		case irc.RPL_WHOISIDLE: {
			let idle = parseInt(msg.params[2], 10);
			let signon = parseInt(msg.params[3], 10);
			let h = Math.floor(idle / 3600), m = Math.floor(idle % 3600 / 60), sec = idle % 60;
			let idleStr = (h ? h + "h " : "") + (h || m ? m + "m " : "") + sec + "s";
			content = signon ? tx("{nick} has been idle for {idle}, connected since {date}", { nick: createNick(msg.params[1]), idle: idleStr, date: formatTimestamp(signon) }) : tx("{nick} has been idle for {idle}", { nick: createNick(msg.params[1]), idle: idleStr });
			break;
		}
		case irc.RPL_WHOISACCOUNT:
			content = tx("{nick} is logged in as {account}", { nick: createNick(msg.params[1]), account: msg.params[2] });
			break;
		case irc.RPL_ENDOFWHOIS:
			content = tx("End of WHOIS for {nick}", { nick: createNick(msg.params[1]) });
			break;
		// UnrealIRCd: codes in the middle params, readable text last
		case irc.RPL_WHOISCOUNTRY:
		case irc.RPL_WHOISGATEWAY:
		case irc.RPL_WHOISASN:
			content = html`${createNick(msg.params[1])} ${formatMessage(msg.params[msg.params.length - 1], onChannelClick)}`;
			break;
		case irc.RPL_WHOISOPERATOR:
		case irc.RPL_WHOISREGNICK:
		case irc.RPL_WHOISSPECIAL:
		case irc.RPL_WHOISBOT:
		case irc.RPL_WHOISCERTFP:
		case irc.RPL_WHOISHOST:
		case irc.RPL_WHOISMODES:
		case irc.RPL_WHOISSECURE:
		case irc.RPL_WHOISACTUALLY:
			content = html`${createNick(msg.params[1])} ${formatMessage(msg.params.slice(2).join(" "), onChannelClick)}`;
			break;
		// MONITOR messages are only displayed in user buffers
		case irc.RPL_MONONLINE:
			content = tx("{nick} is online", { nick: createNick(buf.name) });
			break;
		case irc.RPL_MONOFFLINE:
			content = tx("{nick} is offline", { nick: createNick(buf.name) });
			break;
		default:
			if (irc.isError(msg.command) && msg.command !== irc.ERR_NOMOTD) {
				lineClass = "error";
			}
			if (/^\d{3}$/.test(msg.command)) {
				let text = describeNumeric(msg);
				if (text === null) {
					break;
				}
				// Keep MAP/INFO/STATS alignment
				if (["006", "371", "210", "249"].includes(msg.command)) {
					lineClass += " preformatted";
				}
				content = formatMessage(text, onChannelClick);
			} else {
				content = html`${msg.command} ${linkify(msg.params.join(" "), onChannelClick)}`;
			}
		}

		if (!content) {
			return null;
		}

		return html`
			<div class="logline ${lineClass}${this.props.continuation ? " continuation" : ""}" data-key=${msg.key} role="listitem">
				<${Timestamp} date=${new Date(msg.tags.time)} url=${getMessageURL(buf, msg, bouncerNetwork)}/>
				${" "}
				<span class="prefix">${prefix}</span>
				${" "}
				<span class="body">${content}</span>
			</div>
		`;
	}
}

function createNickList(nicks, createNick) {
	if (nicks.length === 0) {
		return null;
	} else if (nicks.length === 1) {
		return createNick(nicks[0]);
	}

	let l = nicks.slice(0, nicks.length - 1).map((nick, i) => {
		if (i === 0) {
			return createNick(nick);
		} else {
			return [t(", "), createNick(nick)];
		}
	});

	l.push(t(" and "));
	l.push(createNick(nicks[nicks.length - 1]));

	return l;
}

class FoldGroup extends Component {
	state = { expanded: false };

	shouldComponentUpdate(nextProps, nextState) {
		return this.props.messages[0] !== nextProps.messages[0] ||
			this.props.messages[this.props.messages.length - 1] !== nextProps.messages[nextProps.messages.length - 1] ||
			this.state.expanded !== nextState.expanded;
	}

	handleToggle() {
		this.setState((state) => ({ expanded: !state.expanded }));
	}

	render() {
		let msgs = this.props.messages;
		let buf = this.props.buffer;
		let server = this.props.server;
		let bouncerNetwork = this.props.bouncerNetwork;

		let onNickClick = this.props.onNickClick;
		// Not clickable: this only builds the always-visible collapsed
		// summary line, whose whole row is itself a click target for
		// expanding/collapsing. A nested nick link there would either
		// fight that click target or accidentally open a PM while the
		// user is just trying to toggle the group.
		function createNick(nick) {
			let colorIndex = djb2(nick) % 16 + 1;
			return html`<span class="nick nick-${colorIndex}">${nick}</span>`;
		}

		let byCommand = {
			"JOIN": [],
			"PART": [],
			"QUIT": [],
			"NICK": [],
			"MODE": [],
		};
		msgs.forEach((msg) => {
			byCommand[msg.command].push(msg);
		});

		let first = true;
		let content = [];
		["JOIN", "PART", "QUIT"].forEach((cmd) => {
			if (byCommand[cmd].length === 0) {
				return;
			}

			let nicks = new Set(byCommand[cmd].map((msg) => msg.prefix.name));

			let plural = nicks.size > 1;
			let action;
			switch (cmd) {
			case "JOIN":
				action = plural ? "{nicks} have joined" : "{nick} has joined";
				break;
			case "PART":
				action = plural ? "{nicks} have left" : "{nick} has left";
				break;
			case "QUIT":
				action = plural ? "{nicks} have quit" : "{nick} has quit";
				break;
			}

			if (first) {
				first = false;
			} else {
				content.push(t(", "));
			}

			let list = createNickList([...nicks], createNick);
			content.push(tx(action, { nick: list, nicks: list }));
		});

		byCommand["NICK"].forEach((msg) => {
			if (first) {
				first = false;
			} else {
				content.push(t(", "));
			}

			let newNick = msg.params[0];
			content.push(html`
				${tx("{nick} is now known as {newNick}", { nick: createNick(msg.prefix.name), newNick: createNick(newNick) })}
			`);
		});

		// "rui (promoted to owner, opped)", one entry per nick.
		let modeChanges = [];
		byCommand["MODE"].forEach((msg) => {
			modeChanges.push(...(membershipChanges(msg, server) || []));
		});
		changesByNick(netChanges(modeChanges)).forEach(([nick, changes]) => {
			if (first) {
				first = false;
			} else {
				content.push(t(", "));
			}
			content.push(tx("{nick} ({changes})", { nick: createNick(nick), changes: changes.map(membershipVerb).join(t(", ")) }));
		});

		let lastMsg = msgs[msgs.length - 1];
		let firstDate = new Date(msgs[0].tags.time);
		let lastDate = new Date(lastMsg.tags.time);
		let timestamp = html`
			<${Timestamp} date=${firstDate} url=${getMessageURL(buf, msgs[0], bouncerNetwork)}/>
		`;
		if (lastDate - firstDate > 60 * 100) {
			// One element, so column layouts see a single timestamp; the
			// compact layout hides the end of the range.
			timestamp = html`
				<span class="timestamp timestamp-range">
					${timestamp}
					<span class="timestamp-range-end">
						${" — "}
						<${Timestamp} date=${lastDate} url=${getMessageURL(buf, lastMsg, bouncerNetwork)}/>
					</span>
				</span>
			`;
		}

		let expanded = this.state.expanded;
		let events = null;
		if (expanded) {
			events = msgs.map((msg) => html`
				<${LogLine}
					key=${"msg-" + msg.key}
					message=${msg}
					buffer=${buf}
					server=${server}
					redacted=${buf.redacted.has(msg.tags.msgid)}
					onChannelClick=${this.props.onChannelClick}
					onNickClick=${onNickClick}
					onVerifyClick=${this.props.onVerifyClick}
				/>
			`);
		}

		return html`
			<div class="foldgroup${expanded ? " expanded" : ""}">
				<div
					class="logline foldgroup-summary"
					data-key=${msgs[0].key}
					role="listitem"
					tabindex="0"
					aria-expanded=${expanded}
					onClick=${() => this.handleToggle()}
					onKeyDown=${(event) => {
						if (event.key === "Enter" || event.key === " ") {
							event.preventDefault();
							this.handleToggle();
						}
					}}
				>
					${timestamp}
					${" "}
					<span class="prefix"><span class="foldgroup-toggle" aria-hidden="true">${expanded ? "[-]" : "[+]"}</span></span>
					${" "}
					<span class="body">${content}</span>
				</div>
				${events}
			</div>
		`;
	}
}

// Workaround for https://bugs.chromium.org/p/chromium/issues/detail?id=481856
let notificationsSupported = false;
if (window.Notification) {
	notificationsSupported = true;
	if (Notification.permission === "default") {
		try {
			new Notification("");
		} catch (err) {
			if (err.name === "TypeError") {
				notificationsSupported = false;
			}
		}
	}
}

class NotificationNagger extends Component {
	state = { nag: false };

	constructor(props) {
		super(props);

		this.handleClick = this.handleClick.bind(this);

		this.state.nag = this.shouldNag();
	}

	shouldNag() {
		return notificationsSupported && Notification.permission === "default";
	}

	handleClick(event) {
		event.preventDefault();

		Notification.requestPermission((permission) => {
			this.setState({ nag: this.shouldNag() });
		});
	}

	render() {
		if (!this.state.nag) {
			return null;
		}

		return html`
			<div class="logline nag" role="listitem">
				<${Timestamp}/>
				${" "}
				${tx("{link} to get notified about new messages", { link: html`<a href="#" onClick=${this.handleClick}>${t("Turn on desktop notifications")}</a>` })}
			</div>
		`;
	}
}

class ProtocolHandlerNagger extends Component {
	state = { nag: true };

	constructor(props) {
		super(props);

		this.handleClick = this.handleClick.bind(this);

		this.state.nag = !store.naggedProtocolHandler.load();
	}

	handleClick(event) {
		event.preventDefault();

		let url = window.location.origin + window.location.pathname + "?open=%s";
		try {
			navigator.registerProtocolHandler("irc", url);
			navigator.registerProtocolHandler("ircs", url);
		} catch (err) {
			console.error("Failed to register protocol handler: ", err);
		}

		store.naggedProtocolHandler.put(true);
		this.setState({ nag: false });
	}

	render() {
		if (!navigator.registerProtocolHandler || !this.state.nag) {
			return null;
		}
		let name = this.props.bouncerName || t("this bouncer");
		return html`
			<div class="logline nag" role="listitem">
				<${Timestamp}/>
				${" "}
				${tx("{link} to open IRC links with {name}", { link: html`<a href="#" onClick=${this.handleClick}>${t("Register our protocol handler")}</a>`, name })}
			</div>
		`;
	}
}

function AccountNagger({ server, onAuthClick, onRegisterClick }) {
	function handleAuthClick(event) {
		event.preventDefault();
		onAuthClick();
	}
	function handleRegisterClick(event) {
		event.preventDefault();
		onRegisterClick();
	}

	let login = html`<a href="#" onClick=${handleAuthClick}>${t("Log in")}</a>`;
	let register = html`<a href="#" onClick=${handleRegisterClick}>${t("register")}</a>`;
	let msg;
	if (server.supportsAccountRegistration) {
		msg = server.name
			? tx("You're not logged in. {login} or {register} a {server} account.", { login, register, server: server.name })
			: tx("You're not logged in. {login} or {register} an account on this server.", { login, register });
	} else {
		msg = server.name
			? tx("You're not logged in. {login} if you have a {server} account.", { login, server: server.name })
			: tx("You're not logged in. {login} if you have an account on this server.", { login });
	}

	return html`
		<div class="logline nag" role="listitem">
			<${Timestamp}/> ${msg}
		</div>
	`;
}

class DateSeparator extends Component {
	constructor(props) {
		super(props);
	}

	shouldComponentUpdate(nextProps) {
		return this.props.date.getTime() !== nextProps.date.getTime();
	}

	render() {
		let date = this.props.date;
		let text = formatDay(date);
		return html`
			<div class="separator date-separator" role="separator">
				${text}
			</div>
		`;
	}
}

function UnreadSeparator(props) {
	return html`<div class="separator unread-separator" role="separator">${t("New messages")}</div>`;
}

function sameDate(d1, d2) {
	return d1.getFullYear() === d2.getFullYear() && d1.getMonth() === d2.getMonth() && d1.getDate() === d2.getDate();
}

export default class Buffer extends Component {
	shouldComponentUpdate(nextProps) {
		return this.props.buffer !== nextProps.buffer ||
			this.props.settings !== nextProps.settings;
	}

	render() {
		let buf = this.props.buffer;
		if (!buf) {
			return null;
		}

		let server = this.props.server;
		let bouncerNetwork = this.props.bouncerNetwork;
		let settings = this.props.settings;
		let serverName = server.name;

		let children = [];
		if (buf.type === BufferType.SERVER) {
			children.push(html`<${NotificationNagger}/>`);
		}
		if (buf.type === BufferType.SERVER && server.isBouncer && !server.bouncerNetID) {
			children.push(html`<${ProtocolHandlerNagger} bouncerName=${serverName}/>`);
		}
		if (buf.type === BufferType.SERVER && server.status === ServerStatus.REGISTERED && server.supportsSASLPlain && !server.account) {
			children.push(html`
				<${AccountNagger}
					server=${server}
					onAuthClick=${this.props.onAuthClick}
					onRegisterClick=${this.props.onRegisterClick}
				/>
			`);
		}

		let onChannelClick = this.props.onChannelClick;
		let onNickClick = this.props.onNickClick;
		let onVerifyClick = this.props.onVerifyClick;

		function createLogLine(msg, continuation) {
			return html`
				<${LogLine}
					key=${"msg-" + msg.key}
					message=${msg}
					continuation=${continuation}
					buffer=${buf}
					server=${server}
					bouncerNetwork=${bouncerNetwork}
					redacted=${buf.redacted.has(msg.tags.msgid)}
					onChannelClick=${onChannelClick}
					onNickClick=${onNickClick}
					onVerifyClick=${onVerifyClick}
				/>
			`;
		}
		function createFoldGroup(msgs) {
			// Merge NICK change chains
			let nickChanges = new Map();
			let mergedMsgs = [];
			for (let msg of msgs) {
				let keep = true;
				switch (msg.command) {
				case "PART":
				case "QUIT":
					nickChanges.delete(msg.prefix.name);
					break;
				case "NICK":
					let prev = nickChanges.get(msg.prefix.name);
					if (!prev) {
						// Future NICK messages may mutate this one
						msg = { ...msg };
						nickChanges.set(msg.params[0], msg);
						break;
					}

					prev.params = msg.params;
					nickChanges.delete(msg.prefix.name);
					nickChanges.set(msg.params[0], prev);
					keep = false;
					break;
				}
				if (keep) {
					mergedMsgs.push(msg);
				}
			}
			msgs = mergedMsgs;

			// Filter out PART → JOIN pairs, as well as no-op NICKs from previous step
			let partIndexes = new Map();
			let keep = [];
			msgs.forEach((msg, i) => {
				if (msg.command === "PART" || msg.command === "QUIT") {
					partIndexes.set(msg.prefix.name, i);
				}
				if (msg.command === "JOIN" && partIndexes.has(msg.prefix.name)) {
					keep[partIndexes.get(msg.prefix.name)] = false;
					partIndexes.delete(msg.prefix.name);
					keep.push(false);
				} else if (msg.command === "NICK" && msg.prefix.name === msg.params[0]) {
					keep.push(false);
				} else {
					keep.push(true);
				}
			});
			msgs = msgs.filter((msg, i) => keep[i]);

			if (msgs.length === 0) {
				return null;
			} else if (msgs.length === 1) {
				return createLogLine(msgs[0]);
			}
			return html`
				<${FoldGroup}
					key=${"fold-" + msgs[0].key + "-" + msgs[msgs.length - 1].key}
					messages=${msgs}
					buffer=${buf}
					server=${server}
					bouncerNetwork=${bouncerNetwork}
					onNickClick=${onNickClick}
					onChannelClick=${onChannelClick}
					onVerifyClick=${onVerifyClick}
				/>
			`;
		}

		let hasUnreadSeparator = false;
		let prevDate = new Date();
		let foldMessages = [];
		let lastMonitor = null;
		// The previous plain message, for grouping consecutive messages from
		// one nick under a single avatar (extended layout).
		let lastTalk = null;
		buf.messages.forEach((msg) => {
			let sep = [];

			if (settings.bufferEvents === BufferEventsDisplayMode.HIDE && canFoldMessage(msg, server)) {
				return;
			}

			if (msg.command === irc.RPL_MONONLINE || msg.command === irc.RPL_MONOFFLINE) {
				let skip = !lastMonitor || msg.command === lastMonitor;
				lastMonitor = msg.command;
				if (skip) {
					return;
				}
			}

			if (!hasUnreadSeparator && buf.type !== BufferType.SERVER && !isMessageBeforeReceipt(msg, buf.prevReadReceipt)) {
				sep.push(html`<${UnreadSeparator} key="unread"/>`);
				hasUnreadSeparator = true;
			}

			let date = new Date(msg.tags.time);
			if (!sameDate(prevDate, date)) {
				sep.push(html`<${DateSeparator} key=${"date-" + date} date=${date}/>`);
			}
			prevDate = date;

			if (sep.length > 0) {
				children.push(createFoldGroup(foldMessages));
				children.push(...sep);
				foldMessages = [];
				lastTalk = null;
			}

			// TODO: consider checking the time difference too
			if (settings.bufferEvents === BufferEventsDisplayMode.FOLD && canFoldMessage(msg, server)) {
				foldMessages.push(msg);
				return;
			}

			if (foldMessages.length > 0) {
				children.push(createFoldGroup(foldMessages));
				foldMessages = [];
				lastTalk = null;
			}

			let isTalk = (msg.command === "PRIVMSG" || msg.command === "NOTICE") && msg.prefix && !irc.parseCTCP(msg);
			let continuation = isTalk && lastTalk !== null
				&& lastTalk.command === msg.command
				&& lastTalk.prefix.name === msg.prefix.name
				&& date - new Date(lastTalk.tags.time) < 5 * 60 * 1000;
			lastTalk = isTalk ? msg : null;

			children.push(createLogLine(msg, continuation));
		});
		children.push(createFoldGroup(foldMessages));

		return html`
			<${UsersContext.Provider} value=${server ? server.users : null}>
				<${MembersContext.Provider} value=${buf.type === BufferType.CHANNEL ? buf.members : null}>
					<div class="logline-list" role="list">
						${children}
					</div>
				</>
			</>
		`;
	}
}
