import type { Server } from "node:http";
export const ALLOWED: string[];
export function allowlistProxy(options?: { allowed?: string[]; onRefused?: (host: string) => void }): Server;
