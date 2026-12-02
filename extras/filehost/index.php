<?php
// single_php_filehost (https://github.com/Rouji/single_php_filehost, ISC,
// see LICENSE) as shipped with ptirc-webchat: links under /f/, clear errors
// for files over the size limits, ?limits for the webchat. See README.md.
class CONFIG
{
    const MAX_FILESIZE = 10; //max. filesize in MiB
    const MAX_FILEAGE = 2/24; //max. age of files in days (2/24 = 2 hours); enforced by "php index.php purge" from cron
    const MIN_FILEAGE = 2/24; //min. age of files in days; equal to MAX_FILEAGE = every file kept exactly that long
    const DECAY_EXP = 1; //high values penalise larger files more; no effect when MIN_FILEAGE == MAX_FILEAGE (recommended, see README)

    const UPLOAD_TIMEOUT = 5*60; //max. time an upload can take before it times out
    const MIN_ID_LENGTH = 8; //min. length of the random file ID (3 = ~262k names, guessable within the retention time)
    const MAX_ID_LENGTH = 24; //max. length of the random file ID, set to MIN_ID_LENGTH to disable
    const STORE_PATH = __DIR__ . '/files/'; //directory to store uploaded files in
    const LOG_PATH = null; //path to log uploads + resulting links to
    const DOWNLOAD_PATH = 'f/%s'; //the path part of the download url. %s = placeholder for filename
    const MAX_EXT_LEN = 7; //max. length for file extensions
    const EXTERNAL_HOOK = null; //external program to call for each upload
    const AUTO_FILE_EXT = false; //automatically try to detect file extension for files that have none

    const FORCE_HTTPS = true; //force generated links to be https:// (keep on behind a TLS-terminating proxy)
    const CORS_ORIGIN = null; //e.g. 'https://chat.example.org' when the webchat is on another domain; null = same domain only

    const ADMIN_EMAIL = 'admin@example.com';  //address for inquiries

    public static function SITE_URL() : string
    {
        $proto = ($_SERVER['HTTPS'] ?? 'off') == 'on' || CONFIG::FORCE_HTTPS ? 'https' : 'http';
        return "$proto://{$_SERVER['HTTP_HOST']}";
    }

    public static function SCRIPT_URL() : string
    {
        return CONFIG::SITE_URL().$_SERVER['REQUEST_URI'];
    }
};


// generate a random string of characters with given length
function rnd_str(int $len) : string
{
    $chars = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_';
    $chars_len = strlen($chars);
    $random = random_bytes($len);
    $out = '';

    for ($i = 0; $i < $len; ++$i)
    {
        $out .= $chars[ord($random[$i]) % $chars_len];
    }

    return $out;
}

// "413 Payload Too Large" with the effective limit, for the webchat to show
function too_large() : void
{
    $mib = max_upload_mib();
    header('HTTP/1.0 413 Payload Too Large');
    header('Content-Type: text/plain; charset=utf-8');
    print("File too large: the limit is $mib MiB\n");
}

// php.ini sizes like "8M" or "1G" in bytes
function ini_bytes(string $name) : int
{
    $v = trim((string) ini_get($name));
    $n = (int) $v;
    switch (strtoupper(substr($v, -1)))
    {
        case 'G': $n *= 1024;
        case 'M': $n *= 1024;
        case 'K': $n *= 1024;
    }
    return $n;
}

// the real limit: MAX_FILESIZE, or lower if php.ini says so
function max_upload_mib() : float
{
    $limit = CONFIG::MAX_FILESIZE * 1024 * 1024;
    foreach (array('upload_max_filesize', 'post_max_size') as $ini)
    {
        $b = ini_bytes($ini);
        if ($b > 0)
            $limit = min($limit, $b);
    }
    return round($limit / (1024 * 1024), 1);
}

// check php.ini settings and print warnings if anything's not configured properly
function check_config() : void
{
    $warn_config_value = function($ini_name, $var_name, $var_val)
    {
        $ini_val = $ini_name === 'upload_max_filesize' || $ini_name === 'post_max_size'
            ? ini_bytes($ini_name) / (1024 * 1024) : intval(ini_get($ini_name));
        if ($ini_val > 0 && $ini_val < $var_val)
            print("<pre>Warning: php.ini: $ini_name ($ini_val) set lower than $var_name ($var_val)\n</pre>");
    };

    $warn_config_value('upload_max_filesize', 'MAX_FILESIZE', CONFIG::MAX_FILESIZE);
    $warn_config_value('post_max_size', 'MAX_FILESIZE', CONFIG::MAX_FILESIZE);
    $warn_config_value('max_input_time', 'UPLOAD_TIMEOUT', CONFIG::UPLOAD_TIMEOUT);
    $warn_config_value('max_execution_time', 'UPLOAD_TIMEOUT', CONFIG::UPLOAD_TIMEOUT);
}

//extract extension from a path (does not include the dot)
function ext_by_path(string $path) : string
{
    $ext = pathinfo($path, PATHINFO_EXTENSION);
    //special handling of .tar.* archives
    $ext2 = pathinfo(substr($path,0,-(strlen($ext)+1)), PATHINFO_EXTENSION);
    if ($ext2 === 'tar')
    {
        $ext = $ext2.'.'.$ext;
    }
    return $ext;
}

function ext_by_finfo(string $path) : string
{
    $finfo = finfo_open(FILEINFO_EXTENSION);
    $finfo_ext = finfo_file($finfo, $path);
    finfo_close($finfo);
    if ($finfo_ext != '???')
    {
        return explode('/', $finfo_ext, 2)[0];
    }
    else
    {
        $finfo = finfo_open();
        $finfo_info = finfo_file($finfo, $path);
        finfo_close($finfo);
        if (strstr($finfo_info, 'text') !== false)
        {
            return 'txt';
        }
    }
    return '';
}

// store an uploaded file, given its name and temporary path (e.g. values straight out of $_FILES)
// files are stored wit a randomised name, but with their original extension
//
// $name: original filename
// $tmpfile: temporary path of uploaded file
// $formatted: set to true to display formatted message instead of bare link
function store_file(string $name, string $tmpfile, bool $keep_name = false, bool $formatted = false) : void
{
    //create folder, if it doesn't exist
    if (!file_exists(CONFIG::STORE_PATH))
    {
        mkdir(CONFIG::STORE_PATH, 0750, true); //TODO: error handling
    }

    //check file size
    $size = filesize($tmpfile);
    if ($size > CONFIG::MAX_FILESIZE * 1024 * 1024)
    {
        too_large();
        return;
    }
    if ($size == 0)
    {
        header('HTTP/1.0 400 Bad Request');
        print("Error 400: Uploaded file is empty\n");
        return;
    }

    $ext = ext_by_path($name);
    if (empty($ext) && CONFIG::AUTO_FILE_EXT)
    {
        $ext = ext_by_finfo($tmpfile);
    }
    $ext = substr($ext, 0, CONFIG::MAX_EXT_LEN);
    // Never store a name the web server might run: Apache with PHP-FPM or
    // mod_php hands *.php etc. to PHP through a global SetHandler, which
    // the files/ lockdown can't always undo. Such files become .txt.
    if (preg_match('/^(php\d*|pht|phtml|phar|phps|shtml|cgi|pl|py|sh|asp|aspx|jsp|htaccess)$/i', $ext))
    {
        $ext = 'txt';
    }
    $tries_per_len=3; //try random names a few times before upping the length

    $id_length=CONFIG::MIN_ID_LENGTH;
    if(isset($_POST['id_length']) && ctype_digit($_POST['id_length'])) {
        $id_length = max(CONFIG::MIN_ID_LENGTH, min(CONFIG::MAX_ID_LENGTH, $_POST['id_length']));
    }

    $sanitised_noext = null;
    if ($keep_name){
        $sanitised_noext = preg_replace('/[^\p{L}\p{N}._-]/u', '_', pathinfo($name, PATHINFO_FILENAME));
        // no leading dot: dotfiles are hidden from downloads and from purge
        $sanitised_noext = ltrim($sanitised_noext, '.');
    }
    if (empty($sanitised_noext)){
        $keep_name = false;
    }

    $make_basename = function(int $len) use ($ext, $sanitised_noext, $keep_name) {
        $id = rnd_str($len);
        $base = $keep_name ? $sanitised_noext . '_' . $id : $id;
        return $base . (empty($ext) ? '' : '.' . $ext);
    };

    for ($len = $id_length; ; ++$len)
    {
        for ($n=0; $n<=$tries_per_len; ++$n)
        {
            $basename = $make_basename($len);
            $target_file = CONFIG::STORE_PATH . $basename;

            if (!file_exists($target_file))
                break 2;
        }
    }

    $res = move_uploaded_file($tmpfile, $target_file);
    if (!$res)
    {
        //TODO: proper error handling?
        header('HTTP/1.0 520 Unknown Error');
        return;
    }

    if (CONFIG::EXTERNAL_HOOK !== null)
    {
        putenv('REMOTE_ADDR='.$_SERVER['REMOTE_ADDR']);
        putenv('ORIGINAL_NAME='.$name);
        putenv('STORED_FILE='.$target_file);
        $ret = -1;
        $out = null;
        $last_line = exec(CONFIG::EXTERNAL_HOOK, $out, $ret);
        if ($last_line !== false && $ret !== 0)
        {
            unlink($target_file);
            header('HTTP/1.0 400 Bad Request');
            print("Error: $last_line\n");
            return;
        }
    }

    //print the download link of the file
    $url = sprintf(CONFIG::SITE_URL().'/'.CONFIG::DOWNLOAD_PATH, rawurlencode($basename));

    if ($formatted)
    {
        $display_url = sprintf(CONFIG::SITE_URL().'/'.CONFIG::DOWNLOAD_PATH, htmlspecialchars($basename, ENT_QUOTES));
        print("<pre>Access your file here: <a href=\"$url\">$display_url</a></pre>");
    }
    else
    {
        print("$url\n");
    }

    // log uploader's IP, original filename, etc.
    if (CONFIG::LOG_PATH)
    {
        file_put_contents(
            CONFIG::LOG_PATH,
            implode("\t", array(
                date('c'),
                $_SERVER['REMOTE_ADDR'],
                $size,
                escapeshellarg($name),
                $basename
            )) . "\n",
            FILE_APPEND
        );
    }
}

// purge all files older than their retention period allows.
function purge_files() : void
{
    $num_del = 0;    //number of deleted files
    $total_size = 0; //total size of deleted files

    //for each stored file
    foreach (scandir(CONFIG::STORE_PATH) as $file)
    {
        //skip virtual . and .. files
        //skip . and .., and dotfiles like .htaccess/.gitkeep
        if ($file[0] === '.')
        {
            continue;
        }

        $file = CONFIG::STORE_PATH . $file;

        $file_size = filesize($file) / (1024*1024); //size in MiB
        $file_age = (time()-filemtime($file)) / (60*60*24); //age in days

        //keep all files below the min age
        if ($file_age < CONFIG::MIN_FILEAGE)
        {
            continue;
        }

        //calculate the maximum age in days for this file
        $file_max_age = CONFIG::MIN_FILEAGE +
                        (CONFIG::MAX_FILEAGE - CONFIG::MIN_FILEAGE) *
                        pow(1 - ($file_size / CONFIG::MAX_FILESIZE), CONFIG::DECAY_EXP);

        //delete if older
        if ($file_age > $file_max_age)
        {
            unlink($file);

            print("deleted $file, $file_size MiB, $file_age days old\n");
            $num_del += 1;
            $total_size += $file_size;
        }
    }
    print("Deleted $num_del files totalling $total_size MiB\n");
}

function send_text_file(string $filename, string $content) : void
{
    header('Content-type: application/octet-stream');
    header("Content-Disposition: attachment; filename=\"$filename\"");
    header('Content-Length: '.strlen($content));
    print($content);
}

// send a ShareX custom uploader config as .json
function send_sharex_config() : void
{
    $name = $_SERVER['SERVER_NAME'];
    $site_url = str_replace("?sharex", "", CONFIG::SCRIPT_URL());
    send_text_file($name.'.sxcu', <<<EOT
{
  "Version": "18.0.2",
  "DestinationType": "ImageUploader, FileUploader",
  "RequestMethod": "POST",
  "RequestURL": "$site_url",
  "FileFormName": "file",
  "Body": "MultipartFormData"
}
EOT);
}

// send a Hupl uploader config as .hupl (which is just JSON)
function send_hupl_config() : void
{
    $name = $_SERVER['SERVER_NAME'];
    $site_url = str_replace("?hupl", "", CONFIG::SCRIPT_URL());
    send_text_file($name.'.hupl', <<<EOT
{
  "name": "$name",
  "type": "http",
  "targetUrl": "$site_url",
  "fileParam": "file"
}
EOT);
}

// "2 hours", "1 day", "7 days": ages are configured in (fractional) days
function format_age(float $days) : string
{
    if ($days < 1)
    {
        $h = round($days * 24, 1);
        return $h . ($h == 1 ? ' hour' : ' hours');
    }
    $d = round($days, 1);
    return $d . ($d == 1 ? ' day' : ' days');
}

// print a plaintext info page, explaining what this script does and how to
// use it, how to upload, etc.
function print_index() : void
{
    // HTML-escaped: the URL comes from the request (Host, path)
    $site_url = htmlspecialchars(CONFIG::SCRIPT_URL(), ENT_QUOTES);
    $sharex_url = $site_url.'?sharex';
    $hupl_url = $site_url.'?hupl';
    $decay = CONFIG::DECAY_EXP;
    $min_age = format_age(CONFIG::MIN_FILEAGE);
    $max_size = CONFIG::MAX_FILESIZE;
    $max_age = format_age(CONFIG::MAX_FILEAGE);
    $mail = CONFIG::ADMIN_EMAIL;
    $max_id_length = CONFIG::MAX_ID_LENGTH;

    if (CONFIG::MIN_FILEAGE == CONFIG::MAX_FILEAGE)
    {
        $retention = "Files are deleted after $max_age.\n";
    }
    else
    {
        $retention = <<<EOR
Files are kept for a minimum of $min_age, and a maximum of $max_age.

How long a file is kept depends on its size. Larger files are deleted earlier 
than small ones. This relation is non-linear and skewed in favour of small 
files.

The exact formula for determining the maximum age for a file is:

MIN_AGE + (MAX_AGE - MIN_AGE) * (1-(FILE_SIZE/MAX_SIZE))^$decay

EOR;
    }

    $length_info = "\nTo use a longer file ID (up to $max_id_length characters), add -F id_length=&lt;number&gt;\n";
    if (CONFIG::MIN_ID_LENGTH == CONFIG::MAX_ID_LENGTH)
    {
        $length_info  = "";
    }

echo <<<EOT
<!DOCTYPE html>
<html lang="en">
<head>
    <title>Filehost</title>
    <meta name="description" content="Minimalistic service for sharing temporary files." />
    <meta name="viewport" content="width=device-width, initial-scale=1" />
</head>
<body>
<pre>
 === How To Upload ===
You can upload files to this site via a simple HTTP POST, e.g. using curl:
curl -F "file=@/path/to/your/file.jpg" $site_url

Or if you want to pipe to curl *and* have a file extension, add a "filename":
echo "hello" | curl -F "file=@-;filename=.txt" $site_url

To keep the (sanitised) filename in the generated link, add "keep_name":
curl -F "file=@/path/to/your/file.jpg" -F "keep_name=1" $site_url
$length_info
On Windows, you can use <a href="https://getsharex.com/">ShareX</a> and import <a href="$sharex_url">this</a> custom uploader.
On Android, you can use an app called <a href="https://github.com/Rouji/Hupl">Hupl</a> with <a href="$hupl_url">this</a> uploader.


Or simply choose a file and click "Upload" below:
(Hint: If you're lucky, your browser may support drag-and-drop onto the file 
selection input.)
</pre>
<form id="frm" method="post" enctype="multipart/form-data">
<input type="file" name="file" id="file" />
<input type="hidden" name="formatted" value="true" />
<input type="submit" value="Upload"/><br/>
<label for="keep_name">Keep filename</label>
<input type="checkbox" name="keep_name" id="keep_name" />
</form>
<pre>

 === File Sizes etc. ===
The maximum allowed file size is $max_size MiB.

$retention


 === Source ===
The PHP script used to provide this service is open source and available on 
<a href="https://github.com/Rouji/single_php_filehost">GitHub</a>


 === Contact ===
If you want to report abuse of this service, or have any other inquiries, 
please write an email to $mail
</pre>
</body>
</html>
EOT;
}


if (CONFIG::CORS_ORIGIN !== null)
{
    header('Access-Control-Allow-Origin: ' . CONFIG::CORS_ORIGIN);
    header('Access-Control-Expose-Headers: Location');
    header('Vary: Origin');
}

$post_too_large = ($_SERVER['REQUEST_METHOD'] ?? '') === 'POST' && empty($_FILES) &&
    (int) ($_SERVER['CONTENT_LENGTH'] ?? 0) > ini_bytes('post_max_size');
$file_error = $_FILES['file']['error'] ?? UPLOAD_ERR_OK;

// decide what to do, based on POST parameters etc.
if ($post_too_large || $file_error === UPLOAD_ERR_INI_SIZE || $file_error === UPLOAD_ERR_FORM_SIZE)
{
    // PHP dropped the file before we saw it
    too_large();
}
else if ($file_error !== UPLOAD_ERR_OK)
{
    header('HTTP/1.0 400 Bad Request');
    header('Content-Type: text/plain; charset=utf-8');
    print("Upload failed (PHP upload error $file_error)\n");
}
else if (isset($_GET['limits']))
{
    header('Content-Type: application/json');
    print(json_encode(array('maxSizeMB' => max_upload_mib())) . "\n");
}
else if (isset($_FILES['file']['name']) &&
    isset($_FILES['file']['tmp_name']) &&
    is_uploaded_file($_FILES['file']['tmp_name']))
{
    //file was uploaded, store it
    $formatted = isset($_REQUEST['formatted']);
    $keep_name = isset($_REQUEST['keep_name']);
    store_file($_FILES['file']['name'],
              $_FILES['file']['tmp_name'],
              $keep_name,
              $formatted);
}
else if (isset($_GET['sharex']))
{
    send_sharex_config();
}
else if (isset($_GET['hupl']))
{
    send_hupl_config();
}
else if (PHP_SAPI === 'cli' && ($argv[1] ?? null) === 'purge')
{
    purge_files();
}
else if (PHP_SAPI === 'cli' && ($argv[1] ?? null) === 'check')
{
    // "php index.php check": php.ini warnings in the terminal
    ob_start();
    check_config();
    $w = trim(strip_tags(ob_get_clean()));
    print($w === '' ? "php.ini OK for MAX_FILESIZE " . CONFIG::MAX_FILESIZE . " MiB\n" : "$w\n");
}
else
{
    check_config();
    print_index();
}
