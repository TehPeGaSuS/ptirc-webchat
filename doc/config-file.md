# Configuration file

gamja can be configured using a `config.json` file at the root. Example:

```json
{
	"server": {
		"url": "wss://irc.example.org",
		"autojoin": "#gamja"
	},
	"oauth2": {
		"url": "https://auth.example.org",
		"client_id": "asdf"
	}
}
```

Errors while parsing the configuration file are logged in the
[browser's web console].

## Language

- `language` (string): interface language when the user hasn't picked one
  (`en-US` or `pt-PT`). Left out, the browser's language is used: `pt`,
  `pt-BR` and `pt-PT` all get pt-PT, anything we don't have gets English.
  Users switch on the login page (next to the theme picker); the choice is
  kept in the browser. Only the client's own text is translated: what the
  server sends (MOTD, notices, errors) is shown as sent.

## IRC server

The `server` object configures the IRC server.

- `url` (string): WebSocket URL or path to connect to. Defaults to `/socket`.
- `autojoin` (string or array of strings): Channel(s) to automatically join
  after connecting.
- `auth` (string): configure how the password UI is presented to the user. Set
  to `mandatory` to require a password, `optional` to accept one but not
  require it, `disabled` to never ask for a password, `external` to use SASL
  EXTERNAL, `oauth2` to use SASL OAUTHBEARER. Defaults to `optional`.
- `username` (string): fixed ident sent in `USER` (e.g. `webchat`, so bans
  can use `*!webchat@host`). Defaults to the nickname.
- `realname` (string): fixed real name. Defaults to the nickname.
- `nick` (string): default nickname. If it contains a `*` character, it will be
  replaced with a random string.
- `autoconnect` (boolean): don't display the login UI, immediately connect to
  the server
- `ping` (number): interval in seconds to send PING commands. Set to 0 to
  disable, this is the default. Enabling PINGs can have an impact on client
  power usage and should only be enabled if necessary.

## OAuth 2.0

The `oauth2` object configures OAuth 2.0 authentication.

- `url` (string): OAuth 2.0 server URL. The server must support OAuth 2.0
  Authorization Server Metadata (RFC 8414) or OpenID Connect Discovery.
- `client_id` (string): OAuth 2.0 client ID.
- `client_secret` (string): OAuth 2.0 client secret.
- `scope` (string): OAuth 2.0 scope.

[browser's web console]: https://firefox-source-docs.mozilla.org/devtools-user/web_console/index.html

## Public webchat connect form

The optional `connect` object swaps the login screen for a TheLounge-style
guest form: nick, editable channel list, "No authentication" / "Username +
password (SASL PLAIN)" choice, and an optional mandatory agreement checkbox.
The server URL is always `server.url`, never shown.

- `title` (string, or one per language): form heading, overriding the
  translated "Connect to <branding.network>", e.g. `Chat on PTirc`, or `{"en-US": "Chat on PTirc", "pt-PT": "Conversar no PTirc"}`.
- `agreement` (object): `privacy` and/or `terms` URLs; when set, the user must
  tick "I agree to the Privacy Policy and the Terms of Service".

`server.nick` may contain `?` characters, each replaced by a random digit
(`PTirc-????` → `PTirc-6683`). `server.autojoin` pre-fills the channel field.

```json
{
	"server": {
		"url": "wss://irc.ptirc.org/",
		"nick": "PTirc-????",
		"autojoin": "#Portugal"
	},
	"connect": {
		"title": "Connect to PTirc",
		"agreement": {
			"privacy": "https://ptirc.org/privacy",
			"terms": "https://ptirc.org/terms"
		}
	}
}
```

## Branding

```json
"branding": {
	"name": "PTirc Webchat",
	"network": "PTirc",
	"logo": "img/logo.svg",
	"logoDark": "img/logo-inverted.svg",
	"favicon": "img/favicon.svg",
	"accent": "#6b8e23",
	"url": "https://ptirc.org",
	"source": "https://github.com/you/ptirc-webchat"
}
```

All optional. `name` sets the page title; `network` is the short network
name in the connect heading ("Connect to PTirc", translated; without it
"Connect to IRC", and `connect.title` overrides both); `logo` shows on the connect page and
at the top of the sidebar (`logoDark` when the system is in dark mode, `url`
makes it a link; set `sidebarLogo: true` to also show it above the radio in
the sidebar); `accent` colours the Connect button, radio slider and the
Cloud theme accent; `source` is the AGPL source link in Help.

## Default settings

`settings` overrides the built-in defaults of the Settings dialog. Users still
change them; only their *differences* are saved, so anything a user never
touched follows the config. Keys are those in `state.js` (`settings: {...}`),
e.g.:

```json
"settings": {
	"theme": "cloud",
	"density": "compact",
	"monospace": false,
	"previewThirdParty": false,
	"bufferEvents": "fold",
	"previews": false
}
```

## Radio

```json
"radio": {
	"volume": 0.5,
	"stations": [{
		"name": "OneFM",
		"source": "https://radio.example.org/live.mp3",
		"nowPlaying": "https://radio.example.org/status-json.xsl",
		"channels": ["#Radio"]
	}]
}
```

A player at the top of the sidebar: play/stop, volume (remembered per
browser), station picker when there are several. `nowPlaying` is optional and
polled every 15 s: Icecast `status-json.xsl` (matched by mount), AzuraCast
`/api/nowplaying/<id>`, any JSON with `title` (+ `artist`), or plain text. It
must allow CORS from the webchat's origin. `channels` are clickable links that
join/open the channel.

## Nick registration

```json
"register": {
	"email": "required",
	"confirm": true
}
```

Adds "Register nickname…" to the server tab's menu and to the menu on your
own nick, while you're not logged in. Servers offering IRCv3
`draft/account-registration` get it without this block (the server then says
whether an e-mail is needed); this block is for registering through
NickServ: the webchat sends `NICKSERV REGISTER <password> [<email>]`, and
NickServ's replies show in the server tab.

- `email`: `"required"`, `"optional"` (the default) or `"none"` (no e-mail
  field), matching NickServ's `forceemail`.
- `confirm`: after registering, ask for the e-mailed code and send
  `NICKSERV CONFIRM REGISTER <code>` (Anope 2.1 and Warden with
  `registration = "mail"` or `"code"`).

When the server then logs the user in, the password is saved for SASL on
the next visit if they ticked "Remember me".

## Avatars

```json
"avatars": {
	"url": "/avatar",
	"allow": ["/a/"],
	"irccloud": true,
	"gravatar": false
}
```

Pictures for the "Extended" density (avatars next to messages and in the user
list). People without one keep the coloured initial. The webchat reads them
from the IRCv3 `draft/metadata` key `avatar`, so the IRC server needs a
metadata module (for UnrealIRCd: third/ircv3-metadata, plus
ircv3-metadata-db to keep them per account).

- `url`: the avatar host users upload to, which turns on Settings → Profile →
  Avatar. The repo ships one in `extras/avatar/` (see its README); with
  UnrealIRCd's `extjwt` it keeps one picture per account. Needs the server's
  metadata support; without `url`, people can still set one from other
  clients if it's on an allowed prefix.
- `jwtService`: the name of an UnrealIRCd `extjwt` `service` block to ask
  tokens from (`EXTJWT * <name>`), so the avatar host gets tokens signed
  with a key only it trusts. Leave out to use the default `extjwt` key.
- `allow`: URL prefixes an avatar may come from, usually your own avatar host.
  Anything else is ignored: any IRC client can set `avatar` to any URL,
  including a tracking image that logs the IP of everyone who sees it. Empty
  or missing: no metadata avatars are shown.
- `anyHttps`: accept an avatar from any `https:` URL, not only `allow`.
  Off by default. Avatars load without anyone clicking, so every host named
  in one sees the IP (and online times) of everyone who sees that nick, and
  an unpleasant picture shows next to every message until an op acts.
- `irccloud`: show IRCCloud users' own IRCCloud avatars, found from their
  `uid<number>`/`sid<number>` ident (loaded from IRCCloud's CDN). **Only turn
  this on if your network kills fake IRCCloud idents**, otherwise anyone can
  connect with ident `uid12345` and borrow that person's picture. On
  UnrealIRCd, with a `security-group irccloud-ips` listing IRCCloud's
  addresses:

  ```
  spamfilter {
  	match-type regex;
  	match "^[^!]+!~?[us]id[0-9]+@";
  	target user;
  	action kill;
  	reason "Faking idents of other known services is not allowed on this network";
  	except { security-group { irccloud-ips; } }
  }
  ```

  Config spamfilters are per server: every server users connect to needs it.

- `gravatar`: for people with an email address in their realname (some
  clients show its Gravatar), show that Gravatar. Only the address's SHA-256
  hash goes to Gravatar, but every viewer's browser contacts gravatar.com
  (Automattic). Anyone can put someone else's address in their realname and
  show that picture, as with copying a photo. Off by default.

Order: the uploaded avatar, then IRCCloud, then Gravatar, then the initial. A
picture that fails to load (no IRCCloud avatar or Gravatar, a deleted file)
gives way to the next and isn't asked for again until the page is reloaded.

## File uploads

Without soju's `soju.im/FILEHOST`, uploads (button, drag & drop, pasted files,
"upload long paste as a text file") go to a plain multipart file host. The
repo ships one in `extras/filehost/` (single_php_filehost, set up for this
webchat): serve it on the webchat's own domain and the config is just

```json
"upload": {
	"url": "/upload",
	"filesUrl": "/f/",
	"reuseHours": 1.5
}
```

See [extras/filehost/README.md](../extras/filehost/README.md) for the PHP,
Apache/nginx and cron setup. Any other compatible host works too:

```json
"upload": {
	"url": "https://filehost.example.org/",
	"field": "file",
	"maxSizeMB": 10,
	"blockedExtensions": ["svg"],
	"reuseHours": 24
}
```

- `maxSizeMB`: files bigger than this are refused before uploading. When left
  out, the webchat asks the host (`<url>?limits`, which the bundled filehost
  answers); hosts that don't answer get no check.
- `filesUrl` (default `url`): where uploaded files are served, when that's not
  under the upload URL. Links there count as uploads for previews ("Embed
  uploaded files"), not as third-party media.
- `reuseHours` (default 24, `0` = off): uploading a file this browser already
  uploaded within that time reuses the earlier link instead of uploading a
  duplicate (matched by SHA-256, remembered in localStorage). Keep it below the
  host's retention time.

The response must be the file URL as plain text (or a `Location` header). A
short plain-text error from the host (e.g. "File too large: the limit is 10
MiB") is shown to the user. A host on another domain must send
`Access-Control-Allow-Origin` for the webchat's origin. A server offering soju
FILEHOST takes precedence.

## Calls

```json
"call": {
	"url": "https://sfu.example.org/join/{room}",
	"embedUrl": "https://sfu.example.org/join?room={room}&name={nick}&audio=1&video=0&screen=0&notify=0",
	"message": "{nick} started a call: {url}",
	"queries": true
}
```

Adds a **Call** button to joined channels and, unless `queries` is `false`,
to private chats. Clicking it posts `message` as a plain text message (so
every IRC client can follow the link) and opens the room: in a floating
window on desktop (drag the title bar, resize from the corner, minimize keeps
the call going, ↗ moves it to a new tab; the browser remembers its last size
and position), in a new tab on phones.

`url` is the link posted in the message. `embedUrl` (optional, defaults to
`url`) is what the caller's own window or tab opens, so it can skip the
server's welcome screen with the caller's nick without putting that nick into
everyone's link.

Placeholders: `{room}` is the channel name in lowercase without the `#`, with
accents dropped and other characters turned into `-`, so everyone in a channel
lands in the same room. Private calls get a random `pm-<id>` room nobody can
guess. `{nick}` is the caller's nick. Pressing Call again in the same
conversation re-posts the link to the current call.

The conference server must allow being shown in a frame: no
`X-Frame-Options`, and no `frame-ancestors` that leaves out the webchat's
origin. `index.html` allows `https:` frames for this.

- **MiroTalk SFU**: as above. `audio=1&video=0` starts with the microphone
  only; set `ALLOWED_EMBED_ORIGINS` to the webchat's origin.
- **Galène**: `"url": "https://galene.example.org/group/public/{room}/"`, no
  `embedUrl` (it has no name parameter, so its join form shows). The group
  needs `auto-subgroups`.

## Leave confirmation

While connected, refreshing or closing the tab makes the browser ask "Leave
site?" first, so the IRC connection isn't dropped by accident. The dialog text
is the browser's own and can't be changed. Set `"confirmLeave": false` to turn
it off.

## User list menu

Clicking a nick in the user list opens a menu: Private message, Whois,
Mention, Ignore/Unignore. Channel ops also get Give/Remove op, halfop and
voice, Kick, Ban and Kick + ban (halfops: voice, kick and ban).

Ignore is client-side and stored in the browser: it hides PRIVMSG, NOTICE,
TAGMSG and INVITE from matching users. `/ignore nick` or
`/ignore *!*@host` adds one, `/unignore` removes one, and `/ignore` alone opens
Settings, which lists them under "Ignored users". A bare nick means
`nick!*@*`.

- `banMask`: the mask set by Ban, Kick + ban, `/ban`, `/quiet` and `/unban`
  given a nick (KiwiIRC `default_ban_mask` style). `%n` nick, `%i` ident,
  `%h` host, `%a` account (`*` when not logged in), `%%` a literal `%`.
  Default `*!%i@%h`. Examples: `*!*@%h` (any ident on that host),
  `~account:%a` (UnrealIRCd account extban; bans every logged-in user if the target has no account, so only use it for registered users). Passing a full mask to `/ban`
  uses it as is.
- `kickReason`: reason sent with Kick and Kick + ban. Empty (default) sends
  none.

```json
"banMask": "*!*@%h",
"kickReason": "Bye"
```

## Emoji picker

On devices with a mouse, the composer has an emoji button (emoji-picker-element,
Apache-2.0). Its code and emoji data are self-hosted (`emoji-data.json`, copied
by `npm run build` into `dist/`) and only downloaded the first time it opens.
