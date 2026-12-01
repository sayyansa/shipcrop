<?php
/**
 * ShipCrop.com - Hostinger Server Configuration
 * 
 * IMPORTANT: Set your Hostinger MySQL database credentials below.
 * On Hostinger, you create a MySQL database in hPanel under "Databases" -> "MySQL Databases".
 * Hostinger databases typically have names like `u123456789_shipcrop`.
 * 
 * Direct HTTP access to this file is blocked by .htaccess.
 */

// Prevent direct web access
if (!defined('SHIPCROP_API_ENTRY')) {
    http_response_code(403);
    die(json_encode(['error' => 'Direct access forbidden.']));
}

// -----------------------------------------------------------------------------
// 1. Hostinger MySQL / MariaDB Database Credentials
// -----------------------------------------------------------------------------
// Update these values with the database details created in Hostinger hPanel:
define('DB_HOST', getenv('DB_HOST') ?: 'localhost');
define('DB_PORT', getenv('DB_PORT') ?: '3306');
define('DB_NAME', getenv('DB_NAME') ?: 'u123456789_shipcrop');
define('DB_USER', getenv('DB_USER') ?: 'u123456789_admin');
define('DB_PASS', getenv('DB_PASS') ?: 'YourStrongDbPasswordHere');
define('DB_CHARSET', 'utf8mb4');

// -----------------------------------------------------------------------------
// 2. Security & Session Policies
// -----------------------------------------------------------------------------
define('SESSION_LIFETIME_MS', 30 * 24 * 60 * 60 * 1000); // 30 days in milliseconds
define('MAX_FAILED_ATTEMPTS', 5);                   // 5 login attempts
define('LOCKOUT_DURATION_MS', 15 * 60 * 1000);      // 15 minutes lockout

// -----------------------------------------------------------------------------
// 2b. Master Admin Password (emergency admin login, server-side only)
// -----------------------------------------------------------------------------
// A single emergency password for admin/login, read ONLY from this server-side
// config (or the MASTER_ADMIN_PASS environment variable). Leave it EMPTY ('')
// to disable the master-password path completely -- admin login then works
// only with the password whose PBKDF2 hash is stored in the database /
// data/admin.json.
//
// IMPORTANT: Set the real value ONLY in the copy of this file that lives on
// the Hostinger server (hPanel -> File Manager -> api/config.php). NEVER put
// the real value in any copy that goes to GitHub, a zip shared with anyone,
// or the Antigravity project -- the shipped default must stay ''.
define('MASTER_ADMIN_PASS', getenv('MASTER_ADMIN_PASS') ?: '');

// -----------------------------------------------------------------------------
// 3. Fallback Storage Configuration
// -----------------------------------------------------------------------------
// If MySQL is not yet configured or in transition, API gracefully uses canonical JSON files.
define('ENABLE_JSON_FALLBACK', true);

// -----------------------------------------------------------------------------
// 4. Customer Support Email & SMTP Configuration
// -----------------------------------------------------------------------------
// For Hostinger Webmail / Titan Email / cPanel Mail:
// Hostinger SMTP host: smtp.hostinger.com (Port 465 with SSL, or Port 587 with TLS)
define('SUPPORT_EMAIL', getenv('SUPPORT_EMAIL') ?: 'support@shipcrop.com');
define('SUPPORT_NAME', getenv('SUPPORT_NAME') ?: 'ShipCrop Customer Support');
define('SMTP_HOST', getenv('SMTP_HOST') ?: 'smtp.hostinger.com');
define('SMTP_PORT', intval(getenv('SMTP_PORT') ?: 465));
define('SMTP_USER', getenv('SMTP_USER') ?: 'support@shipcrop.com');
define('SMTP_PASS', getenv('SMTP_PASS') ?: '');
define('SMTP_SECURE', getenv('SMTP_SECURE') ?: 'ssl'); // 'ssl' or 'tls'

// -----------------------------------------------------------------------------
// 5. SMS OTP Gateway Configuration (DLT Compliant for India)
// -----------------------------------------------------------------------------
define('SMS_PROVIDER', getenv('SMS_PROVIDER') ?: '2factor'); // 'msg91', '2factor', 'fast2sms', 'custom'
define('SMS_API_KEY', getenv('SMS_API_KEY') ?: '');
define('SMS_SENDER_ID', getenv('SMS_SENDER_ID') ?: 'SHPCRP'); // 6-character DLT Header
define('SMS_TEMPLATE_ID', getenv('SMS_TEMPLATE_ID') ?: ''); // DLT Template ID
define('SMS_ENTITY_ID', getenv('SMS_ENTITY_ID') ?: ''); // DLT Principal Entity ID
define('SMS_CUSTOM_URL', getenv('SMS_CUSTOM_URL') ?: '');

