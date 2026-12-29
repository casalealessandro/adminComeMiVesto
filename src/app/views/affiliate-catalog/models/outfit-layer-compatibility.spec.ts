import { outfitCompatibilityError, isAllowedOutfitRoleProduct } from './outfit-accessory-roles';

describe('Outfit layer compatibility', () => {
  const shirt = {role:'TOP',category:'camicie',subcategory:'camicia_TU'};
  const knit = {role:'TOP',category:'M_Maglieria',subcategory:'pullover'};
  const blazer = {role:'OUTERWEAR',category:'ABC_Completi',subcategory:'blazer'};
  const coat = {role:'OUTERWEAR',category:'cappotti',subcategory:'piumino'};
  const pants = {role:'BOTTOM',category:'P_Pantaloni',subcategory:'chino'};
  const shoes = {role:'SHOES',category:'scarpe',subcategory:'mocassini'};
  const belt = {role:'ACCESSORY',category:'A_Accessori',subcategory:'cinture'};
  const tie = {role:'ACCESSORY',category:'A_Accessori',subcategory:'cravatte'};

  it('accepts eight compatible pieces including repeated canonical roles, in any order', () => {
    const pieces = [shirt, knit, blazer, coat, pants, shoes, belt, tie];
    expect(pieces.every(p => isAllowedOutfitRoleProduct(p.role,p.category,p.subcategory))).toBeTrue();
    expect(outfitCompatibilityError(pieces)).toBeNull();
    expect(outfitCompatibilityError([...pieces].reverse())).toBeNull();
  });

  it('rejects repeated base upper, bottoms, shoes and overlapping knit layers', () => {
    expect(outfitCompatibilityError([shirt,{...shirt,subcategory:'camicia_righe'}])).toContain('stesso tipo');
    expect(outfitCompatibilityError([pants,{...pants,subcategory:'jeans'}])).toBeTruthy();
    expect(outfitCompatibilityError([shoes,{...shoes,subcategory:'sneakers'}])).toBeTruthy();
    expect(outfitCompatibilityError([knit,{role:'OUTERWEAR',category:'M_Maglieria',subcategory:'cardigan'}])).toBeTruthy();
  });

  it('accepts repeated manual layers but still reserves space for essentials', () => {
    const pieces = [shirt, {...shirt,subcategory:'camicia_righe'}, knit, blazer, coat, pants, shoes, belt]
      .map(product => ({...product, manual: true}));
    expect(outfitCompatibilityError(pieces)).toBeNull();
    expect(outfitCompatibilityError([...pieces, {...tie, manual: true}])).toContain('massimo 8');
    expect(outfitCompatibilityError(pieces.filter(p => p.role !== 'SHOES').concat({...tie, manual: true}))).toContain('massimo 8');
    expect(outfitCompatibilityError([{...shirt,manual:true}, shirt])).toContain('stesso tipo');
  });

  it('reserves space for essentials and allows a dress with a coat', () => {
    const dress = {role:'DRESS',category:'ABC_Completi',subcategory:'vestito_midi'};
    const hat = {role:'HEADWEAR',category:'A_Accessori',subcategory:'cappelli'};
    expect(outfitCompatibilityError([dress,coat,shoes])).toBeNull();
    expect(outfitCompatibilityError([dress,pants])).toBeTruthy();
    expect(outfitCompatibilityError([shirt,knit,blazer,coat,belt,tie,hat])).toContain('massimo 8');
  });
});
