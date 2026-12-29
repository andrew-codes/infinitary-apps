export type LoggedCall = { tool: string; input: unknown; refused?: boolean; touches?: string[] };
export type CommandLog = { finished: boolean; carried: boolean; calls: LoggedCall[] };
export function touchesOf(input: unknown): string[];
export function carriedForms(token: string): string[];
export function carries(text: string, forms: string[]): boolean;
export function redact(text: string, forms: string[]): string;
export const NO_LOG: string;
export function flagsOf(log: unknown): string[];
