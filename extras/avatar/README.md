# Bundled avatar host (optional)

Lets webchat users pick an avatar in Settings → Profile. Served on the
webchat's own domain:

- `https://chat.example.org/avatar` takes uploads
- `https://chat.example.org/a/k3Hq9xZ0aB1c.webp` serves the pictures

Every picture is cut to a square, scaled to 256 px and re-encoded as WebP,
which also strips EXIF/GPS data and anything hidden in the file.

## How it fits together

1. The user picks an image; the webchat uploads it to `/avatar`.
2. The webchat publishes the returned URL on IRC with
   `METADATA * SET avatar <url>`. The IRC server only lets you set metadata
   on yourself, so that's what ties the picture to the person.
3. Others see it through IRCv3 metadata (webchat users, and other clients
   that show `avatar`).

The IRC server needs a metadata module. For UnrealIRCd:
`third/ircv3-metadata`, plus `third/ircv3-metadata-db` so registered users'
avatars are kept per account. Guests have no account: the webchat re-sends
theirs from the browser on every connect.

## With or without extjwt

Uploads need no login. When UnrealIRCd's `extjwt` is configured and the
avatar host has the key, the webchat sends a token along with the upload:

| | Without a valid token | With a token for a logged-in account |
|---|---|---|
| File name | new random name each time | one fixed name per account |
| Old picture | removed by the purge | replaced right away |
| Rate limit | per IP | per account |

A guest's token (no account), an expired or forged one counts as no token.
Set `REQUIRE_TOKEN` to `true` to accept logged-in users only.

### extjwt on UnrealIRCd

In UnrealIRCd's `conf/` directory, make an ES256 key pair (the curve must be
`prime256v1` for ES256):

```
openssl ecparam -genkey -name prime256v1 -noout -out extjwt.key
openssl ec -in extjwt.key -pubout -out extjwt.pub
chmod 600 extjwt.key
```

```
loadmodule "extjwt";
extjwt {
	method "ES256";
	expire-after 30;
	key "extjwt.key";
};
```

Use the same key on every server users connect to (or list every server's
public key below). Copy `extjwt.pub` to `extras/avatar/keys/` and set:

```php
const JWT_KEYS = array(
    __DIR__ . '/keys/extjwt.pub',
);
```

#### A key of its own (recommended)

The tokens don't say which service they're for, so the avatar host would
also accept a token made for any other service signed with the same key.
Give it a `service` block with its own key, and the webchat asks for that
one (`EXTJWT * avatar`):

```
openssl ecparam -genkey -name prime256v1 -noout -out extjwt-avatar.key
openssl ec -in extjwt-avatar.key -pubout -out extjwt-avatar.pub
chmod 600 extjwt-avatar.key
```

```
extjwt {
	method "ES256";
	expire-after 30;
	key "extjwt.key";
	service "avatar" {
		method "ES256";
		key "extjwt-avatar.key";
	};
};
```

Then put `extjwt-avatar.pub` (not `extjwt.pub`) in `JWT_KEYS`, and in the
webchat's `config.json` set `"jwtService": "avatar"` in the `avatars` block.
Nothing changes for the metadata modules.

For HS256 (`method "HS256"; secret "...";` in UnrealIRCd) use
`'secret:<the same secret>'` instead. `JWT_ISSUERS` can restrict which
server names (`iss`) are accepted.

## Settings

At the top of `index.php`:

| Setting | Default | |
|---|---|---|
| `SIZE` | `256` | pixels, square |
| `MAX_INPUT_MB` | `5` | biggest image accepted |
| `KEEP_DAYS` | `90` | delete avatars not used for this long |
| `PER_HOUR` | `10` | uploads per hour per account (or IP) |
| `JWT_KEYS` | empty | see above |
| `REQUIRE_TOKEN` | `false` | logged-in accounts only |
| `CLIENT_IP_HEADER` | `null` | e.g. `'HTTP_CF_CONNECTING_IP'` behind Cloudflare, or every user shares Cloudflare's rate limit. Only set it if the server accepts web traffic from Cloudflare alone: anyone reaching it directly can fake the header and skip the rate limit |
| `CORS_ORIGIN` | `null` | if the webchat is on another domain |

"Used" means the webchat touched it: it does so whenever its user connects
with that avatar. Someone who only uses other clients keeps theirs for
`KEEP_DAYS` after their last webchat visit.

## PHP

Needs GD with WebP and SQLite (Debian/Ubuntu: `php-gd php-sqlite3`), and
OpenSSL for ES256 tokens. Uploads up to `MAX_INPUT_MB` need:

```ini
upload_max_filesize = 5M
post_max_size = 6M
```

(see the filehost README for where to set them). Open
`https://chat.example.org/avatar`: it says "Nothing to see here" when all is
well, or lists what's missing. `php index.php check` does the same in a
terminal (but reads the command line's php.ini). With `display_errors` on,
PHP's own warning about too-large uploads can turn the 413 into a 200;
production setups have it off.

## Cleanup

```
0 4 * * * php /var/www/ptirc-webchat/extras/avatar/index.php purge >/dev/null
```

## Web server

Same rules as the filehost: keep the repo out of any other site's web root,
`files/` and `data/` writable by the web server user, `files/` never runs
scripts, `data/` and `keys/` never served.

### Apache

```apache
Alias /avatar /var/www/ptirc-webchat/extras/avatar/index.php

Alias /a/ /var/www/ptirc-webchat/extras/avatar/files/
<Directory /var/www/ptirc-webchat/extras/avatar/files>
    Require all granted
    Options -Indexes -ExecCGI
    AllowOverride None
    php_admin_flag engine off
    RemoveHandler .php .phtml .php3 .php4 .php5 .php7 .php8 .phar
    RemoveType .php .phtml .phar
    # Debian's PHP setup (mod_php and PHP-FPM alike) runs *.php through a
    # global <FilesMatch> SetHandler, which RemoveHandler doesn't undo.
    # A <Files> block here comes later in the merge and switches it off.
    <Files "*">
        SetHandler none
    </Files>
    <FilesMatch "^\.">
        Require all denied
    </FilesMatch>
    Header set X-Content-Type-Options "nosniff"
    Header set Content-Security-Policy "default-src 'none'; img-src 'self'; sandbox"
    Header set Cache-Control "public, max-age=86400"
</Directory>
```

(The webchat vhost's `<Files "index.php"> Require all granted </Files>` from
the filehost README covers `/avatar` too.)

### nginx

```nginx
location = /avatar {
    include fastcgi_params;
    fastcgi_param SCRIPT_FILENAME /var/www/ptirc-webchat/extras/avatar/index.php;
    fastcgi_param HTTPS on;
    fastcgi_pass unix:/run/php/php-fpm.sock;
}

location /a/ {
    alias /var/www/ptirc-webchat/extras/avatar/files/;
    location ~ /\. { deny all; }
    add_header X-Content-Type-Options "nosniff" always;
    add_header Content-Security-Policy "default-src 'none'; img-src 'self'; sandbox" always;
    add_header Cache-Control "public, max-age=86400" always;
}
```

## Webchat config

```json
"avatars": {
	"url": "/avatar",
	"allow": ["/a/"]
}
```

`url` turns on Settings → Profile → Avatar; `allow` makes the webchat show
pictures from `/a/`. See doc/config-file.md for `irccloud` and `gravatar`.
