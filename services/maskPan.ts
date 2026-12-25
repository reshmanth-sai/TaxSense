const PAN_ANYWHERE = /[A-Z]{5}[0-9]{4}[A-Z]/gi;
const mask = (pan: string) => `${pan.slice(0, 2)}*****${pan.slice(-3)}`;

/**
 * JSON.stringify replacer: keeps a PAN recognisable (AB*****34F) without storing it.
 * Nothing in the app calculates with a PAN. Masking a masked value changes nothing.
 */
export function maskPan(key: string, value: unknown): unknown {
  if (typeof value !== 'string' || key === 'id' || key === 'activeProfileId') return value;
  if (key !== 'pan') return value.replace(PAN_ANYWHERE, mask);
  const pan = value.replace(/[\s-]/g, '');
  if (!pan) return '';
  return pan.length > 5 ? mask(pan) : '*****';
}
