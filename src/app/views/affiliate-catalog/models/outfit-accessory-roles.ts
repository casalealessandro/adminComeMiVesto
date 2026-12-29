/** UI companion to the canonical backend OutfitRoleCategory mapping.
 * No client-side product matching, price resolution, or AI classification.
 */
export const ACCESSORY_CATEGORY = 'A_Accessori';
export const ACCESSORY_SUBCATEGORIES: Readonly<Record<string, readonly string[]>> = {
  BAG: ['Borse_a_mano','Borse_a_spalla','Borse_tracolla','marsupi','zaini','pochette'],
  ACCESSORY: ['cinture','collane','bracciali','ANL','orecchini','cravatte','papillon','calze'],
  HEADWEAR: ['cappelli','occhiali'],
};
export const ACCESSORY_ROLES = ['BAG','ACCESSORY','HEADWEAR'] as const;
export const isAllowedAccessoryProduct = (role: string, category: string, subcategory: string): boolean =>
  !ACCESSORY_ROLES.some(entry => entry === role) ||
    (category === ACCESSORY_CATEGORY &&
      (ACCESSORY_SUBCATEGORIES[role] ?? []).includes(subcategory));
/** Lightweight UI guard mirroring backend OutfitRoleCategory.
 * The backend remains authoritative for all product and taxonomy validation.
 */
export const isAllowedOutfitRoleProduct = (role: string, category: string, subcategory: string): boolean => {
  if (ACCESSORY_ROLES.some(value => value === role)) {
    return isAllowedAccessoryProduct(role, category, subcategory);
  }
  if (role === 'SHOES') return category === 'scarpe';
  if (role === 'BOTTOM') return category === 'P_Pantaloni' || category === 'conna';
  if (role === 'TOP') return category === 'camicie' ||
    (category === 'M_Maglieria' && ['tshirt', 'top', 'polo', 'pullover', 'dolcevita', 'felpe', 'maglieGilet', 'twinset'].includes(subcategory)) ||
    (category === 'ABC_Completi' && subcategory === 'body');
  if (role === 'DRESS') return (category === 'ABC_Completi' &&
      ['vestito_corto', 'vestito_midi', 'vestito_helter', 'tutine'].includes(subcategory)) ||
    (category === 'tute' && subcategory === 'tute_intere');
  if (role === 'OUTERWEAR') return category === 'cappotti' ||
    (category === 'ABC_Completi' && ['blazer','pancioptti'].includes(subcategory)) ||
    (category === 'B_Blazer' && subcategory === 'Gilet') ||
    (category === 'M_Maglieria' && ['cardigan','coprispalle'].includes(subcategory));
  return false;
};

export const accessoryRoleFromTaxonomy = (category: string, subcategory: string): string | null =>
  category === ACCESSORY_CATEGORY
    ? (ACCESSORY_ROLES.find(role => ACCESSORY_SUBCATEGORIES[role].includes(subcategory)) ?? null)
    : null;

export const OUTFIT_ROLE_LABELS: Readonly<Record<string,string>> = {
  TOP: 'Parte superiore',
  BOTTOM: 'Pantaloni e gonne',
  DRESS: 'Abito o tuta intera',
  SHOES: 'Scarpe',
  OUTERWEAR: 'Giacche e capispalla',
  BAG: 'Borse',
  ACCESSORY: 'Cinture e accessori',
  HEADWEAR: 'Cappelli e occhiali',
};
export const outfitRoleLabel = (role: string): string => OUTFIT_ROLE_LABELS[role] ?? role;

// A canonical role describes the published product; a slot describes how it is worn.
// Keep both independent so layered garments do not require a data migration.
export const MAX_OUTFIT_PRODUCTS = 8;
export interface OutfitSlotProduct {
  role: string;
  category: string;
  subcategory?: string | null;
  manual?: boolean;
}

export const outfitCompatibilitySlot = ({ role, category, subcategory }: OutfitSlotProduct): string => {
  if (role === 'TOP') return category === 'M_Maglieria' &&
    ['pullover','dolcevita','felpe','maglieGilet','twinset'].includes(subcategory ?? '') ? 'MID_LAYER' : 'BASE_UPPER';
  if (role === 'OUTERWEAR') {
    if (category === 'M_Maglieria') return 'MID_LAYER';
    if (subcategory === 'pancioptti' || subcategory === 'Gilet') return 'VEST';
    if (category === 'ABC_Completi') return 'TAILORED';
    return 'OUTERWEAR';
  }
  if (role === 'ACCESSORY') return ['cravatte','papillon'].includes(subcategory ?? '') ? 'NECKWEAR' : 'ACCESSORY:' + subcategory;
  if (role === 'HEADWEAR') return 'HEADWEAR:' + subcategory;
  return role;
};

export const missingOutfitBaseRoles = (products: readonly OutfitSlotProduct[]): string[] => {
  const roles = new Set(products.map(product => product.role));
  return (roles.has('DRESS') ? ['SHOES'] : ['TOP','BOTTOM','SHOES']).filter(role => !roles.has(role));
};

export const outfitCompatibilityError = (products: readonly OutfitSlotProduct[]): string | null => {
  const slots = products.map(outfitCompatibilitySlot);
  const duplicate = slots.find((slot, index) => slots.indexOf(slot) !== index &&
    products.some((product, productIndex) => slots[productIndex] === slot && !product.manual));
  if (duplicate) {
    const labels: Record<string, string> = {
      BASE_UPPER: 'camicia, t-shirt, polo o blusa', MID_LAYER: 'maglieria intermedia',
      VEST: 'gilet sartoriale', TAILORED: 'blazer', OUTERWEAR: 'capospalla',
      BOTTOM: 'pantaloni o gonna', DRESS: 'abito intero', SHOES: 'calzature',
      BAG: 'borsa', NECKWEAR: 'cravatta o papillon',
    };
    return 'Hai già selezionato un capo dello stesso tipo o strato' +
      (labels[duplicate] ? ' (' + labels[duplicate] + ')' : '') + '.';
  }
  if (slots.includes('DRESS') && (slots.includes('BASE_UPPER') || slots.includes('BOTTOM'))) {
    return 'Un abito intero non può essere combinato con un altro capo base o pantaloni/gonna.';
  }
  if (products.length + missingOutfitBaseRoles(products).length > MAX_OUTFIT_PRODUCTS) {
    return 'Lascia spazio ai capi essenziali mancanti: massimo 8 prodotti per outfit.';
  }
  return null;
};
