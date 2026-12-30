export interface Env {
  DB: D1Database;
  ASSETS?: Fetcher;
  MASTER_SECRET?: string;
}

export type SessionStatus = 'active' | 'expired' | 'unlinked';

export type WarmupStatus = 'warming' | 'verifying' | 'ready';

export type ActorType = 'owner' | 'member' | 'system';

export type AuditAction =
  | 'otp_fetch'
  | 'login'
  | 'session_kill'
  | 'member_created'
  | 'member_updated'
  | 'member_deleted'
  | 'session_linked'
  | 'settings_updated'
  | 'keepalive_ping'
  | 'setup_completed';

export type AuditStatus = 'success' | 'failed';

export interface TelegramAccountRecord {
  id: string;
  label: string;
  api_id_enc: string | null;
  api_hash_enc: string | null;
  auth_string_enc: string;
  display_name: string | null;
  username: string | null;
  masked_phone: string | null;
  user_id: string | null;
  session_status: SessionStatus;
  session_created_at: string | null;
  last_ping_at: string | null;
  last_otp_code_enc: string | null;
  last_otp_received_at: number;
  last_otp_fetched_at: number;
  created_at: string;
}

export interface TelegramAccountOwnerView {
  id: string;
  label: string;
  displayName: string;
  username: string;
  maskedPhone: string;
  sessionStatus: SessionStatus;
  sessionCreatedAt: string | null;
  sessionAgeSeconds: number;
  warmupStatus: WarmupStatus;
  warmupRemainingSeconds: number;
  lastPingAt: string | null;
  createdAt: string;
  hasCustomApi: boolean;
}

export interface TelegramAccountMemberView {
  id: string;
  label: string;
  status: SessionStatus;
  warmupStatus: WarmupStatus;
}

export interface MemberRecord {
  id: string;
  name: string;
  access_key_hash: string;
  key_prefix: string;
  is_active: number;
  max_uses: number | null;
  used_count: number;
  expires_at: string | null;
  created_at: string;
  last_used_at: string | null;
}

export interface MemberPublic {
  id: string;
  name: string;
  keyPrefix: string;
  isActive: boolean;
  maxUses: number | null;
  usedCount: number;
  expiresAt: string | null;
  createdAt: string;
  lastUsedAt: string | null;
  accountIds: string[];
}

export interface AuditLogRecord {
  id: string;
  actor_type: ActorType;
  actor_id: string | null;
  actor_name: string | null;
  action: AuditAction;
  status: AuditStatus;
  ip_address: string | null;
  user_agent: string | null;
  details: string | null;
  account_id: string | null;
  account_label: string | null;
  created_at: string;
}

export interface TelegramAccountMeta {
  firstName: string;
  maskedPhone: string;
  username: string;
  userId: string;
}

export interface ActiveSessionInfo {
  hash: string;
  deviceModel: string;
  platform: string;
  systemVersion: string;
  appName: string;
  appVersion: string;
  country: string;
  region: string;
  ip: string;
  dateCreated: number;
  dateActive: number;
  current: boolean;
}

export interface OtpResult {
  code: string;
  receivedAt: number;
  ageSeconds: number;
  cached?: boolean;
}

export interface AuthContext {
  role: 'owner' | 'member';
  memberId?: string;
  memberName?: string;
}

export interface AppVariables {
  auth?: AuthContext;
  requestIp: string;
  userAgent: string;
  isInitialized: boolean;
}
