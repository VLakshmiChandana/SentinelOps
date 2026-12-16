import { getDb, withTransaction } from '../db/connection.js';
import type { AuthUser, UserRole } from '../types/index.js';
import { newId } from '../utils/crypto.js';
import { env } from '../config/env.js';

interface UserRow {
  id: string;
  workspace_id: string;
  email: string;
  name: string;
  password_hash: string;
  role: UserRole;
  title: string;
  avatar_color: string;
  on_call_active: number;
  workspace_name: string;
  workspace_slug: string;
}

function mapUser(r: UserRow): AuthUser {
  return {
    id: r.id,
    workspaceId: r.workspace_id,
    workspaceName: r.workspace_name,
    workspaceSlug: r.workspace_slug,
    email: r.email,
    name: r.name,
    role: r.role,
    title: r.title,
    avatarColor: r.avatar_color,
    onCallActive: r.on_call_active === 1,
  };
}

export const authRepo = {
  findUserByEmail(email: string): { user: AuthUser; passwordHash: string } | null {
    const row = getDb()
      .prepare(
        `SELECT u.*, w.name AS workspace_name, w.slug AS workspace_slug
         FROM users u
         JOIN workspaces w ON w.id = u.workspace_id
         WHERE lower(u.email) = lower(?)
         LIMIT 1`
      )
      .get(email) as UserRow | undefined;
    if (!row) return null;
    return { user: mapUser(row), passwordHash: row.password_hash };
  },

  findUserById(userId: string): AuthUser | null {
    const row = getDb()
      .prepare(
        `SELECT u.*, w.name AS workspace_name, w.slug AS workspace_slug
         FROM users u
         JOIN workspaces w ON w.id = u.workspace_id
         WHERE u.id = ?`
      )
      .get(userId) as UserRow | undefined;
    return row ? mapUser(row) : null;
  },

  findSessionUser(tokenHash: string): AuthUser | null {
    const now = new Date().toISOString();
    const row = getDb()
      .prepare(
        `SELECT u.*, w.name AS workspace_name, w.slug AS workspace_slug
         FROM sessions s
         JOIN users u ON u.id = s.user_id
         JOIN workspaces w ON w.id = s.workspace_id
         WHERE s.token_hash = ? AND s.expires_at > ?`
      )
      .get(tokenHash, now) as UserRow | undefined;
    return row ? mapUser(row) : null;
  },

  createSession(tokenHash: string, userId: string, workspaceId: string, userAgent?: string): string {
    const id = newId();
    const expiresAt = new Date(Date.now() + 7 * 24 * 60 * 60 * 1000).toISOString();
    getDb()
      .prepare(
        `INSERT INTO sessions (id, token_hash, user_id, workspace_id, user_agent, expires_at)
         VALUES (?, ?, ?, ?, ?, ?)`
      )
      .run(id, tokenHash, userId, workspaceId, userAgent ?? null, expiresAt);
    return expiresAt;
  },

  deleteSessionByHash(tokenHash: string): void {
    getDb().prepare('DELETE FROM sessions WHERE token_hash = ?').run(tokenHash);
  },

  createWorkspaceWithAdmin(params: {
    workspaceName: string;
    email: string;
    name: string;
    passwordHash: string;
  }): AuthUser {
    return withTransaction((db) => {
      const wsId = newId();
      const slugBase = params.workspaceName
        .toLowerCase()
        .replace(/[^a-z0-9]+/g, '-')
        .replace(/^-|-$/g, '')
        .slice(0, 32) || 'workspace';
      const slug = `${slugBase}-${wsId.slice(0, 6)}`;
      const userId = newId();

      db.prepare(`INSERT INTO workspaces (id, name, slug, plan) VALUES (?, ?, ?, 'growth')`).run(
        wsId,
        params.workspaceName,
        slug
      );
      db.prepare(`INSERT INTO workspace_sequences (workspace_id, next_incident_num) VALUES (?, 1001)`).run(wsId);
      db.prepare(
        `INSERT INTO ai_routing_policies (workspace_id, luna_model, terra_model, sol_model, luna_effort, terra_effort, sol_effort)
         VALUES (?, ?, ?, ?, ?, ?, ?)`
      ).run(wsId, env.MODEL_LUNA, env.MODEL_TERRA, env.MODEL_SOL, env.EFFORT_LUNA, env.EFFORT_TERRA, env.EFFORT_SOL);

      db.prepare(
        `INSERT INTO webhook_configs (id, workspace_id, name, source_type, signing_secret)
         VALUES (?, ?, 'Default Alert Webhook', 'generic', ?)`
      ).run(newId(), wsId, `whsec_${newId().replace(/-/g, '')}`);

      db.prepare(
        `INSERT INTO users (id, workspace_id, email, name, password_hash, role, title, avatar_color, on_call_active)
         VALUES (?, ?, ?, ?, ?, 'admin', 'Workspace Owner', '#C99B49', 1)`
      ).run(userId, wsId, params.email, params.name, params.passwordHash);

      return {
        id: userId,
        workspaceId: wsId,
        workspaceName: params.workspaceName,
        workspaceSlug: slug,
        email: params.email,
        name: params.name,
        role: 'admin',
        title: 'Workspace Owner',
        avatarColor: '#C99B49',
        onCallActive: true,
      };
    });
  },

  listWorkspaceUsers(workspaceId: string) {
    return getDb()
      .prepare(
        `SELECT id, email, name, role, title, avatar_color AS avatarColor, on_call_active AS onCallActive, created_at AS createdAt
         FROM users WHERE workspace_id = ? ORDER BY CASE role WHEN 'admin' THEN 1 WHEN 'oncall' THEN 2 ELSE 3 END, name ASC`
      )
      .all(workspaceId);
  },

  updateUserRole(workspaceId: string, userId: string, role: UserRole): boolean {
    const info = getDb()
      .prepare(`UPDATE users SET role = ?, updated_at = strftime('%Y-%m-%dT%H:%M:%fZ','now') WHERE id = ? AND workspace_id = ?`)
      .run(role, userId, workspaceId);
    return info.changes > 0;
  },

  toggleOnCall(workspaceId: string, userId: string, active: boolean): boolean {
    const info = getDb()
      .prepare(`UPDATE users SET on_call_active = ? WHERE id = ? AND workspace_id = ?`)
      .run(active ? 1 : 0, userId, workspaceId);
    return info.changes > 0;
  },

  findDemoUserByRole(workspaceId: string, role: UserRole): AuthUser | null {
    const row = getDb()
      .prepare(
        `SELECT u.*, w.name AS workspace_name, w.slug AS workspace_slug
         FROM users u JOIN workspaces w ON w.id = u.workspace_id
         WHERE u.workspace_id = ? AND u.role = ?
         ORDER BY u.created_at ASC LIMIT 1`
      )
      .get(workspaceId, role) as UserRow | undefined;
    return row ? mapUser(row) : null;
  },

  getWorkspace(workspaceId: string) {
    return getDb().prepare('SELECT * FROM workspaces WHERE id = ?').get(workspaceId) as
      | { id: string; name: string; slug: string; plan: string; monthly_ai_budget_usd: number }
      | undefined;
  },

  updateWorkspaceBudget(workspaceId: string, budgetUsd: number) {
    getDb().prepare('UPDATE workspaces SET monthly_ai_budget_usd = ? WHERE id = ?').run(budgetUsd, workspaceId);
  },
};
