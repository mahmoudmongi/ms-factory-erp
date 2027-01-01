/**
 * Ready-made colour palette for the catalogue dialog.
 *
 * The owner picks a visible swatch; the Arabic name is derived from the family and the shade
 * so nobody has to know a hex value. The generated name is only a suggestion — it stays
 * editable, and a duplicate is offered as "use the existing colour" instead of a dead end.
 */
export type PaletteShade = { tone: string; labelAr: string; labelEn: string; hex: string };
export type PaletteFamily = { key: string; nameAr: string; nameEn: string; shades: PaletteShade[] };

const shades = (hexes: [string, string, string, string][]): PaletteShade[] =>
  hexes.map(([hex, tone, labelAr, labelEn]) => ({ hex, tone, labelAr, labelEn }));

export const COLOR_PALETTE: PaletteFamily[] = [
  {
    key: "neutral",
    nameAr: "محايد",
    nameEn: "Neutral",
    shades: shades([
      ["#FFFFFF", "0", "أبيض", "White"],
      ["#F5F5F5", "1", "أوف وايت", "Off white"],
      ["#E0E0E0", "2", "رمادي فاتح جداً", "Very light grey"],
      ["#BDBDBD", "3", "رمادي فاتح", "Light grey"],
      ["#9E9E9E", "4", "رمادي", "Grey"],
    ]),
  },
  {
    key: "grey",
    nameAr: "رمادي",
    nameEn: "Grey",
    shades: shades([
      ["#757575", "5", "رمادي متوسط", "Medium grey"],
      ["#616161", "6", "رمادي غامق", "Dark grey"],
      ["#424242", "7", "فحمي", "Charcoal"],
      ["#212121", "8", "أسود مطفي", "Matte black"],
      ["#000000", "9", "أسود", "Black"],
    ]),
  },
  {
    key: "red",
    nameAr: "أحمر",
    nameEn: "Red",
    shades: shades([
      ["#FFEBEE", "1", "وردي فاتح جداً", "Very light pink"],
      ["#EF9A9A", "2", "أحمر فاتح", "Light red"],
      ["#E53935", "3", "أحمر", "Red"],
      ["#C62828", "4", "أحمر غامق", "Dark red"],
      ["#8E0000", "5", "نبيتي", "Maroon"],
    ]),
  },
  {
    key: "orange",
    nameAr: "برتقالي",
    nameEn: "Orange",
    shades: shades([
      ["#FFF3E0", "1", "بيج برتقالي", "Peach"],
      ["#FFB74D", "2", "برتقالي فاتح", "Light orange"],
      ["#FB8C00", "3", "برتقالي", "Orange"],
      ["#E65100", "4", "برتقالي غامق", "Dark orange"],
      ["#BF360C", "5", "صدئي", "Rust"],
    ]),
  },
  {
    key: "yellow",
    nameAr: "أصفر",
    nameEn: "Yellow",
    shades: shades([
      ["#FFFDE7", "1", "أصفر فاتح جداً", "Very light yellow"],
      ["#FFF176", "2", "أصفر فاتح", "Light yellow"],
      ["#FDD835", "3", "أصفر", "Yellow"],
      ["#F9A825", "4", "خردلي", "Mustard"],
      ["#C17900", "5", "ذهبي غامق", "Dark gold"],
    ]),
  },
  {
    key: "green",
    nameAr: "أخضر",
    nameEn: "Green",
    shades: shades([
      ["#E8F5E9", "1", "أخضر فاتح جداً", "Very light green"],
      ["#A5D6A7", "2", "أخضر فاتح", "Light green"],
      ["#43A047", "3", "أخضر", "Green"],
      ["#2E7D32", "4", "أخضر غامق", "Dark green"],
      ["#1B5E20", "5", "زيتي", "Olive green"],
    ]),
  },
  {
    key: "teal",
    nameAr: "تركواز",
    nameEn: "Teal",
    shades: shades([
      ["#E0F2F1", "1", "تركواز فاتح جداً", "Very light teal"],
      ["#80CBC4", "2", "تركواز فاتح", "Light teal"],
      ["#00897B", "3", "تركواز", "Teal"],
      ["#00695C", "4", "تركواز غامق", "Dark teal"],
      ["#004D40", "5", "أخضر بحري", "Sea green"],
    ]),
  },
  {
    key: "blue",
    nameAr: "أزرق",
    nameEn: "Blue",
    shades: shades([
      ["#E3F2FD", "1", "سماوي فاتح جداً", "Very light sky"],
      ["#90CAF9", "2", "سماوي", "Sky blue"],
      ["#1E88E5", "3", "أزرق", "Blue"],
      ["#1565C0", "4", "أزرق غامق", "Dark blue"],
      ["#0D47A1", "5", "كحلي فاتح", "Light navy"],
    ]),
  },
  {
    key: "navy",
    nameAr: "كحلي",
    nameEn: "Navy",
    shades: shades([
      ["#0A2A5E", "1", "كحلي", "Navy"],
      ["#08203F", "2", "كحلي غامق", "Dark navy"],
      ["#1A237E", "3", "نيلي", "Indigo"],
      ["#311B92", "4", "نيلي غامق", "Deep indigo"],
      ["#4527A0", "5", "بنفسجي نيلي", "Violet indigo"],
    ]),
  },
  {
    key: "purple",
    nameAr: "بنفسجي",
    nameEn: "Purple",
    shades: shades([
      ["#F3E5F5", "1", "بنفسجي فاتح جداً", "Very light purple"],
      ["#CE93D8", "2", "بنفسجي فاتح", "Light purple"],
      ["#8E24AA", "3", "بنفسجي", "Purple"],
      ["#6A1B9A", "4", "بنفسجي غامق", "Dark purple"],
      ["#4A148C", "5", "أرجواني", "Plum"],
    ]),
  },
  {
    key: "pink",
    nameAr: "وردي",
    nameEn: "Pink",
    shades: shades([
      ["#FCE4EC", "1", "وردي فاتح جداً", "Very light pink"],
      ["#F48FB1", "2", "وردي فاتح", "Light pink"],
      ["#EC407A", "3", "وردي", "Pink"],
      ["#C2185B", "4", "وردي غامق", "Dark pink"],
      ["#880E4F", "5", "فوشيا", "Fuchsia"],
    ]),
  },
  {
    key: "brown",
    nameAr: "بني",
    nameEn: "Brown",
    shades: shades([
      ["#EFEBE9", "1", "بيج", "Beige"],
      ["#D7CCC8", "2", "بيج غامق", "Dark beige"],
      ["#A1887F", "3", "بني فاتح", "Light brown"],
      ["#795548", "4", "بني", "Brown"],
      ["#4E342E", "5", "بني غامق", "Dark brown"],
    ]),
  },
  {
    key: "khaki",
    nameAr: "كافيه",
    nameEn: "Khaki",
    shades: shades([
      ["#F5F0DC", "1", "كريمي", "Cream"],
      ["#E6D9A2", "2", "كافيه فاتح", "Light khaki"],
      ["#C9B458", "3", "كافيه", "Khaki"],
      ["#8D7B3C", "4", "زيتوني", "Olive"],
      ["#5D4F23", "5", "بني زيتوني", "Dark olive"],
    ]),
  },
];

export type PaletteChoice = {
  nameAr: string;
  nameEn: string;
  hex: string;
  familyAr: string;
  familyEn: string;
  shadeLabelAr: string;
  shadeLabelEn: string;
};

export const PALETTE_CHOICES: PaletteChoice[] = COLOR_PALETTE.flatMap(family =>
  family.shades.map(shade => ({
    nameAr: shade.labelAr,
    nameEn: shade.labelEn,
    hex: shade.hex,
    familyAr: family.nameAr,
    familyEn: family.nameEn,
    shadeLabelAr: shade.labelAr,
    shadeLabelEn: shade.labelEn,
  })),
);

/** Small palette for the inline "+" dialogs: one row per family keeps it scannable. */
export function paletteSwatchStyle(hex: string): { background: string } {
  return { background: hex };
}

export function normalizeHex(value: string | null | undefined): string {
  const raw = (value || "").trim();
  if (!raw) return "";
  const withHash = raw.startsWith("#") ? raw : `#${raw}`;
  return /^#[0-9A-Fa-f]{6}$/.test(withHash) ? withHash.toUpperCase() : "";
}
