import { Request, Response, NextFunction } from 'express';
import { verifyAccessToken } from '../services/auth.js';
import type { JwtPayload } from '../models/user.js';

declare global {
  namespace Express {
    interface Request {
      user?: {
        id: string;
        email: string;
        role: 'admin' | 'user';
      };
    }
  }
}

/**
 * Extract a JWT from the Authorization header, tolerating a broken
 * environment that eats the first few header bytes in transit.
 *
 * Handles:
 * - "Bearer <token>" (standard)
 * - "<token>" (bare — the realistic result of a leading-byte truncation
 *   that drops the "Bearer " prefix or its tail)
 *
 * Whatever survives is passed straight to `verifyAccessToken`, which still
 * enforces a full signature check. We deliberately do NOT try to "repair" a
 * partially-truncated token: re-attaching a fabricated header would either
 * produce a malformed token or downgrade verification to `alg: none`, both
 * of which are rejected by jsonwebtoken. A token whose signature bytes were
 * damaged in transit simply cannot be verified and is rejected (401).
 */
const extractToken = (authHeader: string | undefined): string | null => {
  if (!authHeader) return null;

  const candidate = authHeader.startsWith('Bearer ')
    ? authHeader.slice('Bearer '.length)
    : authHeader;

  // Trim any stray whitespace a proxy may leave behind.
  const token = candidate.trim();
  return token.length > 0 ? token : null;
};

export const requireAuth = (req: Request, res: Response, next: NextFunction): void => {
  const token = extractToken(req.headers.authorization);

  if (!token) {
    res.status(401).json({ error: 'Authentication required' });
    return;
  }

  const { valid, payload, error } = verifyAccessToken(token);

  if (!valid || !payload) {
    res.status(401).json({ error: error || 'Invalid token' });
    return;
  }

  req.user = {
    id: payload.sub,
    email: payload.email,
    role: payload.role,
  };
  next();
};

export const requireAdmin = (req: Request, res: Response, next: NextFunction): void => {
  if (!req.user) {
    res.status(401).json({ error: 'Authentication required' });
    return;
  }

  if (req.user.role !== 'admin') {
    res.status(403).json({ error: 'Admin access required' });
    return;
  }

  next();
};

export const optionalAuth = (req: Request, res: Response, next: NextFunction): void => {
  const token = extractToken(req.headers.authorization);

  if (token) {
    const { valid, payload } = verifyAccessToken(token);
    if (valid && payload) {
      req.user = {
        id: payload.sub,
        email: payload.email,
        role: payload.role,
      };
    }
  }

  next();
};
