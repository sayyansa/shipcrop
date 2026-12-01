-- ==============================================================================
-- ShipCrop.com - MySQL / MariaDB Database Schema for Hostinger
-- Complete relational schema for Admin Authentication, Sessions, Draft/Published
-- Website Settings, Marketplace Presets, PDF Tools Suite, and Support Inquiries.
-- Compatible with Hostinger Shared Hosting, cPanel, hPanel, and MySQL 5.7+ / MariaDB 10.3+
-- ==============================================================================

SET NAMES utf8mb4;
SET FOREIGN_KEY_CHECKS = 0;

-- ------------------------------------------------------------------------------
-- 1. Table: admin_users
-- Stores cryptographically salted and PBKDF2-hashed administrator credentials.
-- Never stores plain text passwords.
-- ------------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS `admin_users` (
  `id` INT UNSIGNED NOT NULL AUTO_INCREMENT,
  `username` VARCHAR(64) NOT NULL,
  `salt` VARCHAR(64) NOT NULL COMMENT '16 random bytes in hex (32 chars)',
  `password_hash` VARCHAR(128) NOT NULL COMMENT 'PBKDF2 SHA-256 64-byte key in hex (128 chars)',
  `iterations` INT UNSIGNED NOT NULL DEFAULT 100000,
  `keylen` INT UNSIGNED NOT NULL DEFAULT 64,
  `digest` VARCHAR(32) NOT NULL DEFAULT 'sha256',
  `role` VARCHAR(64) NOT NULL DEFAULT 'Super Administrator',
  `created_at` DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  `updated_at` DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  PRIMARY KEY (`id`),
  UNIQUE KEY `uk_username` (`username`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- Initial Administrator Account
-- No default admin is seeded: a known default password must never ship with
-- the schema. Create the first admin on the server only, by inserting a row
-- with a salt + PBKDF2-SHA256 hash of a password you choose yourself, or let
-- the server-side data/admin.json be created through your own setup step.

-- ------------------------------------------------------------------------------
-- 2. Table: admin_sessions
-- Active bearer tokens issued on successful login. Expire after 12 hours.
-- ------------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS `admin_sessions` (
  `id` INT UNSIGNED NOT NULL AUTO_INCREMENT,
  `token` VARCHAR(64) NOT NULL COMMENT 'Cryptographically secure 64-character hex string',
  `username` VARCHAR(64) NOT NULL,
  `ip` VARCHAR(45) NOT NULL,
  `user_agent` TEXT,
  `expires_at` BIGINT NOT NULL COMMENT 'Unix epoch timestamp in milliseconds',
  `created_at` DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (`id`),
  UNIQUE KEY `uk_token` (`token`),
  KEY `idx_expires` (`expires_at`),
  KEY `idx_username` (`username`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- ------------------------------------------------------------------------------
-- 3. Table: admin_login_attempts
-- IP-based sliding window rate limiter: Max 5 failed attempts per 15 minutes.
-- ------------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS `admin_login_attempts` (
  `id` INT UNSIGNED NOT NULL AUTO_INCREMENT,
  `ip` VARCHAR(45) NOT NULL,
  `count` INT UNSIGNED NOT NULL DEFAULT 0,
  `last_attempt` BIGINT NOT NULL COMMENT 'Unix epoch timestamp in milliseconds',
  `locked_until` BIGINT NOT NULL DEFAULT 0 COMMENT 'Unix epoch timestamp in milliseconds',
  PRIMARY KEY (`id`),
  UNIQUE KEY `uk_ip` (`ip`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- ------------------------------------------------------------------------------
-- 4. Table: site_settings
-- Relational storage for Live Published and Draft Website Content.
-- Enables Save Draft -> Preview Draft -> Publish Changes workflow.
-- ------------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS `site_settings` (
  `id` INT UNSIGNED NOT NULL AUTO_INCREMENT,
  `scope` VARCHAR(32) NOT NULL COMMENT 'published = live public, draft = working changes',
  `settings_json` LONGTEXT NOT NULL COMMENT 'JSON payload with announcement, hero, marketplaces, tools',
  `version` INT UNSIGNED NOT NULL DEFAULT 1 COMMENT 'Incremented on each publish for cache busting',
  `published_at` DATETIME DEFAULT NULL,
  `updated_by` VARCHAR(64) NOT NULL DEFAULT 'admin',
  `updated_at` DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  PRIMARY KEY (`id`),
  UNIQUE KEY `uk_scope` (`scope`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- Initial Seed Data: Published and Draft settings
INSERT INTO `site_settings` (`scope`, `settings_json`, `version`, `published_at`, `updated_by`)
VALUES 
(
  'published',
  '{"siteTitle":"ShipCrop","siteTagline":"Shipping Label Cropper","heroHeading":"Shipping Labels Made Simple","heroSubtitle":"Crop and organize shipping labels for easy printing.","announcement":{"enabled":true,"message":"Special Thermal Printing Update for ShipCrop Sellers!","type":"info"},"toolLock":{"enabled":true,"password":"2026","unlockedTools":["orderflow"]},"defaultMarketplace":"flipkart","activeMarketplaces":{"amazon":true,"flipkart":true,"healthmug":true,"meesho":true},"activeTools":{"orderflow":true,"merge":true,"split":true,"crop":true,"pdf2img":true,"img2pdf":true}}',
  1,
  CURRENT_TIMESTAMP,
  'admin'
),
(
  'draft',
  '{"siteTitle":"ShipCrop","siteTagline":"Shipping Label Cropper","heroHeading":"Shipping Labels Made Simple","heroSubtitle":"Crop and organize shipping labels for easy printing.","announcement":{"enabled":true,"message":"Special Thermal Printing Update for ShipCrop Sellers!","type":"info"},"toolLock":{"enabled":true,"password":"2026","unlockedTools":["orderflow"]},"defaultMarketplace":"flipkart","activeMarketplaces":{"amazon":true,"flipkart":true,"healthmug":true,"meesho":true},"activeTools":{"orderflow":true,"merge":true,"split":true,"crop":true,"pdf2img":true,"img2pdf":true}}',
  1,
  CURRENT_TIMESTAMP,
  'admin'
) ON DUPLICATE KEY UPDATE `updated_at` = CURRENT_TIMESTAMP;

-- ------------------------------------------------------------------------------
-- 5. Table: platforms
-- Supported e-commerce shipping label platforms (Amazon, Flipkart, Meesho, Healthmug).
-- ------------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS `platforms` (
  `id` VARCHAR(64) NOT NULL,
  `name` VARCHAR(128) NOT NULL,
  `description` TEXT,
  `output_size` VARCHAR(32) DEFAULT '100x150',
  `custom_width` INT DEFAULT NULL,
  `custom_height` INT DEFAULT NULL,
  `unit` VARCHAR(16) DEFAULT 'mm',
  `keywords_json` TEXT,
  `crop_mode` VARCHAR(64) DEFAULT 'standard',
  `crop_margins_json` TEXT,
  `status` VARCHAR(32) NOT NULL DEFAULT 'active',
  `enabled` TINYINT(1) NOT NULL DEFAULT 1,
  `updated_at` DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  PRIMARY KEY (`id`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- Initial Seed: Supported Marketplaces
INSERT INTO `platforms` (`id`, `name`, `description`, `output_size`, `custom_width`, `custom_height`, `unit`, `keywords_json`, `crop_mode`, `crop_margins_json`, `status`, `enabled`)
VALUES
(
  'amazon',
  'Amazon',
  'Amazon Easy Ship, ATS & Self-Ship shipping labels (4 × 6 inch standard thermal) — Removes Invoice Label below',
  '100x150',
  100,
  150,
  'mm',
  '["amazon","ats","atspl","fba","shipment","amazon.in","sold on: www.amazon.in","awb #","pkg id","easy ship","amazon seller","amzn","ats logistics","delivery station","sortzone","pdd:"]',
  'amazon-style',
  '{"top":0,"bottom":50,"left":2,"right":2}',
  'active',
  1
),
(
  'flipkart',
  'Flipkart',
  'Flipkart Seller shipping label (Ekart / 3PL, excludes Tax Invoice below)',
  '75x125',
  75,
  125,
  'mm',
  '["flipkart","e-kart logistics","ekart","fkg","mp_order","fk-order","flipkart internet","fmpp","fmpc","instakart"]',
  'flipkart-style',
  '{"top":0,"bottom":50,"left":2,"right":2}',
  'active',
  1
),
(
  'healthmug',
  'Healthmug',
  'Healthmug pharmacy & wellness shipping label (excludes GST/Invoice below)',
  '115x163',
  115,
  163,
  'mm',
  '["healthmug","health mug","hm-","hmtsd","hm","healthmug.com","ordered from: healthmug","ordered through healthmug","od26"]',
  'healthmug-style',
  '{"top":0,"bottom":50,"left":2,"right":2}',
  'active',
  1
),
(
  'meesho',
  'Meesho',
  'Meesho Supplier shipping slip (preserves Customer Slip + SKU Details, cuts Tax Invoice below)',
  'auto',
  NULL,
  NULL,
  'mm',
  '["meesho","fashnear","destination code","return code","supplier copy","if undelivered, return to"]',
  'meesho-style',
  '{"top":0,"bottom":50,"left":2,"right":2}',
  'active',
  1
) ON DUPLICATE KEY UPDATE `name` = VALUES(`name`);

-- ------------------------------------------------------------------------------
-- 6. Table: tools
-- PDF utilities suite (OrderFlow, Merge, Remove, Crop, Split, PDF to Image, etc.)
-- ------------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS `tools` (
  `id` VARCHAR(64) NOT NULL,
  `name` VARCHAR(128) NOT NULL,
  `badge` VARCHAR(16) DEFAULT NULL,
  `badge_bg` VARCHAR(32) DEFAULT NULL,
  `badge_color` VARCHAR(32) DEFAULT NULL,
  `description` TEXT,
  `route` VARCHAR(255) NOT NULL,
  `status` VARCHAR(32) NOT NULL DEFAULT 'active',
  `enabled` TINYINT(1) NOT NULL DEFAULT 1,
  `updated_at` DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  PRIMARY KEY (`id`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- Initial Seed: PDF Tools
INSERT INTO `tools` (`id`, `name`, `badge`, `badge_bg`, `badge_color`, `description`, `route`, `status`, `enabled`)
VALUES
('orderflow', 'OrderFlow', 'OF', '#EFF6FF', '#2563EB', 'Group orders by courier and process bulk thermal labels', 'orderflow.html', 'active', 1),
('merge', 'Merge PDF', 'MG', '#ECFDF5', '#059669', 'Combine multiple PDF files into a single unified document', 'tools.html?tool=merge', 'active', 1),
('remove', 'Remove Pages', 'RM', '#FEE2E2', '#DC2626', 'Delete selected pages from any PDF document', 'tools.html?tool=remove', 'active', 1),
('crop', 'Crop PDF', 'CR', '#EFF6FF', '#2563EB', 'Standard thermal 4×6 and custom shipping label crop', 'index.html', 'active', 1),
('split', 'Split PDF', 'SP', '#FEF3C7', '#D97706', 'Separate PDF into individual pages or custom page ranges', 'tools.html?tool=split', 'active', 1),
('pdf-to-img', 'PDF to Image', 'IMG', '#F5F3FF', '#7C3AED', 'Export PDF pages as high-resolution PNG or JPG images', 'tools.html?tool=pdf-to-img', 'active', 1),
('img-to-pdf', 'Image to PDF', 'PDF', '#EFF6FF', '#2563EB', 'Convert PNG, JPG, or WEBP images into a clean PDF document', 'tools.html?tool=img-to-pdf', 'active', 1),
('edit', 'Edit PDF', 'ED', '#EFF6FF', '#2563EB', 'Rotate, reorder, or remove pages with live visual preview', 'tools.html?tool=edit', 'active', 1),
('scan', 'Scan PDF', 'SC', '#EFF6FF', '#2563EB', 'Capture documents via camera and create multipage PDFs', 'tools.html?tool=scan', 'active', 1)
ON DUPLICATE KEY UPDATE `name` = VALUES(`name`);

-- ------------------------------------------------------------------------------
-- 7. Table: contact_messages
-- Stores incoming customer inquiries securely in MySQL database.
-- ------------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS `contact_messages` (
  `id` VARCHAR(64) NOT NULL,
  `name` VARCHAR(128) NOT NULL,
  `email` VARCHAR(191) NOT NULL,
  `phone` VARCHAR(32) DEFAULT NULL,
  `topic` VARCHAR(128) DEFAULT NULL,
  `message` LONGTEXT NOT NULL,
  `status` VARCHAR(32) NOT NULL DEFAULT 'new' COMMENT 'new, read, replied, resolved',
  `is_read` TINYINT(1) NOT NULL DEFAULT 0,
  `is_resolved` TINYINT(1) NOT NULL DEFAULT 0,
  `ip` VARCHAR(45) DEFAULT NULL,
  `user_agent` TEXT DEFAULT NULL,
  `created_at` DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  `read_at` DATETIME DEFAULT NULL,
  `replied_at` DATETIME DEFAULT NULL,
  `resolved_at` DATETIME DEFAULT NULL,
  PRIMARY KEY (`id`),
  KEY `idx_status` (`status`),
  KEY `idx_read` (`is_read`),
  KEY `idx_resolved` (`is_resolved`),
  KEY `idx_created` (`created_at`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- ------------------------------------------------------------------------------
-- 8. Table: customer_replies
-- Stores admin replies sent to customers with delivery status and thread association.
-- ------------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS `customer_replies` (
  `id` VARCHAR(64) NOT NULL,
  `message_id` VARCHAR(64) NOT NULL,
  `recipient_email` VARCHAR(191) NOT NULL,
  `recipient_name` VARCHAR(128) DEFAULT NULL,
  `sender_email` VARCHAR(191) NOT NULL DEFAULT 'support@shipcrop.com',
  `subject` VARCHAR(255) NOT NULL,
  `reply_body` LONGTEXT NOT NULL,
  `sent_by` VARCHAR(64) NOT NULL DEFAULT 'admin',
  `delivery_status` VARCHAR(32) NOT NULL DEFAULT 'sent' COMMENT 'sent, failed, pending',
  `delivery_notes` TEXT DEFAULT NULL,
  `created_at` DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (`id`),
  KEY `idx_msg_id` (`message_id`),
  KEY `idx_created` (`created_at`),
  CONSTRAINT `fk_reply_message` FOREIGN KEY (`message_id`) REFERENCES `contact_messages` (`id`) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

SET FOREIGN_KEY_CHECKS = 1;
