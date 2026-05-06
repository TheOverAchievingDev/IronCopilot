import type { Request, Response, NextFunction } from 'express';

/**
 * Bearer token middleware.
 * Requires IRONMCP_API_KEY env var to be set; if absent, the endpoint is closed.
 */
export function requireApiKey(req: Request, res: Response, next: NextFunction) {
  const expected = process.env.IRONMCP_API_KEY;

  if (!expected) {
    return res.status(503).json({
      success: false,
      error: 'IRONMCP_API_KEY is not configured on the server',
    });
  }

  const header = req.headers.authorization || '';
  const match = header.match(/^Bearer\s+(.+)$/i);
  const provided = match?.[1]?.trim();

  if (!provided || provided !== expected) {
    return res.status(401).json({
      success: false,
      error: 'Invalid or missing Authorization: Bearer <key>',
    });
  }

  next();
}
