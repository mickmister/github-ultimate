// Metro selects .native.tsx for the dedicated native WebView. Browsers retain
// their sandboxed iframe and may use the existing optional desktop helper.
export function MobilePreview(_props: { id: string; url: string; onClose: () => void }) { return null; }
