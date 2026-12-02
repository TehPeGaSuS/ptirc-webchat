<?php
// Avatar host for ptirc-webchat. See README.md.
//
//   POST /avatar  file=<image> [token=<EXTJWT token>]  → URL of the avatar
//   POST /avatar  touch=<avatar URL or file name>      → 204, keeps it alive
//   GET  /avatar?limits                                → JSON for the webchat
//   php index.php purge | check                        → from cron / a shell
//
// Images are cut to a square, scaled to SIZE px and re-encoded as WebP,
// which also drops EXIF/GPS data and anything hidden in the file.
//
// Who owns an avatar is decided on IRC: the webchat publishes the URL with
// METADATA, which the server only lets you set on yourself. So uploads need
// no login. With extjwt configured, a valid token for a logged-in account
// gets one fixed file per account (replaced on change, per-account limits);
// everything else gets a new random file name, never overwriting anything.
class CONFIG
{
    const SIZE = 256;                 // px, square
    const QUALITY = 85;               // WebP quality 0-100
    const MAX_INPUT_MB = 5;           // biggest image accepted
    const MAX_PIXELS = 16000000;      // refuse bigger images (decompression bombs); GD needs ~4 bytes/pixel, ~2x during EXIF rotation, so memory_limit must cover ~128M
    const KEEP_DAYS = 90;             // delete avatars not used (touched) for this long
    const PER_HOUR = 10;              // uploads per hour per account, or per IP without one

    const STORE_PATH = __DIR__ . '/files/';
    const DB_PATH = __DIR__ . '/data/avatars.sqlite';
    const DOWNLOAD_PATH = 'a/%s';     // path part of the avatar URL
    const FORCE_HTTPS = true;

    // EXTJWT keys, any number: PEM public key files (ES256), or
    // 'secret:<string>' for HS256. Empty = tokens ignored.
    const JWT_KEYS = array(
        // __DIR__ . '/keys/extjwt.pub',
        // 'secret:the same secret as extjwt::secret',
    );
    const JWT_ISSUERS = array();      // accepted server names (iss); empty = any
    const REQUIRE_TOKEN = false;      // true: only logged-in accounts may upload

    const CLIENT_IP_HEADER = null;    // e.g. 'HTTP_CF_CONNECTING_IP' behind Cloudflare
    const CORS_ORIGIN = null;         // e.g. 'https://chat.example.org' if the webchat is elsewhere

    public static function SITE_URL() : string
    {
        $proto = ($_SERVER['HTTPS'] ?? 'off') == 'on' || CONFIG::FORCE_HTTPS ? 'https' : 'http';
        return "$proto://{$_SERVER['HTTP_HOST']}";
    }
}

function reply(int $code, string $text) : void
{
    http_response_code($code);
    header('Content-Type: text/plain; charset=utf-8');
    print("$text\n");
}

function client_ip() : string
{
    $h = CONFIG::CLIENT_IP_HEADER;
    if ($h !== null && !empty($_SERVER[$h]))
        return $_SERVER[$h];
    return $_SERVER['REMOTE_ADDR'] ?? 'cli';
}

function db() : PDO
{
    static $db = null;
    if ($db === null)
    {
        $dir = dirname(CONFIG::DB_PATH);
        if (!is_dir($dir))
            mkdir($dir, 0750, true);
        $db = new PDO('sqlite:' . CONFIG::DB_PATH);
        $db->setAttribute(PDO::ATTR_ERRMODE, PDO::ERRMODE_EXCEPTION);
        $db->exec('CREATE TABLE IF NOT EXISTS hits (who TEXT NOT NULL, at INTEGER NOT NULL)');
        $db->exec('CREATE INDEX IF NOT EXISTS hits_who ON hits (who, at)');
    }
    return $db;
}

// true if $who may upload once more this hour (and counts it)
function rate_ok(string $who) : bool
{
    $db = db();
    $since = time() - 3600;
    $db->prepare('DELETE FROM hits WHERE at < ?')->execute(array($since));
    $q = $db->prepare('SELECT COUNT(*) FROM hits WHERE who = ?');
    $q->execute(array($who));
    if ((int) $q->fetchColumn() >= CONFIG::PER_HOUR)
        return false;
    $db->prepare('INSERT INTO hits (who, at) VALUES (?, ?)')->execute(array($who, time()));
    return true;
}

// --- EXTJWT ---------------------------------------------------------------

function b64url_decode(string $s)
{
    return base64_decode(strtr($s, '-_', '+/') . str_repeat('=', (4 - strlen($s) % 4) % 4), true);
}

// JWT ES256 signatures are raw r||s; openssl_verify wants DER.
function es256_der(string $sig) : string
{
    $int = function(string $b) : string {
        $b = ltrim($b, "\0");
        if ($b === '' || ord($b[0]) > 0x7f)
            $b = "\0" . $b;
        return "\x02" . chr(strlen($b)) . $b;
    };
    $seq = $int(substr($sig, 0, 32)) . $int(substr($sig, 32, 32));
    return "\x30" . chr(strlen($seq)) . $seq;
}

// The token's claims if it's valid, signed by one of our keys and not
// expired; null otherwise.
function verify_token(string $jwt) : ?array
{
    if (empty(CONFIG::JWT_KEYS))
        return null;
    $parts = explode('.', $jwt);
    if (count($parts) !== 3)
        return null;
    list($h64, $p64, $s64) = $parts;
    $header = json_decode((string) b64url_decode($h64), true);
    $claims = json_decode((string) b64url_decode($p64), true);
    $sig = b64url_decode($s64);
    if (!is_array($header) || !is_array($claims) || $sig === false)
        return null;

    $data = "$h64.$p64";
    $alg = $header['alg'] ?? '';
    $ok = false;
    foreach (CONFIG::JWT_KEYS as $key)
    {
        if (strncmp($key, 'secret:', 7) === 0)
        {
            if ($alg === 'HS256' && hash_equals(hash_hmac('sha256', $data, substr($key, 7), true), $sig))
                $ok = true;
        }
        else if ($alg === 'ES256' && strlen($sig) === 64)
        {
            $pem = @file_get_contents($key);
            if ($pem !== false && openssl_verify($data, es256_der($sig), $pem, OPENSSL_ALGO_SHA256) === 1)
                $ok = true;
        }
        if ($ok)
            break;
    }
    if (!$ok)
        return null;
    if (!is_int($claims['exp'] ?? null) || $claims['exp'] < time())
        return null;
    if (!empty(CONFIG::JWT_ISSUERS) && !in_array($claims['iss'] ?? '', CONFIG::JWT_ISSUERS, true))
        return null;
    return $claims;
}

// --- images ---------------------------------------------------------------

// Square WebP of CONFIG::SIZE px from an uploaded image, or an error string.
function make_avatar(string $tmpfile, string $target)
{
    $info = @getimagesize($tmpfile);
    if ($info === false)
        return 'Not an image';
    list($w, $h, $type) = $info;
    if (!in_array($type, array(IMAGETYPE_JPEG, IMAGETYPE_PNG, IMAGETYPE_GIF, IMAGETYPE_WEBP), true))
        return 'Only JPEG, PNG, GIF and WebP images are accepted';
    if ($w < 1 || $h < 1 || $w * $h > CONFIG::MAX_PIXELS)
        return 'Image dimensions are too large';

    $src = @imagecreatefromstring(file_get_contents($tmpfile));
    if ($src === false)
        return 'Could not read the image';

    // phone photos are often stored sideways with an EXIF rotation
    if ($type === IMAGETYPE_JPEG && function_exists('exif_read_data'))
    {
        $exif = @exif_read_data($tmpfile);
        $rot = array(3 => 180, 6 => -90, 8 => 90)[$exif['Orientation'] ?? 1] ?? 0;
        if ($rot !== 0)
        {
            $r = imagerotate($src, $rot, 0);
            if ($r !== false)
            {
                imagedestroy($src);
                $src = $r;
            }
        }
    }

    $w = imagesx($src);
    $h = imagesy($src);
    $side = min($w, $h);
    $dst = imagecreatetruecolor(CONFIG::SIZE, CONFIG::SIZE);
    imagealphablending($dst, false);
    imagesavealpha($dst, true);
    imagefill($dst, 0, 0, imagecolorallocatealpha($dst, 0, 0, 0, 127));
    imagecopyresampled($dst, $src, 0, 0, intdiv($w - $side, 2), intdiv($h - $side, 2),
        CONFIG::SIZE, CONFIG::SIZE, $side, $side);
    imagedestroy($src);

    $tmp = $target . '.tmp' . bin2hex(random_bytes(4));
    $ok = imagewebp($dst, $tmp, CONFIG::QUALITY);
    imagedestroy($dst);
    if (!$ok || !rename($tmp, $target))
    {
        @unlink($tmp);
        return 'Could not save the avatar';
    }
    return true;
}

function avatar_url(string $name) : string
{
    return sprintf(CONFIG::SITE_URL() . '/' . CONFIG::DOWNLOAD_PATH, rawurlencode($name));
}

function random_name() : string
{
    $chars = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789';
    do
    {
        $id = '';
        foreach (str_split(random_bytes(12)) as $b)
            $id .= $chars[ord($b) % 62];
        $name = "$id.webp";
    } while (file_exists(CONFIG::STORE_PATH . $name));
    return $name;
}

function handle_upload() : void
{
    $file = $_FILES['file'];
    if ($file['error'] === UPLOAD_ERR_INI_SIZE || $file['error'] === UPLOAD_ERR_FORM_SIZE ||
        $file['size'] > CONFIG::MAX_INPUT_MB * 1024 * 1024)
    {
        reply(413, 'Image too large: the limit is ' . CONFIG::MAX_INPUT_MB . ' MiB');
        return;
    }
    if ($file['error'] !== UPLOAD_ERR_OK || !is_uploaded_file($file['tmp_name']))
    {
        reply(400, "Upload failed (PHP upload error {$file['error']})");
        return;
    }

    $claims = isset($_POST['token']) ? verify_token((string) $_POST['token']) : null;
    $account = $claims !== null ? (string) ($claims['account'] ?? '') : '';
    if ($account === '' && CONFIG::REQUIRE_TOKEN)
    {
        reply(403, 'Only logged-in users can set an avatar here');
        return;
    }
    if (!rate_ok($account !== '' ? "acct:" . strtolower($account) : "ip:" . client_ip()))
    {
        reply(429, 'Too many avatar changes, try again later');
        return;
    }

    if (!is_dir(CONFIG::STORE_PATH))
        mkdir(CONFIG::STORE_PATH, 0750, true);
    // one file per account (replaced on change), else a new random name
    $name = $account !== ''
        ? 'u-' . substr(hash('sha256', strtolower($account)), 0, 24) . '.webp'
        : random_name();
    $res = make_avatar($file['tmp_name'], CONFIG::STORE_PATH . $name);
    if ($res !== true)
    {
        reply(400, $res);
        return;
    }
    // ?v= changes with every upload, so a replaced account avatar isn't
    // served stale from caches
    $url = avatar_url($name) . ($account !== '' ? '?v=' . time() : '');
    reply(200, $url);
}

// The webchat touches its own avatar on every connect; untouched files are
// purged after KEEP_DAYS.
function handle_touch() : void
{
    $name = basename(parse_url((string) $_POST['touch'], PHP_URL_PATH) ?? '');
    if (preg_match('/^[A-Za-z0-9-]+\.webp$/', $name) && is_file(CONFIG::STORE_PATH . $name))
        touch(CONFIG::STORE_PATH . $name);
    http_response_code(204);
}

function purge() : void
{
    $n = 0;
    $limit = time() - CONFIG::KEEP_DAYS * 86400;
    foreach (glob(CONFIG::STORE_PATH . '*.webp') ?: array() as $f)
    {
        if (filemtime($f) < $limit && unlink($f))
            $n++;
    }
    foreach (glob(CONFIG::STORE_PATH . '*.tmp*') ?: array() as $f)
    {
        if (filemtime($f) < time() - 3600)
            @unlink($f);
    }
    print("Deleted $n avatars unused for " . CONFIG::KEEP_DAYS . " days\n");
}

function problems() : array
{
    $p = array();
    if (!function_exists('imagewebp'))
        $p[] = 'PHP GD with WebP support is missing (Debian/Ubuntu: php-gd)';
    if (!extension_loaded('pdo_sqlite'))
        $p[] = 'PHP SQLite (PDO) is missing (Debian/Ubuntu: php-sqlite3)';
    if (!empty(CONFIG::JWT_KEYS) && !extension_loaded('openssl'))
        $p[] = 'PHP OpenSSL is missing, needed for ES256 tokens';
    foreach (CONFIG::JWT_KEYS as $k)
    {
        if (strncmp($k, 'secret:', 7) !== 0 && !is_readable($k))
            $p[] = "JWT key file not readable: $k";
    }
    $max = CONFIG::MAX_INPUT_MB * 1024 * 1024;
    foreach (array('upload_max_filesize', 'post_max_size') as $ini)
    {
        $v = trim((string) ini_get($ini));
        $unit = array('K' => 1024, 'M' => 1048576, 'G' => 1073741824)[strtoupper(substr($v, -1))] ?? 1;
        $b = (int) $v * $unit;
        if ($b > 0 && $b < $max)
            $p[] = "php.ini: $ini ($v) is lower than MAX_INPUT_MB (" . CONFIG::MAX_INPUT_MB . " MiB)";
    }
    return $p;
}

// --- dispatch -------------------------------------------------------------

if (PHP_SAPI === 'cli')
{
    $cmd = $argv[1] ?? '';
    if ($cmd === 'purge')
        purge();
    else if ($cmd === 'check')
    {
        $p = problems();
        print($p ? implode("\n", $p) . "\n" : "OK\n");
    }
    else
        print("usage: php index.php purge|check\n");
    exit;
}

if (CONFIG::CORS_ORIGIN !== null)
{
    header('Access-Control-Allow-Origin: ' . CONFIG::CORS_ORIGIN);
    header('Vary: Origin');
}

$post_too_large = ($_SERVER['REQUEST_METHOD'] ?? '') === 'POST' && empty($_POST) && empty($_FILES) &&
    (int) ($_SERVER['CONTENT_LENGTH'] ?? 0) > 0;

if ($post_too_large)
    reply(413, 'Image too large: the limit is ' . CONFIG::MAX_INPUT_MB . ' MiB');
else if (isset($_FILES['file']))
    handle_upload();
else if (isset($_POST['touch']))
    handle_touch();
else if (isset($_GET['limits']))
{
    header('Content-Type: application/json');
    print(json_encode(array(
        'maxSizeMB' => CONFIG::MAX_INPUT_MB,
        'size' => CONFIG::SIZE,
        'token' => empty(CONFIG::JWT_KEYS) ? 'off' : (CONFIG::REQUIRE_TOKEN ? 'required' : 'optional'),
    )) . "\n");
}
else
{
    $p = problems();
    reply($p ? 500 : 200, $p ? "Avatar host misconfigured:\n" . implode("\n", $p) : 'Avatar host for the webchat. Nothing to see here.');
}
