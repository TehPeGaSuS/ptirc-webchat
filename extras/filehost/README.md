# Bundled file host (optional)

File uploads for the webchat, on the webchat's own domain:

- `https://chat.example.org/upload` takes the uploads
- `https://chat.example.org/f/Ab3.png` serves the files

This is [single_php_filehost](https://github.com/Rouji/single_php_filehost)
by Andreas Hackl (ISC licence, see `LICENSE`), with these changes:

- links are `/f/<name>` (`DOWNLOAD_PATH`) and always `https://`
- files bigger than the limit get a clear `413` "File too large: the limit is
  10 MiB", also when PHP itself drops the file (php.ini limits), instead of
  the info page
- `GET /upload?limits` answers `{"maxSizeMB": 10}`; the webchat reads it and
  refuses bigger files before uploading
- files are kept 2 hours (`MIN_FILEAGE`/`MAX_FILEAGE` = `2/24` days)
- `php index.php check` prints php.ini problems; `php index.php purge` only
  runs with the word `purge` (upstream purged on any argument)
- optional `CORS_ORIGIN` for a webchat on another domain

You don't need it if your IRC server offers soju's file upload (`FILEHOST`),
or if you'd rather point `upload.url` at another host. Without an `upload`
block the webchat has no upload button at all.

## Settings

At the top of `index.php`:

| Setting | Default | |
|---|---|---|
| `MAX_FILESIZE` | `10` | MiB per file |
| `MIN_FILEAGE` / `MAX_FILEAGE` | `2/24` | days a file is kept (2 hours) |
| `LOG_PATH` | `null` | file to log uploads (date, IP, size, name) to |
| `CORS_ORIGIN` | `null` | e.g. `'https://chat.example.org'` if the webchat is elsewhere |
| `ADMIN_EMAIL` | | shown on the info page for abuse reports |

### Size limit

The file size limit is set in two places, and the lower one wins:

1. `MAX_FILESIZE` at the top of `index.php` (MiB)
2. PHP's `upload_max_filesize` and `post_max_size` (next section)

Raise all of them together. The webchat picks up the new limit by itself
(it asks `/upload?limits`), so there's nothing to change in `config.json`
unless you set `maxSizeMB` there.

### How long files are kept

Upstream keeps big files for less time than small ones, between
`MIN_FILEAGE` and `MAX_FILEAGE` days, with `DECAY_EXP` shaping the curve.
For a chat that's confusing: nobody can tell when a link will stop working.
We recommend one fixed time for every file:

```php
const MAX_FILEAGE = 2/24;   // 2 hours
const MIN_FILEAGE = 2/24;   // same as MAX_FILEAGE: every file, any size
const DECAY_EXP = 1;        // no effect when both ages are equal
```

Ages are in days: `2/24` is 2 hours, `1` is a day, `7` a week. Change both to
the same value, and keep the webchat's `reuseHours` below it.

## PHP limits

PHP's defaults (2 MB uploads, 8 MB requests, 30–60 s) are too low. `index.php`
checks four php.ini settings against its own `MAX_FILESIZE` (10 MiB) and
`UPLOAD_TIMEOUT` (300 s, how long one upload may take):

| php.ini | Must be at least | Suggested |
|---|---|---|
| `upload_max_filesize` | `MAX_FILESIZE` | `10M` |
| `post_max_size` | `MAX_FILESIZE` (a little more for the form data) | `11M` |
| `max_input_time` | `UPLOAD_TIMEOUT` | `300` |
| `max_execution_time` | `UPLOAD_TIMEOUT` | `300` |

If you raise `MAX_FILESIZE` or `UPLOAD_TIMEOUT`, raise these with them.

Where to set them, for the web server's PHP (not the command line's):

- **PHP-FPM**: a drop-in such as `/etc/php/8.4/fpm/conf.d/99-filehost.ini`
  (version in the path varies), then restart PHP-FPM:

  ```ini
  upload_max_filesize = 10M
  post_max_size = 11M
  max_input_time = 300
  max_execution_time = 300
  ```

- **Apache with mod_php**: the same file under `/etc/php/8.4/apache2/conf.d/`,
  or only for the uploader, in the vhost:

  ```apache
  <Files "index.php">
      php_admin_value upload_max_filesize 10M
      php_admin_value post_max_size 11M
      php_admin_value max_input_time 300
      php_admin_value max_execution_time 300
  </Files>
  ```

- Or edit `php.ini` directly: `/etc/php/<version>/fpm/php.ini` (PHP-FPM) or
  `/etc/php/<version>/apache2/php.ini` (mod_php) on Debian/Ubuntu. Other
  distros differ; a PHP page running `phpinfo()` shows "Loaded Configuration
  File". A drop-in survives package upgrades better.

- **nginx**: also raise `client_max_body_size` (see below), or nginx refuses
  the upload before PHP sees it.

Check with the info page, `https://chat.example.org/upload`: it lists every
setting that's too low.

The command line's `/etc/php/<version>/cli/php.ini` doesn't need changing:
from cron, `purge` only deletes files and has no time limit. `php index.php
check` reads that file too, so its warnings can be ignored when the info page
shows none.

## Cleanup

Run the purge every 5 minutes from cron, as the web server's user:

```
*/5 * * * * php /var/www/ptirc-webchat/extras/filehost/index.php purge >/dev/null
```

Keep the webchat's `upload.reuseHours` below the retention time (e.g. `1.5`
for 2 hours), or it may hand out links to files already deleted.

## Web server

`files/` must be writable by the web server user, and must never run
scripts. The examples assume the repo is at `/var/www/ptirc-webchat` with
the built webchat in `dist/`.

**Keep the repo out of any other site's web root.** The lockdown for `/f/`
below lives in the webchat's vhost and only applies to requests for that
site. If the repo sits where another site serves it (Debian's default site
serves `/var/www/html`), the same `files/` folder is reachable there without
it, and an uploaded `.php` file would run. Use a path like
`/var/www/ptirc-webchat`, or put the `files/` `<Directory>` block in global
config (e.g. `/etc/apache2/conf-available/filehost.conf` + `a2enconf
filehost`) so it applies to every site. `apache2ctl -S` lists what serves
what.

### Apache

```apache
DocumentRoot /var/www/ptirc-webchat/dist

# Uploads
Alias /upload /var/www/ptirc-webchat/extras/filehost/index.php
<Files "index.php">
    Require all granted
</Files>

# Files: static only, never executed or rendered as a page
Alias /f/ /var/www/ptirc-webchat/extras/filehost/files/
<Directory /var/www/ptirc-webchat/extras/filehost/files>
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
    Header set Content-Security-Policy "default-src 'none'; img-src 'self'; media-src 'self'; style-src 'unsafe-inline'; sandbox"
</Directory>
```

Needs `mod_alias` and `mod_headers`. With PHP-FPM instead of mod_php, drop
the `php_admin_flag` line (it's a mod_php directive); keep the `<Files "*">
SetHandler none` block, that's what stops FPM. On top of that, the uploader
itself stores `.php`, `.phtml`, `.phar`, `.cgi`, `.sh` and similar uploads as
`.txt`, so no runnable name ever lands in `files/`.

### nginx

```nginx
root /var/www/ptirc-webchat/dist;
client_max_body_size 11m;   # nginx's default is 1m

location = /upload {
    include fastcgi_params;
    fastcgi_param SCRIPT_FILENAME /var/www/ptirc-webchat/extras/filehost/index.php;
    fastcgi_param HTTPS on;
    fastcgi_pass unix:/run/php/php-fpm.sock;
}

location /f/ {
    alias /var/www/ptirc-webchat/extras/filehost/files/;
    location ~ /\. { deny all; }
    add_header X-Content-Type-Options "nosniff" always;
    add_header Content-Security-Policy "default-src 'none'; img-src 'self'; media-src 'self'; style-src 'unsafe-inline'; sandbox" always;
}
```

nginx only runs PHP where `fastcgi_pass` says so, so `/f/` stays static.

## Webchat config

```json
"upload": {
	"url": "/upload",
	"filesUrl": "/f/",
	"reuseHours": 1.5
}
```

`maxSizeMB` can be left out: the webchat asks `/upload?limits`. `filesUrl`
tells the webchat which links are uploads (for the "Embed uploaded files"
preview setting).
