// Die Songauswahl steckt als kurze Bitfolge in der Adresse, so braucht der QR-Code keinen Server.
export function programmCode(numbers) {
  const bytes = new Uint8Array(Math.floor(Math.max(...numbers) / 8) + 1);
  for (const n of numbers) bytes[n >> 3] |= 1 << (n & 7);
  return btoa(String.fromCharCode(...bytes)).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

export function programmFilter(hash) {
  const m = /^#p=([\w-]+)$/.exec(hash);
  if (!m) return () => true;
  try {
    const bytes = atob(m[1].replace(/-/g, '+').replace(/_/g, '/'));
    return (n) => !!(bytes.charCodeAt(n >> 3) & (1 << (n & 7)));
  } catch {
    return () => true;
  }
}
