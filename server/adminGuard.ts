import type { Request, Response, NextFunction } from "express";
import { storage } from "./storage";

async function getActiveSystemAdmin(req: Request): Promise<boolean> {
  if (!req.isAuthenticated()) return false;
  const userId = (req.user as { id?: string } | undefined)?.id;
  if (!userId) return false;
  const user = await storage.getUser(userId);
  return user?.isSystemAdmin === true;
}

export async function requireSystemAdmin(
  req: Request,
  res: Response,
  next: NextFunction,
): Promise<void> {
  if (!req.isAuthenticated()) {
    res.status(401).json({ message: "Unauthorized" });
    return;
  }
  if (!(await getActiveSystemAdmin(req))) {
    res.status(403).json({ message: "System admin access required" });
    return;
  }
  next();
}

export async function checkSystemAdmin(
  req: Request,
  res: Response,
): Promise<boolean> {
  if (!req.isAuthenticated()) {
    res.status(401).json({ message: "Unauthorized" });
    return false;
  }
  if (!(await getActiveSystemAdmin(req))) {
    res.status(403).json({ message: "System admin access required" });
    return false;
  }
  return true;
}
