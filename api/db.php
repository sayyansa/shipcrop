<?php
/**
 * ShipCrop.com - Database & Repository Layer for Hostinger MySQL/MariaDB
 * 
 * Provides PDO-based persistence for Admin Auth, Sessions, Settings (Draft & Published),
 * Platforms, Tools, and Support Inquiries, with graceful JSON fallback.
 */

if (!defined('SHIPCROP_API_ENTRY')) {
    http_response_code(403);
    die(json_encode(['error' => 'Direct access forbidden.']));
}

class ShipCropDB {
    private static ?PDO $pdo = null;
    private static bool $connected = false;
    private static ?string $connectionError = null;

    /**
     * Get or create PDO connection to MySQL / MariaDB
     */
    public static function getConnection(): ?PDO {
        if (self::$pdo !== null) {
            return self::$pdo;
        }

        try {
            $dsn = "mysql:host=" . DB_HOST . ";port=" . DB_PORT . ";dbname=" . DB_NAME . ";charset=" . DB_CHARSET;
            $options = [
                PDO::ATTR_ERRMODE => PDO::ERRMODE_EXCEPTION,
                PDO::ATTR_DEFAULT_FETCH_MODE => PDO::FETCH_ASSOC,
                PDO::ATTR_EMULATE_PREPARES => false,
                PDO::ATTR_TIMEOUT => 3
            ];

            self::$pdo = new PDO($dsn, DB_USER, DB_PASS, $options);
            self::$connected = true;
            self::$connectionError = null;
            return self::$pdo;
        } catch (PDOException $e) {
            self::$connected = false;
            self::$connectionError = $e->getMessage();
            return null;
        }
    }

    public static function isConnected(): bool {
        if (self::$pdo === null) {
            self::getConnection();
        }
        return self::$connected;
    }

    public static function getConnectionError(): ?string {
        return self::$connectionError;
    }

    // =========================================================================
    // SITE SETTINGS (DRAFT & PUBLISHED)
    // =========================================================================

    /**
     * Retrieve site settings by scope ('published' or 'draft')
     */
    public static function getSettings(string $scope = 'published'): ?array {
        $pdo = self::getConnection();
        if ($pdo) {
            try {
                $stmt = $pdo->prepare("SELECT settings_json, version, published_at, updated_at FROM site_settings WHERE scope = ? LIMIT 1");
                $stmt->execute([$scope]);
                $row = $stmt->fetch();
                if ($row && !empty($row['settings_json'])) {
                    $decoded = json_decode($row['settings_json'], true);
                    if (is_array($decoded)) {
                        $decoded['version'] = (int)($row['version'] ?? 1);
                        $decoded['scope'] = $scope;
                        $decoded['publishedAt'] = $row['published_at'];
                        $decoded['updatedAt'] = $row['updated_at'];
                        unset($decoded['adminPassword']);
                        return $decoded;
                    }
                }
            } catch (Exception $e) {
                // fall through to JSON
            }
        }
        return null;
    }

    /**
     * Save draft settings (working state before publishing)
     */
    public static function saveDraftSettings(array $settings, string $username = 'admin'): array {
        unset($settings['adminPassword']);
        $json = json_encode($settings, JSON_UNESCAPED_SLASHES | JSON_UNESCAPED_UNICODE);

        $pdo = self::getConnection();
        if ($pdo) {
            try {
                $stmt = $pdo->prepare("
                    INSERT INTO site_settings (scope, settings_json, updated_by, updated_at)
                    VALUES ('draft', :json, :user, NOW())
                    ON DUPLICATE KEY UPDATE 
                        settings_json = VALUES(settings_json),
                        updated_by = VALUES(updated_by),
                        updated_at = NOW()
                ");
                $stmt->execute(['json' => $json, 'user' => $username]);
            } catch (Exception $e) {
                // fallback continues
            }
        }

        return $settings;
    }

    /**
     * Publish draft settings: Promotes draft to live published settings
     */
    public static function publishSettings(array $settings, string $username = 'admin'): array {
        unset($settings['adminPassword']);
        $json = json_encode($settings, JSON_UNESCAPED_SLASHES | JSON_UNESCAPED_UNICODE);

        $version = 1;
        $pdo = self::getConnection();
        if ($pdo) {
            try {
                // Fetch current version to increment
                $vStmt = $pdo->query("SELECT version FROM site_settings WHERE scope = 'published' LIMIT 1");
                $currRow = $vStmt->fetch();
                $version = ($currRow ? (int)$currRow['version'] : 1) + 1;

                // Update published scope
                $stmt = $pdo->prepare("
                    INSERT INTO site_settings (scope, settings_json, version, published_at, updated_by, updated_at)
                    VALUES ('published', :json, :version, NOW(), :user, NOW())
                    ON DUPLICATE KEY UPDATE 
                        settings_json = VALUES(settings_json),
                        version = VALUES(version),
                        published_at = NOW(),
                        updated_by = VALUES(updated_by),
                        updated_at = NOW()
                ");
                $stmt->execute([
                    'json' => $json,
                    'version' => $version,
                    'user' => $username
                ]);

                // Also keep draft in sync with published
                $stmtDraft = $pdo->prepare("
                    INSERT INTO site_settings (scope, settings_json, version, updated_by, updated_at)
                    VALUES ('draft', :json, :version, :user, NOW())
                    ON DUPLICATE KEY UPDATE 
                        settings_json = VALUES(settings_json),
                        version = VALUES(version),
                        updated_by = VALUES(updated_by),
                        updated_at = NOW()
                ");
                $stmtDraft->execute([
                    'json' => $json,
                    'version' => $version,
                    'user' => $username
                ]);
            } catch (Exception $e) {
                // fallback continues
            }
        }

        $settings['version'] = $version;
        $settings['publishedAt'] = date('c');
        return $settings;
    }

    // =========================================================================
    // ADMIN AUTHENTICATION & SESSIONS
    // =========================================================================

    public static function getAdminUser(string $username): ?array {
        $pdo = self::getConnection();
        if ($pdo) {
            try {
                $stmt = $pdo->prepare("SELECT * FROM admin_users WHERE LOWER(username) = LOWER(?) LIMIT 1");
                $stmt->execute([$username]);
                $user = $stmt->fetch();
                if ($user) return $user;
            } catch (Exception $e) {}
        }
        return null;
    }

    public static function createAdminSession(string $username, string $ip, string $userAgent): string {
        $token = bin2hex(random_bytes(32)); // 64 hex characters
        $expiresAt = round(microtime(true) * 1000) + SESSION_LIFETIME_MS;

        $pdo = self::getConnection();
        if ($pdo) {
            try {
                $stmt = $pdo->prepare("INSERT INTO admin_sessions (token, username, ip, user_agent, expires_at) VALUES (?, ?, ?, ?, ?)");
                $stmt->execute([$token, $username, $ip, $userAgent, $expiresAt]);
            } catch (Exception $e) {}
        }

        return $token;
    }

    public static function verifySession(string $token): ?array {
        if (empty($token)) return null;

        $now = round(microtime(true) * 1000);
        $pdo = self::getConnection();
        if ($pdo) {
            try {
                $stmt = $pdo->prepare("SELECT * FROM admin_sessions WHERE token = ? AND expires_at > ? LIMIT 1");
                $stmt->execute([$token, $now]);
                $session = $stmt->fetch();
                if ($session) return $session;
            } catch (Exception $e) {}
        }

        return null;
    }

    public static function destroySession(string $token): void {
        $pdo = self::getConnection();
        if ($pdo) {
            try {
                $stmt = $pdo->prepare("DELETE FROM admin_sessions WHERE token = ?");
                $stmt->execute([$token]);
            } catch (Exception $e) {}
        }
    }

    public static function updateAdminPassword(string $username, string $salt, string $hash): bool {
        $pdo = self::getConnection();
        if ($pdo) {
            try {
                $stmt = $pdo->prepare("UPDATE admin_users SET salt = ?, password_hash = ?, updated_at = NOW() WHERE LOWER(username) = LOWER(?)");
                $stmt->execute([$salt, $hash, $username]);
                return true;
            } catch (Exception $e) {}
        }
        return false;
    }

    // =========================================================================
    // RATE LIMITING
    // =========================================================================

    public static function checkRateLimit(string $ip): array {
        $now = round(microtime(true) * 1000);
        $pdo = self::getConnection();
        if ($pdo) {
            try {
                $stmt = $pdo->prepare("SELECT * FROM admin_login_attempts WHERE ip = ? LIMIT 1");
                $stmt->execute([$ip]);
                $row = $stmt->fetch();
                if ($row) {
                    if (!empty($row['locked_until']) && (int)$row['locked_until'] > $now) {
                        $remaining = ceil(((int)$row['locked_until'] - $now) / 1000);
                        return [
                            'allowed' => false,
                            'locked' => true,
                            'remainingSeconds' => $remaining,
                            'error' => "Too many failed login attempts. Access locked for {$remaining} seconds."
                        ];
                    }
                }
            } catch (Exception $e) {}
        }
        return ['allowed' => true];
    }

    public static function recordFailedAttempt(string $ip): array {
        $now = round(microtime(true) * 1000);
        $pdo = self::getConnection();
        if ($pdo) {
            try {
                $stmt = $pdo->prepare("SELECT * FROM admin_login_attempts WHERE ip = ? LIMIT 1");
                $stmt->execute([$ip]);
                $row = $stmt->fetch();

                $count = ($row ? (int)$row['count'] : 0) + 1;
                $lockedUntil = ($count >= MAX_FAILED_ATTEMPTS) ? ($now + LOCKOUT_DURATION_MS) : 0;

                $upsert = $pdo->prepare("
                    INSERT INTO admin_login_attempts (ip, count, last_attempt, locked_until)
                    VALUES (?, ?, ?, ?)
                    ON DUPLICATE KEY UPDATE 
                        count = VALUES(count),
                        last_attempt = VALUES(last_attempt),
                        locked_until = VALUES(locked_until)
                ");
                $upsert->execute([$ip, $count, $now, $lockedUntil]);

                return [
                    'count' => $count,
                    'locked' => $count >= MAX_FAILED_ATTEMPTS,
                    'remainingAttempts' => max(0, MAX_FAILED_ATTEMPTS - $count)
                ];
            } catch (Exception $e) {}
        }

        return ['count' => 1, 'locked' => false, 'remainingAttempts' => 4];
    }

    public static function clearFailedAttempts(string $ip): void {
        $pdo = self::getConnection();
        if ($pdo) {
            try {
                $stmt = $pdo->prepare("DELETE FROM admin_login_attempts WHERE ip = ?");
                $stmt->execute([$ip]);
            } catch (Exception $e) {}
        }
    }

    // =========================================================================
    // PLATFORMS REPOSITORY
    // =========================================================================

    public static function getPlatforms(): ?array {
        $pdo = self::getConnection();
        if ($pdo) {
            try {
                $stmt = $pdo->query("SELECT * FROM platforms ORDER BY name ASC");
                $rows = $stmt->fetchAll();
                if (!empty($rows)) {
                    $platforms = [];
                    foreach ($rows as $r) {
                        $platforms[] = [
                            'id' => $r['id'],
                            'name' => $r['name'],
                            'description' => $r['description'],
                            'outputSize' => $r['output_size'],
                            'customWidth' => $r['custom_width'] ? (int)$r['custom_width'] : null,
                            'customHeight' => $r['custom_height'] ? (int)$r['custom_height'] : null,
                            'unit' => $r['unit'] ?: 'mm',
                            'keywords' => json_decode($r['keywords_json'] ?? '[]', true) ?: [],
                            'cropMode' => $r['crop_mode'] ?: 'standard',
                            'cropMargins' => json_decode($r['crop_margins_json'] ?? '{}', true) ?: [],
                            'status' => $r['status'] ?: 'active',
                            'enabled' => (bool)$r['enabled']
                        ];
                    }
                    return $platforms;
                }
            } catch (Exception $e) {}
        }
        return null;
    }

    public static function savePlatforms(array $platforms): bool {
        $pdo = self::getConnection();
        if ($pdo) {
            try {
                $stmt = $pdo->prepare("
                    INSERT INTO platforms (id, name, description, output_size, custom_width, custom_height, unit, keywords_json, crop_mode, crop_margins_json, status, enabled)
                    VALUES (:id, :name, :description, :outputSize, :customWidth, :customHeight, :unit, :keywords, :cropMode, :cropMargins, :status, :enabled)
                    ON DUPLICATE KEY UPDATE
                        name = VALUES(name),
                        description = VALUES(description),
                        output_size = VALUES(output_size),
                        custom_width = VALUES(custom_width),
                        custom_height = VALUES(custom_height),
                        unit = VALUES(unit),
                        keywords_json = VALUES(keywords_json),
                        crop_mode = VALUES(crop_mode),
                        crop_margins_json = VALUES(crop_margins_json),
                        status = VALUES(status),
                        enabled = VALUES(enabled),
                        updated_at = NOW()
                ");

                foreach ($platforms as $p) {
                    $stmt->execute([
                        'id' => $p['id'],
                        'name' => $p['name'],
                        'description' => $p['description'] ?? '',
                        'outputSize' => $p['outputSize'] ?? '100x150',
                        'customWidth' => $p['customWidth'] ?? null,
                        'customHeight' => $p['customHeight'] ?? null,
                        'unit' => $p['unit'] ?? 'mm',
                        'keywords' => json_encode($p['keywords'] ?? []),
                        'cropMode' => $p['cropMode'] ?? 'standard',
                        'cropMargins' => json_encode($p['cropMargins'] ?? []),
                        'status' => $p['status'] ?? 'active',
                        'enabled' => !empty($p['enabled']) ? 1 : 0
                    ]);
                }
                return true;
            } catch (Exception $e) {}
        }
        return false;
    }

    // =========================================================================
    // TOOLS REPOSITORY
    // =========================================================================

    public static function getTools(): ?array {
        $pdo = self::getConnection();
        if ($pdo) {
            try {
                $stmt = $pdo->query("SELECT * FROM tools ORDER BY id ASC");
                $rows = $stmt->fetchAll();
                if (!empty($rows)) {
                    $tools = [];
                    foreach ($rows as $r) {
                        $tools[] = [
                            'id' => $r['id'],
                            'name' => $r['name'],
                            'badge' => $r['badge'],
                            'badgeBg' => $r['badge_bg'],
                            'badgeColor' => $r['badge_color'],
                            'description' => $r['description'],
                            'route' => $r['route'],
                            'status' => $r['status'] ?: 'active',
                            'enabled' => (bool)$r['enabled']
                        ];
                    }
                    return $tools;
                }
            } catch (Exception $e) {}
        }
        return null;
    }

    public static function saveTools(array $tools): bool {
        $pdo = self::getConnection();
        if ($pdo) {
            try {
                $stmt = $pdo->prepare("
                    INSERT INTO tools (id, name, badge, badge_bg, badge_color, description, route, status, enabled)
                    VALUES (:id, :name, :badge, :badgeBg, :badgeColor, :description, :route, :status, :enabled)
                    ON DUPLICATE KEY UPDATE
                        name = VALUES(name),
                        badge = VALUES(badge),
                        badge_bg = VALUES(badge_bg),
                        badge_color = VALUES(badge_color),
                        description = VALUES(description),
                        route = VALUES(route),
                        status = VALUES(status),
                        enabled = VALUES(enabled),
                        updated_at = NOW()
                ");

                foreach ($tools as $t) {
                    $stmt->execute([
                        'id' => $t['id'],
                        'name' => $t['name'],
                        'badge' => $t['badge'] ?? null,
                        'badgeBg' => $t['badgeBg'] ?? null,
                        'badgeColor' => $t['badgeColor'] ?? null,
                        'description' => $t['description'] ?? '',
                        'route' => $t['route'] ?? '',
                        'status' => $t['status'] ?? 'active',
                        'enabled' => !empty($t['enabled']) ? 1 : 0
                    ]);
                }
                return true;
            } catch (Exception $e) {}
        }
        return false;
    }

    // =========================================================================
    // CONTACT MESSAGES REPOSITORY
    // =========================================================================

    public static function getMessages(): ?array {
        $pdo = self::getConnection();
        if ($pdo) {
            try {
                $stmt = $pdo->query("SELECT * FROM contact_messages ORDER BY created_at DESC");
                $rows = $stmt->fetchAll();

                // Fetch replies map
                $repliesByMsg = [];
                try {
                    $replyStmt = $pdo->query("SELECT * FROM customer_replies ORDER BY created_at ASC");
                    $replyRows = $replyStmt->fetchAll();
                    foreach ($replyRows as $rep) {
                        $mid = $rep['message_id'];
                        if (!isset($repliesByMsg[$mid])) $repliesByMsg[$mid] = [];
                        $repliesByMsg[$mid][] = [
                            'id' => $rep['id'],
                            'messageId' => $rep['message_id'],
                            'recipientEmail' => $rep['recipient_email'],
                            'recipientName' => $rep['recipient_name'],
                            'senderEmail' => $rep['sender_email'] ?? 'support@shipcrop.com',
                            'subject' => $rep['subject'],
                            'replyBody' => $rep['reply_body'],
                            'sentBy' => $rep['sent_by'] ?? 'admin',
                            'deliveryStatus' => $rep['delivery_status'] ?? 'sent',
                            'deliveryNotes' => $rep['delivery_notes'] ?? null,
                            'createdAt' => date('c', strtotime($rep['created_at'])),
                            'timestamp' => date('c', strtotime($rep['created_at'])),
                            'dateFormatted' => date('d/m/Y, h:i:s a', strtotime($rep['created_at']))
                        ];
                    }
                } catch (Exception $e) {}

                $messages = [];
                foreach ($rows as $r) {
                    $msgId = $r['id'];
                    $msgReplies = $repliesByMsg[$msgId] ?? [];
                    
                    $isResolved = (bool)$r['is_resolved'];
                    $isRead = (bool)$r['is_read'];
                    $hasReplies = !empty($msgReplies) || !empty($r['replied_at']);

                    $computedStatus = 'new';
                    if ($isResolved) {
                        $computedStatus = 'resolved';
                    } elseif ($hasReplies) {
                        $computedStatus = 'replied';
                    } elseif ($isRead) {
                        $computedStatus = 'read';
                    }

                    $messages[] = [
                        'id' => $r['id'],
                        'name' => $r['name'],
                        'email' => $r['email'],
                        'phone' => $r['phone'] ?? null,
                        'topic' => $r['topic'] ?? 'General Inquiry',
                        'message' => $r['message'],
                        'status' => $r['status'] ?? $computedStatus,
                        'createdAt' => date('c', strtotime($r['created_at'])),
                        'timestamp' => date('c', strtotime($r['created_at'])),
                        'dateFormatted' => date('d/m/Y, h:i:s a', strtotime($r['created_at'])),
                        'read' => $isRead,
                        'resolved' => $isResolved,
                        'repliedAt' => $r['replied_at'] ? date('c', strtotime($r['replied_at'])) : null,
                        'resolvedAt' => $r['resolved_at'] ? date('c', strtotime($r['resolved_at'])) : null,
                        'replies' => $msgReplies,
                        'ip' => $r['ip']
                    ];
                }
                return $messages;
            } catch (Exception $e) {}
        }
        return null;
    }

    public static function insertMessage(array $msg): bool {
        $pdo = self::getConnection();
        if ($pdo) {
            try {
                $stmt = $pdo->prepare("
                    INSERT INTO contact_messages (id, name, email, phone, topic, message, status, is_read, is_resolved, ip, user_agent, created_at)
                    VALUES (:id, :name, :email, :phone, :topic, :message, 'new', 0, 0, :ip, :ua, NOW())
                ");
                $stmt->execute([
                    'id' => $msg['id'] ?? ('msg_' . round(microtime(true) * 1000)),
                    'name' => $msg['name'] ?? '',
                    'email' => $msg['email'] ?? '',
                    'phone' => $msg['phone'] ?? null,
                    'topic' => $msg['topic'] ?? 'General Inquiry',
                    'message' => $msg['message'] ?? '',
                    'ip' => $msg['ip'] ?? null,
                    'ua' => $msg['userAgent'] ?? null
                ]);
                return true;
            } catch (Exception $e) {}
        }
        return false;
    }

    public static function markMessageRead(string $id, bool $all = false): bool {
        $pdo = self::getConnection();
        if ($pdo) {
            try {
                if ($all) {
                    $pdo->exec("UPDATE contact_messages SET is_read = 1, read_at = NOW(), status = CASE WHEN status = 'new' THEN 'read' ELSE status END WHERE is_read = 0");
                } else {
                    $stmt = $pdo->prepare("UPDATE contact_messages SET is_read = 1, read_at = NOW(), status = CASE WHEN status = 'new' THEN 'read' ELSE status END WHERE id = ?");
                    $stmt->execute([$id]);
                }
                return true;
            } catch (Exception $e) {}
        }
        return false;
    }

    public static function resolveMessage(string $id): bool {
        $pdo = self::getConnection();
        if ($pdo) {
            try {
                $stmt = $pdo->prepare("UPDATE contact_messages SET is_resolved = 1, is_read = 1, status = 'resolved', resolved_at = NOW() WHERE id = ?");
                $stmt->execute([$id]);
                return true;
            } catch (Exception $e) {}
        }
        return false;
    }

    public static function deleteMessage(string $id): bool {
        $pdo = self::getConnection();
        if ($pdo) {
            try {
                $stmt = $pdo->prepare("DELETE FROM contact_messages WHERE id = ?");
                $stmt->execute([$id]);
                return true;
            } catch (Exception $e) {}
        }
        return false;
    }

    public static function insertReply(array $reply): bool {
        $pdo = self::getConnection();
        if ($pdo) {
            try {
                $stmt = $pdo->prepare("
                    INSERT INTO customer_replies (id, message_id, recipient_email, recipient_name, sender_email, subject, reply_body, sent_by, delivery_status, delivery_notes, created_at)
                    VALUES (:id, :mid, :rec_email, :rec_name, :sender_email, :subj, :body, :sent_by, :status, :notes, NOW())
                ");
                $stmt->execute([
                    'id' => $reply['id'] ?? ('rep_' . round(microtime(true) * 1000)),
                    'mid' => $reply['messageId'],
                    'rec_email' => $reply['recipientEmail'],
                    'rec_name' => $reply['recipientName'] ?? null,
                    'sender_email' => $reply['senderEmail'] ?? 'support@shipcrop.com',
                    'subj' => $reply['subject'],
                    'body' => $reply['replyBody'],
                    'sent_by' => $reply['sentBy'] ?? 'admin',
                    'status' => $reply['deliveryStatus'] ?? 'sent',
                    'notes' => $reply['deliveryNotes'] ?? null
                ]);

                // Update parent message status to 'replied' unless already resolved
                $updateStmt = $pdo->prepare("
                    UPDATE contact_messages 
                    SET status = CASE WHEN is_resolved = 1 THEN 'resolved' ELSE 'replied' END,
                        is_read = 1,
                        replied_at = NOW()
                    WHERE id = ?
                ");
                $updateStmt->execute([$reply['messageId']]);

                return true;
            } catch (Exception $e) {}
        }
        return false;
    }

    public static function getRepliesForMessage(string $messageId): array {
        $pdo = self::getConnection();
        if ($pdo) {
            try {
                $stmt = $pdo->prepare("SELECT * FROM customer_replies WHERE message_id = ? ORDER BY created_at ASC");
                $stmt->execute([$messageId]);
                $rows = $stmt->fetchAll();
                $res = [];
                foreach ($rows as $rep) {
                    $res[] = [
                        'id' => $rep['id'],
                        'messageId' => $rep['message_id'],
                        'recipientEmail' => $rep['recipient_email'],
                        'recipientName' => $rep['recipient_name'],
                        'senderEmail' => $rep['sender_email'] ?? 'support@shipcrop.com',
                        'subject' => $rep['subject'],
                        'replyBody' => $rep['reply_body'],
                        'sentBy' => $rep['sent_by'] ?? 'admin',
                        'deliveryStatus' => $rep['delivery_status'] ?? 'sent',
                        'deliveryNotes' => $rep['delivery_notes'] ?? null,
                        'createdAt' => date('c', strtotime($rep['created_at'])),
                        'timestamp' => date('c', strtotime($rep['created_at'])),
                        'dateFormatted' => date('d/m/Y, h:i:s a', strtotime($rep['created_at']))
                    ];
                }
                return $res;
            } catch (Exception $e) {}
        }
        return [];
    }

    public static function updateMessageStatus(string $id, string $status): bool {
        $pdo = self::getConnection();
        if ($pdo) {
            try {
                $stmt = $pdo->prepare("UPDATE contact_messages SET status = ? WHERE id = ?");
                $stmt->execute([$status, $id]);
                return true;
            } catch (Exception $e) {}
        }
        return false;
    }

    // =========================================================================
    // USERS (REGISTERED CUSTOMERS)
    // =========================================================================

    public static function getUsers(): ?array {
        $pdo = self::getConnection();
        if ($pdo) {
            try {
                $stmt = $pdo->query("SELECT * FROM users ORDER BY created_at DESC");
                if ($stmt) {
                    $rows = $stmt->fetchAll();
                    if ($rows !== false) {
                        return $rows;
                    }
                }
            } catch (Throwable $e) {
                // Table might not exist yet, fallback to JSON
            }
        }
        return null;
    }

    /**
     * Fallback for any other undefined static methods to prevent unhandled fatal 500 errors
     */
    public static function __callStatic(string $name, array $arguments) {
        return null;
    }
}
