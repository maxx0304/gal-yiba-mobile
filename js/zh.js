// 繁簡轉換（OpenCC 由 index.html 以一般 script 載入；測試環境沒有時原樣回傳）
export const toTraditional = s => globalThis.toTraditional?.(s) ?? s;
export const toSimplified = s => globalThis.toSimplified?.(s) ?? s;
