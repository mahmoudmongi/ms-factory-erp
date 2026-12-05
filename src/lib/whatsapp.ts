/**
 * Build a WhatsApp click-to-chat URL from a party phone number.
 * Local Egyptian numbers beginning with 0 are normalized to the +20 country code;
 * international numbers should be stored with their country code.
 */
export function buildWhatsAppUrl(phone: string | null | undefined, message: string): string | null {
  let digits = String(phone ?? "").replace(/\D/g, "");
  if (digits.startsWith("00")) digits = digits.slice(2);
  else if (digits.startsWith("0")) digits = "20" + digits.slice(1);
  if (digits.length < 8 || digits.length > 15) return null;
  return `https://wa.me/${digits}?text=${encodeURIComponent(message)}`;
}
