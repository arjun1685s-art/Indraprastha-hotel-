import bcrypt from 'bcryptjs';
import crypto from 'crypto';
import type { NextFunction, Request, Response } from 'express';
import jwt from 'jsonwebtoken';
import net from 'net';
import path from 'path';
import { db } from './db.ts';

const JWT_SECRET = process.env.JWT_SECRET && process.env.JWT_SECRET.trim().length > 0
  ? process.env.JWT_SECRET.trim()
  : crypto.randomBytes(32).toString('hex');

export interface AuthUser {
  id: number;
  username: string;
  full_name: string;
  role: 'admin' | 'waiter' | 'kitchen' | 'billing';
  permissions: string[];
}

export interface AuthedRequest extends Request {
  user?: AuthUser;
}

export function hashPassword(password: string): string {
  return bcrypt.hashSync(password, 10);
}

export function verifyPassword(password: string, hash: string): boolean {
  return bcrypt.compareSync(password, hash);
}

export function signToken(user: AuthUser): string {
  return jwt.sign(
    {
      id: user.id,
      username: user.username,
      full_name: user.full_name,
      role: user.role,
      permissions: user.permissions,
    },
    JWT_SECRET,
    { expiresIn: '14h' }
  );
}

export function verifyToken(token: string): AuthUser | null {
  try {
    const decoded = jwt.verify(token, JWT_SECRET) as AuthUser;
    const dbUser = db
      .prepare('SELECT id, username, full_name, role, is_active, permissions_json FROM users WHERE id = ?')
      .get(decoded.id) as {
        id: number;
        username: string;
        full_name: string;
        role: AuthUser['role'];
        is_active: number;
        permissions_json: string;
      } | undefined;
    if (!dbUser || dbUser.is_active !== 1) return null;

    const roleRow = db.prepare('SELECT permissions_json FROM roles WHERE name = ?').get(dbUser.role) as { permissions_json: string } | undefined;
    let rolePerms: string[] = [];
    try {
      rolePerms = roleRow ? JSON.parse(roleRow.permissions_json) : [];
    } catch {
      rolePerms = [];
    }
    let customPerms: string[] = [];
    try {
      const parsed = JSON.parse(dbUser.permissions_json || '{}');
      if (Array.isArray(parsed)) customPerms = parsed;
      else if (Array.isArray(parsed.custom)) customPerms = parsed.custom;
    } catch {
      customPerms = [];
    }

    return {
      id: dbUser.id,
      username: dbUser.username,
      full_name: dbUser.full_name,
      role: dbUser.role,
      permissions: Array.from(new Set([...rolePerms, ...customPerms])),
    };
  } catch {
    return null;
  }
}

export function authenticateToken(req: AuthedRequest, res: Response, next: NextFunction) {
  const authHeader = req.headers.authorization;
  const token = authHeader && authHeader.startsWith('Bearer ') ? authHeader.slice(7).trim() : '';
  if (!token) {
    res.status(401).json({ error: 'Authentication required' });
    return;
  }
  const user = verifyToken(token);
  if (!user) {
    res.status(401).json({ error: 'Invalid or expired session token' });
    return;
  }
  req.user = user;
  next();
}

export function requireRole(allowedRoles: AuthUser['role'][]) {
  return (req: AuthedRequest, res: Response, next: NextFunction) => {
    if (!req.user) {
      res.status(401).json({ error: 'Authentication required' });
      return;
    }
    if (!allowedRoles.includes(req.user.role)) {
      res.status(403).json({ error: 'Access denied for your role' });
      return;
    }
    next();
  };
}

export function requirePermission(permission: string) {
  return (req: AuthedRequest, res: Response, next: NextFunction) => {
    if (!req.user) {
      res.status(401).json({ error: 'Authentication required' });
      return;
    }
    if (req.user.role === 'admin' || req.user.permissions.includes(permission)) {
      next();
      return;
    }
    res.status(403).json({ error: `Missing permission: ${permission}` });
  };
}

export function logAudit(
  user: { id?: number; username: string; role: string } | null,
  action: string,
  entityType: string,
  entityId: string | number | null,
  details = ''
) {
  db.prepare(`
    INSERT INTO audit_logs (user_id, username, role, action, entity_type, entity_id, details)
    VALUES (?, ?, ?, ?, ?, ?, ?)
  `).run(
    user?.id ?? null,
    user?.username ?? 'system',
    user?.role ?? 'system',
    action,
    entityType,
    entityId !== null ? String(entityId) : null,
    details
  );
}

export function resolveSafePath(baseDir: string, unsafeRelative: string): string | null {
  const cleanName = path.basename(unsafeRelative);
  const resolved = path.resolve(baseDir, cleanName);
  const normalizedBase = path.resolve(baseDir) + path.sep;
  if (!resolved.startsWith(normalizedBase)) return null;
  return resolved;
}

export function isAllowedExternalUrl(rawUrl: string): { valid: boolean; reason?: string; url?: URL } {
  try {
    const parsed = new URL(rawUrl);
    if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') {
      return { valid: false, reason: 'Only http:// or https:// protocols are allowed.' };
    }
    const hostname = parsed.hostname.toLowerCase();
    if (
      hostname === 'localhost' ||
      hostname === '127.0.0.1' ||
      hostname === '::1' ||
      hostname === '0.0.0.0' ||
      hostname.endsWith('.local') ||
      hostname === '169.254.169.254'
    ) {
      return { valid: false, reason: 'Loopback and metadata addresses are blocked for security.' };
    }
    if (net.isIP(hostname)) {
      const parts = hostname.split('.').map(Number);
      if (
        parts[0] === 10 ||
        (parts[0] === 172 && parts[1] >= 16 && parts[1] <= 31) ||
        (parts[0] === 192 && parts[1] === 168) ||
        (parts[0] === 169 && parts[1] === 254) ||
        parts[0] === 127
      ) {
        return { valid: false, reason: 'Private network IP ranges are blocked for security.' };
      }
    }
    return { valid: true, url: parsed };
  } catch {
    return { valid: false, reason: 'Invalid URL format.' };
  }
}

export function maskSecret(secret: string): string {
  if (!secret) return '';
  if (secret.length <= 6) return '••••••';
  return '••••' + secret.slice(-4);
}
