export const visitorNameLimit = 12;

export function cleanVisitorName(value) {
  return typeof value === 'string'
    ? value.normalize('NFC').replace(/\s+/gu, ' ').replace(/\p{Cc}/gu, '').trim()
    : '';
}
