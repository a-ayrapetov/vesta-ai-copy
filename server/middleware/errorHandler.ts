import type { Request, Response, NextFunction } from "express";

/**
 * Last-resort error handler. CHANGED: it used to answer and then `throw err`
 * again (a second error logged for every failure), and it sent the raw error
 * text to the visitor even for server faults (database messages and the like).
 */
export function errorHandler(err: any, _req: Request, res: Response, _next: NextFunction): void {
  const raw = Number(err?.status || err?.statusCode);
  const status = raw >= 400 && raw < 600 ? raw : 500;
  if (status >= 500) {
    console.error("Unhandled server error:", err);
    res.status(status).json({ message: "Internal Server Error" });
    return;
  }
  res.status(status).json({ message: err?.message || "Bad request" });
}
