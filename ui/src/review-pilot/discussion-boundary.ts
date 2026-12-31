export type PixelRequest = { id: string; base64: string; region: { x: number; y: number; width: number; height: number } };
export type BoardSelection = { objectId: string; objectRevision: string; image?: { base64: string; mimeType: 'image/png' }; region?: PixelRequest['region'] };
export type BoardMember = { objectId: string; objectRevision: string };
