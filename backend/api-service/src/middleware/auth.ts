import type { Request, Response, NextFunction } from 'express';
import jwt from 'jsonwebtoken';
import { v4 as uuid } from 'uuid';
import type { Role } from '../domain/types.js';

const JWT_SECRET = process.env.JWT_SIGNING_KEY_REF || 'traide-local-dev-signing-secret-v1';

export interface AuthContext {
  userId: string;
  tenantId: string;
  role: Role;
  email: string;
  sessionId?: string;
}

declare global {
  namespace Express {
    interface Request {
      auth?: AuthContext;
      requestId: string;
    }
  }
}

export function requestIdMiddleware(req: Request, _res: Response, next: NextFunction): void {
  req.requestId = (req.headers['x-request-id'] as string) || `req_${uuid()}`;
  next();
}

export function signAccessToken(ctx: AuthContext): string {
  return jwt.sign(ctx, JWT_SECRET, {
    expiresIn: '2h',
    issuer: process.env.JWT_ISSUER || 'https://api.traide.online',
    audience: process.env.JWT_AUDIENCE || 'traide-platform',
  });
}

export function verifyToken(token: string): AuthContext {
  return jwt.verify(token, JWT_SECRET, {
    issuer: process.env.JWT_ISSUER || 'https://api.traide.online',
    audience: process.env.JWT_AUDIENCE || 'traide-platform',
  }) as AuthContext;
}

export function signRefreshToken(ctx: AuthContext & { tokenId: string; sessionId: string }): string {
  return jwt.sign({ ...ctx, kind: 'refresh' }, JWT_SECRET, {
    expiresIn: '14d',
    issuer: process.env.JWT_ISSUER || 'https://api.traide.online',
    audience: process.env.JWT_AUDIENCE || 'traide-platform',
  });
}

export function verifyRefreshToken(token: string): AuthContext & { tokenId: string; sessionId: string; kind: string } {
  const decoded = jwt.verify(token, JWT_SECRET, {
    issuer: process.env.JWT_ISSUER || 'https://api.traide.online',
    audience: process.env.JWT_AUDIENCE || 'traide-platform',
  }) as AuthContext & { tokenId: string; sessionId: string; kind: string };
  if (decoded.kind !== 'refresh') {
    throw new Error('INVALID_REFRESH_TOKEN');
  }
  return decoded;
}

export function signTwoFactorChallenge(ctx: AuthContext): string {
  return jwt.sign({ ...ctx, kind: '2fa_challenge' }, JWT_SECRET, {
    expiresIn: '5m',
    issuer: process.env.JWT_ISSUER || 'https://api.traide.online',
    audience: process.env.JWT_AUDIENCE || 'traide-platform',
  });
}

export function verifyTwoFactorChallenge(token: string): AuthContext {
  const decoded = jwt.verify(token, JWT_SECRET, {
    issuer: process.env.JWT_ISSUER || 'https://api.traide.online',
    audience: process.env.JWT_AUDIENCE || 'traide-platform',
  }) as AuthContext & { kind: string };
  if (decoded.kind !== '2fa_challenge') {
    throw new Error('INVALID_CHALLENGE_TOKEN');
  }
  return decoded;
}

export function requireAuth(req: Request, res: Response, next: NextFunction): void {
  const header = req.headers.authorization;
  if (!header?.startsWith('Bearer ')) {
    res.status(401).json({
      error: {
        code: 'UNAUTHORIZED',
        message: 'Missing or invalid Bearer token.',
        request_id: req.requestId,
      },
    });
    return;
  }

  try {
    req.auth = verifyToken(header.slice(7));
    next();
  } catch {
    res.status(401).json({
      error: {
        code: 'INVALID_TOKEN',
        message: 'Access token is expired or invalid.',
        request_id: req.requestId,
      },
    });
  }
}

export function requireRole(...allowedRoles: Role[]) {
  return (req: Request, res: Response, next: NextFunction): void => {
    if (!req.auth || !allowedRoles.includes(req.auth.role)) {
      res.status(403).json({
        error: {
          code: 'FORBIDDEN',
          message: `Role ${req.auth?.role ?? 'NONE'} is not authorized for this resource.`,
          request_id: req.requestId,
        },
      });
      return;
    }
    next();
  };
}
