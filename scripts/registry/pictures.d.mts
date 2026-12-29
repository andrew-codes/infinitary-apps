export const PICTURES_MEASURED_WITH: string;
export const PICTURE_EDGE_CAP: number;
export const PICTURE_PATCH_CAP: number;
export const PICTURE_PATCH: number;
export const PICTURE_BYTES_CAP: number;
export const PICTURES_CAP: number;
export function pictureType(path: string): string | null;
export function pngSize(bytes: Buffer): { width: number; height: number } | null;
export function pictureRefusal(type: string, bytes: Buffer): string | null;
