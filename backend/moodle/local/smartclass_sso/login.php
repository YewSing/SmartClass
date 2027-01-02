<?php
require_once(__DIR__ . '/../../config.php');

header('Cache-Control: no-store, private');
header('Referrer-Policy: no-referrer');

$ticket = required_param('ticket', PARAM_RAW_TRIMMED);
$secret = get_config('local_smartclass_sso', 'secret');

function local_smartclass_sso_invalid_ticket(): void {
    throw new moodle_exception('invalidticket', 'local_smartclass_sso');
}

function local_smartclass_sso_decode_part(string $part): array {
    $padded = strtr($part, '-_', '+/');
    $padded .= str_repeat('=', (4 - strlen($padded) % 4) % 4);
    $decoded = base64_decode($padded, true);
    if ($decoded === false) {
        local_smartclass_sso_invalid_ticket();
    }

    try {
        $value = json_decode($decoded, true, 512, JSON_THROW_ON_ERROR);
    } catch (JsonException $exception) {
        local_smartclass_sso_invalid_ticket();
    }
    if (!is_array($value)) {
        local_smartclass_sso_invalid_ticket();
    }
    return $value;
}

function local_smartclass_sso_validate_target(string $target): string {
    $parts = parse_url($target);
    if ($parts === false || isset($parts['scheme']) || isset($parts['host']) ||
            isset($parts['user']) || isset($parts['pass'])) {
        local_smartclass_sso_invalid_ticket();
    }

    $path = $parts['path'] ?? '/';
    $decodedpath = rawurldecode($path);
    if ($path === '' || $path[0] !== '/' || str_starts_with($decodedpath, '//') ||
            str_contains($decodedpath, '\\') ||
            preg_match('/[\x00-\x1F\x7F]/', $target) ||
            preg_match('~(?:^|/)\.{1,2}(?:/|$)~', $decodedpath)) {
        local_smartclass_sso_invalid_ticket();
    }
    return $target;
}

if (!is_string($secret) || strlen($secret) < 32 || strlen($ticket) > 4096) {
    local_smartclass_sso_invalid_ticket();
}

$segments = explode('.', $ticket);
if (count($segments) !== 3 || $segments[0] === '' || $segments[1] === '' || $segments[2] === '') {
    local_smartclass_sso_invalid_ticket();
}

$header = local_smartclass_sso_decode_part($segments[0]);
$claims = local_smartclass_sso_decode_part($segments[1]);
$signature = base64_decode(strtr($segments[2], '-_', '+/'), true);
$signeddata = $segments[0] . '.' . $segments[1];
$expected = hash_hmac('sha256', $signeddata, $secret, true);
if ($signature === false || !hash_equals($expected, $signature) ||
        ($header['alg'] ?? null) !== 'HS256' || ($header['typ'] ?? null) !== 'JWT') {
    local_smartclass_sso_invalid_ticket();
}

$now = time();
$userid = $claims['sub'] ?? null;
$issuedat = $claims['iat'] ?? null;
$expires = $claims['exp'] ?? null;
$jti = $claims['jti'] ?? null;
$returnto = $claims['to'] ?? null;
if (($claims['iss'] ?? null) !== 'smartclass' || ($claims['aud'] ?? null) !== 'smartclass-moodle' ||
        !is_int($userid) || $userid < 1 || !is_int($issuedat) || !is_int($expires) ||
        $issuedat > $now + 15 || $expires <= $now || $expires <= $issuedat ||
        $expires - $issuedat > 60 || !is_string($jti) ||
        !preg_match('/^[A-Za-z0-9_-]{20,64}$/', $jti) || !is_string($returnto)) {
    local_smartclass_sso_invalid_ticket();
}
$returnto = local_smartclass_sso_validate_target($returnto);

$user = $DB->get_record('user', ['id' => $userid, 'deleted' => 0, 'suspended' => 0]);
if (!$user || isguestuser($user) || is_siteadmin($user)) {
    local_smartclass_sso_invalid_ticket();
}

$DB->delete_records_select('local_smartclass_sso_used', 'expires < :now', ['now' => $now]);
$transaction = $DB->start_delegated_transaction();
try {
    $DB->execute(
        'INSERT INTO {local_smartclass_sso_used} (jti, expires) VALUES (:jti, :expires)',
        ['jti' => $jti, 'expires' => $expires]
    );
    $transaction->allow_commit();
} catch (dml_write_exception $exception) {
    $transaction->rollback();
    local_smartclass_sso_invalid_ticket();
}

complete_user_login($user);
redirect(rtrim($CFG->wwwroot, '/') . $returnto);
