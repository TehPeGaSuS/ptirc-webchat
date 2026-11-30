// Human-readable text for IRC numerics, so the server buffer doesn't show
// raw "433 mynick nick :Nickname is already in use." lines. Formats follow
// UnrealIRCd's include/numeric.h, with the common RFC/ircv3 ones from other
// ircds. Anything not listed falls back to describeGeneric().

function date(ts) {
	let n = parseInt(ts, 10);
	if (!n) {
		return "";
	}
	return new Date(n * 1000).toLocaleString();
}

function setBy(mask, setter, ts) {
	let s = mask;
	if (setter) {
		s += ` set by ${setter}`;
	}
	let d = date(ts);
	if (d) {
		s += ` on ${d}`;
	}
	return s;
}

function duration(sec) {
	sec = parseInt(sec, 10) || 0;
	let d = Math.floor(sec / 86400), h = Math.floor(sec % 86400 / 3600);
	let m = Math.floor(sec % 3600 / 60), s = sec % 60;
	let out = [];
	if (d) {
		out.push(d + "d");
	}
	if (h) {
		out.push(h + "h");
	}
	if (m) {
		out.push(m + "m");
	}
	out.push(s + "s");
	return out.join(" ");
}

const isNumber = (s) => /^\d+$/.test(s);

// params[0] is our own nick; the last param is usually the text.
export function describeGeneric(params) {
	let rest = params.slice(1);
	if (rest.length === 0) {
		return "";
	}
	let text = rest[rest.length - 1];
	let middle = rest.slice(0, -1);
	if (middle.length === 0) {
		return text;
	}
	// "265 me 12 40 :Current local users 12, max 40": numbers already in text.
	if (middle.every(isNumber) && /\d/.test(text)) {
		return text;
	}
	let head = middle.join(" ");
	// "Raiden is already on channel", "5 operator(s) online"
	if (/^[a-z(]/.test(text)) {
		return `${head} ${text}`;
	}
	// "#chan: Cannot join channel (+i)", "PRIVMSG: Unknown command"
	return `${head}: ${text}`;
}

// Returns a string, or null to hide the line.
export function describeNumeric(msg) {
	let p = msg.params;
	switch (msg.command) {
	case "321": // RPL_LISTSTART
		return null;
	case "322": { // RPL_LIST: <chan> <users> :<topic>
		let topic = (p[3] || "").trim();
		return `${p[1]} (${p[2]} users)${topic ? ": " + topic : ""}`;
	}
	case "314": // RPL_WHOWASUSER: <nick> <user> <host> * :<realname>
		return `${p[1]} was ${p[2]}@${p[3]}: ${p[5] || ""}`;
	case "369": // RPL_ENDOFWHOWAS
		return `End of WHOWAS for ${p[1]}`;
	case "352": { // RPL_WHOREPLY: <chan> <user> <host> <server> <nick> <flags> :<hops> <realname>
		let real = (p[7] || "").replace(/^\d+ /, "");
		return `${p[1] === "*" ? "" : p[1] + " "}${p[5]} (${p[2]}@${p[3]}) [${p[6]}] on ${p[4]}: ${real}`;
	}
	case "315": // RPL_ENDOFWHO
		return `End of WHO for ${p[1]}`;
	case "364": { // RPL_LINKS: <server> <uplink> :<hops> <info>
		let [hops, ...info] = (p[3] || "").split(" ");
		return `${p[1]}${p[2] !== p[1] ? " via " + p[2] : ""} (${hops} hop${hops === "1" ? "" : "s"}): ${info.join(" ")}`;
	}
	case "367": // RPL_BANLIST: <chan> <mask> <setter> <ts>
	case "346": // RPL_INVEXLIST
	case "348": // RPL_EXLIST
	case "728": { // RPL_QUIETLIST (some ircds): <chan> <mode> <mask> <setter> <ts>
		let kind = { "367": "Ban", "346": "Invite exception", "348": "Ban exception", "728": "Quiet" }[msg.command];
		let rest = msg.command === "728" ? p.slice(3) : p.slice(2);
		return `${kind}: ${setBy(rest[0], rest[1], rest[2])}`;
	}
	case "386": // RPL_QLIST: <chan> <nick>
		return `Owner: ${p[2]}`;
	case "388": // RPL_ALIST
		return `Admin: ${p[2]}`;
	case "333": // RPL_TOPICWHOTIME: <chan> <setter> <ts>
		return `Topic set by ${p[2]}${date(p[3]) ? " on " + date(p[3]) : ""}`;
	case "329": // RPL_CREATIONTIME
		return `Channel was created on ${date(p[2])}`;
	case "317": // RPL_WHOISIDLE
		return `${p[1]} has been idle for ${duration(p[2])}${date(p[3]) ? ", connected since " + date(p[3]) : ""}`;
	case "330": // RPL_WHOISACCOUNT: <nick> <account> :is logged in as
		return `${p[1]} is logged in as ${p[2]}`;
	case "301": // RPL_AWAY
		return `${p[1]} is away: ${p[2] || ""}`;
	case "305": // RPL_UNAWAY
	case "306": // RPL_NOWAWAY
		return p[p.length - 1];
	case "341": // RPL_INVITING: <nick> <chan>
		return `${p[1]} has been invited to ${p[2]}`;
	case "391": // RPL_TIME: <server> :<time>
		return `Time on ${p[1]}: ${p[p.length - 1]}`;
	case "351": // RPL_VERSION: <version> <server> :<comments>
		return `${p[2]} runs ${p[1]}${p[3] ? " (" + p[3] + ")" : ""}`;
	case "242": // RPL_STATSUPTIME
	case "250": // RPL_STATSCONN
	case "251": case "255": case "265": case "266": // LUSERS
	case "256": case "257": case "258": case "259": // ADMIN
	case "371": case "374": // INFO
	case "232": case "308": case "309": // RULES
	case "006": case "007": case "018": case "610": // MAP
		return p[p.length - 1];
	case "302": // RPL_USERHOST
	case "340": // RPL_USERIP
		// "nick*=-user@host": * = oper, - = away
		return (p[1] || "").trim().split(/\s+/).map((e) => {
			let m = e.match(/^([^=*]+)(\*?)=([+-])(.*)$/);
			if (!m) {
				return e;
			}
			return `${m[1]} is ${m[4]}${m[2] ? " (oper)" : ""}${m[3] === "-" ? " (away)" : ""}`;
		}).join(", ");
	case "303": // RPL_ISON
		return (p[1] || "").trim() ? `Online: ${p[1].trim().split(/\s+/).join(", ")}` : "None of them are online";
	case "396": // RPL_HOSTHIDDEN
		return `${p[1]} is now your displayed host`;
	case "008": // RPL_SNOMASK
		return `Server notice mask: ${p[1]}`;
	case "381": // RPL_YOUREOPER
		return p[p.length - 1];
	// WATCH: <nick> <user> <host> <ts> :<text>
	case "597": case "598": case "599": case "600": case "601":
	case "602": case "604": case "605": case "609":
		return `${p[1]} (${p[2]}@${p[3]}) ${p[p.length - 1]}`;
	case "441": // ERR_USERNOTINCHANNEL: <nick> <chan> :text
		return `${p[1]} isn't on ${p[2]}`;
	case "443": // ERR_USERONCHANNEL
		return `${p[1]} is already on ${p[2]}`;
	case "404": // ERR_CANNOTSENDTOCHAN: <chan> :<reason>
		return `Can't send to ${p[1]}: ${p[p.length - 1]}`;
	case "696": // ERR_INVALIDMODEPARAM: <target> <mode> <param> :text
		return `${p[1]} mode ${p[2]} "${p[3]}": ${p[4]}`;
	case "742": // ERR_MLOCKRESTRICTED: <chan> <mode> <mlock> :text
		return `${p[1]} mode ${p[2]}: ${p[4] || p[p.length - 1]}`;
	case "470": // ERR_LINKCHANNEL: <from> <to> :text
		return p[p.length - 1];
	case "472": // ERR_UNKNOWNMODE
		return `Unknown mode ${p[1]}`;
	case "734": // ERR_MONLISTFULL
		return `Monitor list is full (max ${p[1]})`;
	case "900": // RPL_LOGGEDIN
		return `You are now logged in as ${p[2]}`;
	default:
		return describeGeneric(p);
	}
}

// The buffer a numeric is about, when that's a channel/nick param:
// errors land where the user typed instead of only in the server buffer.
export function numericTarget(msg) {
	let p = msg.params;
	switch (msg.command) {
	case "441": case "443": // <nick> <chan>
		return p[2];
	case "367": case "368": case "346": case "347": case "348":
	case "349": case "386": case "387": case "388": case "389": case "728": case "729":
	case "401": case "403": case "404": case "405": case "406": case "442":
	case "448": case "471": case "473": case "474": case "475": case "477":
	case "478": case "482": case "489": case "499": case "500": case "524":
	case "531": case "696": case "742":
		return p[1];
	default:
		return null;
	}
}
