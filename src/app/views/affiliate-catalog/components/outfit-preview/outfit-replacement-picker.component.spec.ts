import { TestBed } from '@angular/core/testing';
import { of, Subject, throwError } from 'rxjs';
import { AffiliateCatalogService } from '../../services/affiliate-catalog.service';
import {
  OutfitReplacementPickerComponent,
  OutfitReplacementRow,
  buildReplacementPickerColumns,
} from './outfit-replacement-picker.component';

describe('OutfitReplacementPickerComponent', () => {
  const eligible = {
    id: 'new-product', name: 'Jeans neri', brand: 'Brand',
    category: 'P_Pantaloni', subcategory: 'jeans', normalizedColor: 'BN',
    genderTargets: ['D'], active: true, enabledForApp: true,
    genderLabel: 'Donna', styleLabel: 'Casual, Trendy',
    images: ['http://merchant.test/insecure.jpg', 'https://merchant.test/item.jpg'],
    fashionProfile: { styleAffinities: ['CASUAL', 'TRENDY'] },
  } as unknown as OutfitReplacementRow;

  let service: jasmine.SpyObj<AffiliateCatalogService>;
  let picker: OutfitReplacementPickerComponent;
  let viewport: jasmine.Spy;

  beforeEach(() => {
    viewport = spyOn(window, 'matchMedia').and.returnValue({ matches: false } as MediaQueryList);
    service = jasmine.createSpyObj('AffiliateCatalogService',
      ['getProducts', 'getProductSubcategories', 'getOutfitColors', 'getProductCategories', 'getCurationCategories']);
    service.getProductSubcategories.and.returnValue(of(['jeans', 'jogger']));
    service.getCurationCategories.and.callFake((parent?: string) => of(
      parent === undefined
        ? [{ id: 'P_Pantaloni', categoryName: 'Pantaloni e jeans' }, { id: 'conna', categoryName: 'Gonne' }]
        : parent === 'P_Pantaloni' ? [{ id: 'jeans', categoryName: 'Jeans' }] : [],
    ));
    service.getOutfitColors.and.returnValue(of([{ id: 'BN', value: 'Blu navy' }]));
    service.getProducts.and.returnValue(of({
      data: [eligible, { ...eligible, id: 'already-used' }],
      pagination: { hasMore: true, nextCursor: 'cursor-2' },
    }));
    TestBed.configureTestingModule({
      providers: [{ provide: AffiliateCatalogService, useValue: service }],
    });
    picker = TestBed.runInInjectionContext(() => new OutfitReplacementPickerComponent());
    picker.itemData = {
      category: 'P_Pantaloni', gender: 'D', productIdsInOutfit: ['already-used'],
    };
    picker.ngOnInit();
  });

  it('uses the same remote filters and cursor for the mobile catalog', async () => {
    picker.inline = true;
    picker.itemData = { allCategories: true, gender: 'D', productIdsInOutfit: [] };
    picker.mobileFilters = { styleLabel: 'CASUAL', seasonLabel: 'WINTER', priceLabel: '50' };
    service.getProducts.calls.reset();
    await picker.loadMobilePage(false);
    expect(service.getProducts).toHaveBeenCalledWith(jasmine.objectContaining({
      gender: 'D', style: 'CASUAL', season: 'WINTER', maxPrice: 50, includePrice: true,
    }));
    expect(picker.mobileRows.length).toBe(2);
    service.getProducts.and.returnValue(of({
      data: [{ ...eligible, id: 'later' }], pagination: { hasMore: false, nextCursor: null },
    }));
    await picker.loadMobilePage(true);
    expect(service.getProducts).toHaveBeenCalledWith(jasmine.objectContaining({ cursor: 'cursor-2' }));
    expect(picker.mobileRows.map(row => row.id)).toEqual(['new-product', 'already-used', 'later']);
    expect(picker.mobileHasMore).toBeFalse();
  });

  it('emits add or remove for a mobile card without bypassing eligibility', () => {
    picker.inline = true;
    const added = jasmine.createSpy('added');
    const removed = jasmine.createSpy('removed');
    picker.result.subscribe(added);
    picker.removeSelected.subscribe(removed);
    picker.toggleMobileRow(eligible);
    expect(added).toHaveBeenCalledWith({ name: 'selected', product: eligible });
    picker.selectedProductIds = [eligible.id];
    picker.toggleMobileRow(eligible);
    expect(removed).toHaveBeenCalledWith(eligible.id);
    expect(added).toHaveBeenCalledTimes(1);
  });

  it('keeps the visual replacement catalog active on desktop and mobile without changing Core columns', async () => {
    viewport.and.returnValue({ matches: true } as MediaQueryList);
    picker.syncMobileLayout();
    expect(picker.inline).toBeFalse();
    expect(picker.mobile).toBeTrue();
    expect(picker.mobileFilterFields.some(field => field.key === 'category')).toBeFalse();
    expect(picker.mobileOptions('priceLabel')).toContain(jasmine.objectContaining({ value: '50' }));
    picker.mobileFilters = { styleLabel: 'CASUAL', seasonLabel: 'WINTER', priceLabel: '50' };
    service.getProducts.and.returnValue(of({
      data: [
        { ...eligible, offerPrice: { amount: 39.9, currency: 'EUR' } },
        { ...eligible, id: 'already-used' },
      ],
      pagination: { hasMore: false, nextCursor: null },
    }));
    await picker.loadMobilePage(false);
    expect(service.getProducts).toHaveBeenCalledWith(jasmine.objectContaining({
      category: 'P_Pantaloni', gender: 'D', includePrice: true, style: 'CASUAL', season: 'WINTER', maxPrice: 50,
    }));
    expect(picker.mobileRows.map(row => row.id)).toEqual(['new-product']);
    expect(picker.mobileRows[0].priceLabel).toBe('39,90 €');
    const chosen = jasmine.createSpy('chosen');
    const removed = jasmine.createSpy('removed');
    picker.result.subscribe(chosen);
    picker.removeSelected.subscribe(removed);
    picker.selectedProductIds = [eligible.id];
    picker.toggleMobileRow(picker.mobileRows[0]);
    expect(chosen).toHaveBeenCalledWith(jasmine.objectContaining({ name: 'selected' }));
    expect(removed).not.toHaveBeenCalled();
    viewport.and.returnValue({ matches: false } as MediaQueryList);
    picker.syncMobileLayout();
    expect(picker.mobile).toBeFalse();
    expect(picker.cardLayout).toBeTrue();
    expect(picker.mobileRows.map(row => row.id)).toEqual(['new-product']);
    expect(picker.columns[0].data.some(col => col.dataField === 'priceLabel')).toBeFalse();
  });

  it('keeps category filtering available in the all-categories replacement popup', async () => {
    picker.itemData = { allCategories: true, gender: 'D', productIdsInOutfit: ['already-used'] };
    picker.mobile = true;
    picker.mobileFilters = { category: 'P_Pantaloni' };
    await picker.loadMobilePage(false);
    expect(picker.mobileFilterFields.some(field => field.key === 'category')).toBeTrue();
    expect(service.getProducts).toHaveBeenCalledWith(jasmine.objectContaining({
      category: 'P_Pantaloni', gender: 'D', includePrice: true,
    }));
    expect(picker.mobileRows.map(row => row.id)).toEqual(['new-product']);
  });

  it('loads the desktop popup visual catalog, with server filters and no duplicate reload on resize', async () => {
    expect(picker.mobile).toBeFalse();
    expect(picker.cardLayout).toBeTrue();
    await picker.loadMobilePage(false);
    expect(picker.mobileRows.map(row => row.id)).toEqual(['new-product']);
    expect(picker.subcategoryDisplayName('jeans')).toBe('Jeans');
    const calls = service.getProducts.calls.count();
    viewport.and.returnValue({ matches: true } as MediaQueryList);
    picker.syncMobileLayout();
    expect(service.getProducts.calls.count()).toBe(calls);
    expect(picker.mobileRows.length).toBe(1);
    viewport.and.returnValue({ matches: false } as MediaQueryList);
    picker.syncMobileLayout();
    expect(service.getProducts.calls.count()).toBe(calls);
    picker.inline = true;
    expect(picker.cardLayout).toBeFalse();
  });

  it('applies desktop filters and clears dependent subcategory and search on reset', () => {
    picker.itemData = { allCategories: true, gender: 'D', productIdsInOutfit: [] };
    const reload = spyOn(picker, 'loadMobilePage').and.resolveTo();
    picker.mobileFilters = { subcategory: 'jeans' };
    picker.setCatalogFilter('category', 'conna');
    expect(picker.mobileFilters).toEqual({ category: 'conna' });
    picker.setCatalogFilter('priceLabel', '50');
    expect(picker.mobileFilters).toEqual({ category: 'conna', priceLabel: '50' });
    expect(reload).toHaveBeenCalledWith(false);
    picker.mobileSearch = 'Gonna';
    picker.resetCatalogFilters();
    expect(picker.mobileSearch).toBe('');
    expect(picker.mobileFilters).toEqual({});
  });

  it('uses the Core grid image column and its native list/text filter metadata', () => {
    const columns = buildReplacementPickerColumns(['jeans', 'jogger'],
      [{ id: 'BN', value: 'Blu navy' }], ['P_Pantaloni'])[0].data;
    expect(columns.map(x => x.colCaption)).toEqual(
      ['Immagine', 'Nome', 'Categoria', 'Stile', 'Sottocategoria', 'Colore'],
    );
    expect(columns[0].type).toBe('campoImg');
    expect(columns[0].allowFiltering).toBeFalse();
    expect(columns[1].type).toBe('campo');
    expect(columns[1].allowFiltering).toBeTrue();
    for (const col of columns.slice(2)) {
      expect(col.type).toBe('campoLista');
      expect(col.allowFiltering).toBeTrue();
    }
    const style = columns.find(x => x.dataField === 'styleLabel');
    const color = columns.find(x => x.dataField === 'normalizedColor');
    const category = columns.find(x => x.dataField === 'category');
    expect(category?.allowFiltering).toBeTrue();
    expect(style?.lista?.options).toContain(jasmine.objectContaining({ value: 'SMART_CASUAL', label: 'Smart Casual' }));
    expect(color?.lista?.options).toEqual([{ value: 'BN', label: 'Blu navy' }]);
    expect(picker.columns[0].data.map(x => x.dataField)).toEqual(columns.map(x => x.dataField));
  });

  it('translates native grid filters and a name search into remote paginated catalog criteria', async () => {
    const page = await picker.loadPage({
      pageSize: 30, continuation: 'cursor-1',
      filters: [
        { field: 'name', operator: 'contains', value: 'pantaloni' },
        { field: 'subcategory', operator: 'eq', value: 'jeans' },
        { field: 'styleLabel', operator: 'eq', value: 'CASUAL' },
        { field: 'normalizedColor', operator: 'eq', value: 'BN' },
      ],
    });
    expect(service.getProducts).toHaveBeenCalledWith({
      limit: 30, cursor: 'cursor-1', q: 'pantaloni',
      category: 'P_Pantaloni', gender: 'D',
      activeOnly: true, visibleInApp: true, includePrice: true,
      subcategory: 'jeans', style: 'CASUAL', color: 'BN',
    });
    expect(page.items.map(item => item.id)).toEqual(['new-product']);
    expect(page.items[0].imagePreview).toBe('https://merchant.test/item.jpg');
    expect(page.items[0].styleLabel).toContain('Trendy');
    expect(page.continuation).toBe('cursor-2');
    expect(page.hasMore).toBeTrue();
  });

  it('filters the inline starting grid remotely by season, style and maximum offer price', async () => {
    picker.inline = true;
    picker.itemData = { allCategories: true, gender: 'D', productIdsInOutfit: [] };
    service.getProductCategories.and.returnValue(of(['P_Pantaloni']));
    picker.ngOnInit();
    expect(picker.columns[0].data.find(col => col.dataField === 'priceLabel')?.allowFiltering).toBeTrue();
    expect(picker.columns[0].data.find(col => col.dataField === 'seasonLabel')?.allowFiltering).toBeTrue();
    service.getProducts.and.returnValue(of({
      data: [{ ...eligible, offerPrice: {amount: 49.9, currency: 'EUR'},
        fashionProfile: { ...eligible.fashionProfile!, seasons: ['WINTER'] } }],
      pagination: { hasMore: true, nextCursor: 'next' },
    }));
    const page = await picker.loadPage({ pageSize: 30, filters: [
      {field: 'seasonLabel', operator: 'eq', value: 'WINTER'},
      {field: 'styleLabel', operator: 'eq', value: 'CASUAL'},
      {field: 'priceLabel', operator: 'eq', value: '50'},
    ] });
    expect(service.getProducts).toHaveBeenCalledWith(jasmine.objectContaining({
      gender: 'D', season: 'WINTER', style: 'CASUAL', includePrice: true, maxPrice: 50,
    }));
    expect(page.items[0].seasonLabel).toBe('Inverno');
    expect(page.items[0].priceLabel).toBe('49,90 €');
    expect(page.continuation).toBe('next');
  });

  it('keeps category and gender fixed in the request, not as grid filters', async () => {
    service.getProducts.calls.reset();
    await expectAsync(picker.loadPage({
      pageSize: 30,
      filters: [{ field: 'genderLabel', operator: 'eq', value: 'U' }],
    })).toBeRejectedWithError(/Filtro della griglia/);
    await expectAsync(picker.loadPage({
      pageSize: 30,
      filters: [{ field: 'category', operator: 'eq', value: 'P_Pantaloni' }],
    })).toBeRejectedWithError(/Filtro della griglia/);
    expect(service.getProducts).not.toHaveBeenCalled();
    await picker.loadPage({ pageSize: 30, search: { value: 'jeans', conditions: [] } });
    expect(service.getProducts).toHaveBeenCalledWith(jasmine.objectContaining({
      q: 'jeans', category: 'P_Pantaloni', gender: 'D',
    }));
    await expectAsync(picker.loadPage({
      pageSize: 30, filters: [{ field: 'wrong', operator: 'eq', value: 'x' }],
    })).toBeRejectedWithError(/Filtro della griglia/);
  });

  it('opens the generator picker without a category and filters category directly in the grid', async () => {
    service.getProductCategories.and.returnValue(of(['P_Pantaloni', 'ABC_Completi']));
    picker.itemData = { allCategories: true, gender: 'D', productIdsInOutfit: [] };
    picker.ngOnInit();
    expect(picker.error).toBe('');
    expect(service.getProductSubcategories).toHaveBeenCalledWith(undefined);
    const categoryColumn = picker.columns[0].data.find(col => col.dataField === 'category');
    expect(categoryColumn?.lista?.options).toEqual([
      { value: 'ABC_Completi', label: 'Completi e abiti' },
      { value: 'P_Pantaloni', label: 'Pantaloni e jeans' },
    ]);
    const page = await picker.loadPage({
      pageSize: 30, filters: [{ field: 'category', operator: 'eq', value: 'P_Pantaloni' }],
    });
    expect(service.getProducts).toHaveBeenCalledWith(jasmine.objectContaining({
      category: 'P_Pantaloni', gender: 'D', activeOnly: true, visibleInApp: true,
    }));
    expect(page.items.map(item => item.id)).toEqual(['new-product', 'already-used']);
    service.getProducts.calls.reset();
    await picker.loadPage({ pageSize: 30 });
    const query = service.getProducts.calls.mostRecent().args[0];
    expect(query?.category).toBeUndefined();
  });

  it('uses curated labels for all-category filters while preserving raw product IDs', async () => {
    service.getProductCategories.and.returnValue(of(['conna', 'P_Pantaloni']));
    service.getProductSubcategories.and.returnValue(of(['gonne_J', 'GCS', 'legacy', 'jeans', 'gonne_J']));
    service.getCurationCategories.and.callFake((parent?: string) => of(
      parent === undefined
        ? [{ id: 'conna', categoryName: 'Gonne' }, { id: 'P_Pantaloni', categoryName: 'Pantaloni' }]
        : parent === 'conna'
          ? [{ id: 'gonne_J', categoryName: 'Gonne in jeans' }, { id: 'GCS', categoryName: 'Gonne corte' }]
          : [{ id: 'jeans', categoryName: 'Jeans' }],
    ));
    picker.itemData = { allCategories: true, gender: 'D', productIdsInOutfit: [] };
    picker.ngOnInit();
    const columns = picker.columns[0].data;
    expect(columns.find(col => col.dataField === 'category')?.lista?.options).toEqual([
      { value: 'conna', label: 'Gonne' }, { value: 'P_Pantaloni', label: 'Pantaloni' },
    ]);
    const subcategory = columns.find(col => col.dataField === 'subcategory');
    expect(subcategory?.lista?.displayExp).toBe('label');
    expect(subcategory?.lista?.valueExp).toBe('value');
    expect(subcategory?.lista?.options).toEqual([
      { value: 'GCS', label: 'Gonne corte' }, { value: 'gonne_J', label: 'Gonne in jeans' },
      { value: 'jeans', label: 'Jeans' }, { value: 'legacy', label: 'legacy' },
    ]);
    const skirt = { ...eligible, id: 'skirt', category: 'conna', subcategory: 'gonne_J' };
    service.getProducts.and.returnValue(of({
      data: [skirt], pagination: { hasMore: false, nextCursor: null },
    }));
    const page = await picker.loadPage({
      pageSize: 30, filters: [
        { field: 'category', operator: 'eq', value: 'conna' },
        { field: 'subcategory', operator: 'eq', value: 'gonne_J' },
      ],
    });
    expect(service.getProducts).toHaveBeenCalledWith(jasmine.objectContaining({
      category: 'conna', subcategory: 'gonne_J',
    }));
    expect(page.items[0].subcategory).toBe('gonne_J');
    const emitted: unknown[] = [];
    picker.result.subscribe(value => emitted.push(value));
    picker.selectRow({ name: 'onRowSelectionChange', data: page.items[0] });
    expect(emitted).toEqual([{ name: 'selected', product: page.items[0] }]);
  });

  it('preserves filter IDs if a taxonomy request fails', () => {
    service.getProductCategories.and.returnValue(of(['conna', 'P_Pantaloni']));
    service.getProductSubcategories.and.returnValue(of(['gonne_J', 'jeans']));
    service.getCurationCategories.and.callFake((parent?: string) =>
      parent === 'conna' ? throwError(() => ({ status: 503 })) : of(
        parent === undefined
          ? [{ id: 'conna', categoryName: 'Gonne' }, { id: 'P_Pantaloni', categoryName: 'Pantaloni' }]
          : [{ id: 'jeans', categoryName: 'Jeans' }],
      ),
    );
    picker.itemData = { allCategories: true, gender: 'D', productIdsInOutfit: [] };
    picker.ngOnInit();
    expect(picker.loading).toBeFalse();
    expect(picker.columns[0].data.find(col => col.dataField === 'subcategory')?.lista?.options)
      .toEqual([{ value: 'gonne_J', label: 'gonne_J' }, { value: 'jeans', label: 'Jeans' }]);
  });

  it('opens replacement without category restrictions on rows or selection', async () => {
    service.getProductCategories.and.returnValue(of(['P_Pantaloni', 'conna', 'scarpe']));
    picker.itemData = {
      allCategories: true, gender: 'D', role: 'BOTTOM',
      allowedCategories: ['P_Pantaloni', 'conna'], productIdsInOutfit: ['already-used'],
    };
    picker.ngOnInit();
    expect(picker.selectedCategory).toBe('');
    expect(picker.columns[0].data.find(col => col.dataField === 'category')?.allowFiltering).toBeTrue();
    const skirt = { ...eligible, id: 'skirt', category: 'conna', subcategory: 'gonne_midi' };
    const shoes = { ...eligible, id: 'shoes', category: 'scarpe', subcategory: 'stivali' };
    service.getProducts.and.returnValue(of({
      data: [eligible, skirt, shoes, { ...eligible, id: 'already-used' }],
      pagination: { hasMore: false, nextCursor: null },
    }));
    const page = await picker.loadPage({ pageSize: 30 });
    expect(service.getProducts.calls.mostRecent().args[0]?.category).toBeUndefined();
    expect(page.items.map(item => item.id)).toEqual(['new-product', 'skirt', 'shoes']);
    await picker.loadPage({ pageSize: 30, filters: [{ field: 'category', operator: 'eq', value: 'conna' }] });
    expect(service.getProducts.calls.mostRecent().args[0]?.category).toBe('conna');
    const emitted: unknown[] = [];
    picker.result.subscribe(value => emitted.push(value));
    picker.selectRow({ name: 'onRowSelectionChange', data: shoes });
    picker.selectRow({ name: 'onRowSelectionChange', data: skirt });
    expect(emitted).toEqual([{ name: 'selected', product: shoes }, { name: 'selected', product: skirt }]);
  });

  it('switches skirt to jeans without requesting product categories again', async () => {
    picker.itemData = {
      category: 'conna', gender: 'D', role: 'BOTTOM',
      allowedCategories: ['conna', 'P_Pantaloni'],
      productIdsInOutfit: ['already-used'],
    };
    picker.ngOnInit();
    expect(picker.selectedCategory).toBe('conna');
    expect(picker.categoryOptions).toEqual(['conna', 'P_Pantaloni']);
    expect(service.getProductCategories).not.toHaveBeenCalled();

    picker.changeCategory('scarpe'); // incompatible category must not be selectable
    expect(picker.selectedCategory).toBe('conna');
    picker.changeCategory('P_Pantaloni');
    expect(picker.selectedCategory).toBe('P_Pantaloni');
    expect(service.getProductSubcategories).toHaveBeenCalledWith('P_Pantaloni');
    const page = await picker.loadPage({ pageSize: 30 });
    expect(service.getProducts).toHaveBeenCalledWith(jasmine.objectContaining({
      category: 'P_Pantaloni', gender: 'D', activeOnly: true, visibleInApp: true,
    }));
    expect(page.items.map(item => item.id)).toEqual(['new-product']);
    const emitted: unknown[] = [];
    picker.result.subscribe(value => emitted.push(value));
    picker.selectRow({ name: 'onRowSelectionChange', data: eligible });
    expect(emitted).toEqual([{ name: 'selected', product: eligible }]);
  });

  it('keeps the product grid usable when optional filter APIs return 503', async () => {
    service.getProductSubcategories.and.returnValue(throwError(() => ({ status: 503 })));
    service.getOutfitColors.and.returnValue(throwError(() => ({ status: 503 })));
    picker.ngOnInit();
    expect(picker.loading).toBeFalse();
    expect(picker.provider).toBeDefined();
    expect(picker.columns[0].data.map(column => column.dataField)).toContain('name');
    expect(picker.filterWarning).toContain('Filtro colori');
    expect(service.getCurationCategories).toHaveBeenCalledWith('P_Pantaloni');
    expect(picker.columns[0].data.find(column => column.dataField === 'subcategory')?.lista?.options)
      .toEqual([{ value: 'jeans', label: 'Jeans' }]);
    expect(service.getProductCategories).not.toHaveBeenCalled();
    const page = await picker.loadPage({ pageSize: 30 });
    expect(page.items.map(item => item.id)).toEqual(['new-product']);
  });

  it('reloads subcategories for each category and removes the previous choices', () => {
    service.getProductSubcategories.and.callFake((category?: string) => of(
      category === 'conna' ? ['gonne_midi', 'gonne_corte'] : ['jeans', 'short_donna'],
    ));
    picker.itemData = {
      category: 'conna', gender: 'D', role: 'BOTTOM',
      allowedCategories: ['conna', 'P_Pantaloni'], productIdsInOutfit: [],
    };
    picker.ngOnInit();
    expect(picker.columns[0].data.find(c => c.dataField === 'subcategory')?.lista?.options)
      .toEqual([{ value: 'gonne_corte', label: 'gonne_corte' },
        { value: 'gonne_midi', label: 'gonne_midi' }]);
    picker.changeCategory('P_Pantaloni');
    expect(service.getProductSubcategories).toHaveBeenCalledWith('P_Pantaloni');
    expect(picker.columns[0].data.find(c => c.dataField === 'subcategory')?.lista?.options)
      .toEqual([{ value: 'jeans', label: 'Jeans' },
        { value: 'short_donna', label: 'short_donna' }]);
    expect(picker.categoryDisplayName('P_Pantaloni')).toBe('Pantaloni e jeans');
    expect(picker.categoryDisplayName('conna')).toBe('Gonne');
  });

  it('ignores an old metadata response when category changes while loading', () => {
    const delayed = new Subject<string[]>();
    service.getProductSubcategories.and.callFake((category?: string) =>
      category === 'conna' ? delayed.asObservable() : of(['jeans']));
    picker.itemData = {
      category: 'conna', gender: 'D', role: 'BOTTOM',
      allowedCategories: ['conna', 'P_Pantaloni'], productIdsInOutfit: [],
    };
    picker.ngOnInit();
    expect(picker.loading).toBeTrue();
    picker.changeCategory('P_Pantaloni');
    expect(picker.loading).toBeFalse();
    delayed.next(['gonne_midi']);
    delayed.complete();
    expect(picker.columns[0].data.find(c => c.dataField === 'subcategory')?.lista?.options)
      .toEqual([{ value: 'jeans', label: 'Jeans' }]);
  });

  it('excludes a dress from TOP even when it shares the body category', async () => {
    picker.itemData = {
      category: 'ABC_Completi', gender: 'D', role: 'TOP',
      allowedCategories: ['ABC_Completi', 'camicie'], productIdsInOutfit: [],
    };
    picker.ngOnInit();
    const body = { ...eligible, id: 'body-1', category: 'ABC_Completi', subcategory: 'body' };
    const dress = { ...eligible, id: 'dress-1', category: 'ABC_Completi', subcategory: 'vestito_midi' };
    service.getProducts.and.returnValue(of({
      data: [body, dress], pagination: { hasMore: false, nextCursor: null },
    }));
    const page = await picker.loadPage({ pageSize: 30 });
    expect(page.items.map(item => item.id)).toEqual(['body-1']);
    const emitted: unknown[] = [];
    picker.result.subscribe(value => emitted.push(value));
    picker.selectRow({ name: 'onRowSelectionChange', data: dress });
    expect(emitted).toEqual([]);
    picker.selectRow({ name: 'onRowSelectionChange', data: body });
    expect(emitted).toEqual([{ name: 'selected', product: body }]);
  });

  it('loads another page explicitly even if excluded products make current page short', async () => {
    const fetchMore = jasmine.createSpy('loadNextRemotePage').and.resolveTo(true);
    picker.grid = {
      remoteHasMore: true, isLoading: false, loadNextRemotePage: fetchMore,
    } as any;
    await picker.loadMore();
    expect(fetchMore).toHaveBeenCalledTimes(1);
    (picker.grid as any).isLoading = true;
    await picker.loadMore();
    expect(fetchMore).toHaveBeenCalledTimes(1);
    (picker.grid as any).isLoading = false;
    (picker.grid as any).remoteHasMore = false;
    await picker.loadMore();
    expect(fetchMore).toHaveBeenCalledTimes(1);
  });

  it('surfaces a failed explicit continuation request', async () => {
    const fetchMore = jasmine.createSpy('loadNextRemotePage').and.resolveTo(false);
    picker.grid = {
      remoteHasMore: true, isLoading: false, loadNextRemotePage: fetchMore,
    } as any;
    await picker.loadMore();
    expect(picker.error).toContain('Impossibile caricare');
  });

  it('chooses an eligible single row and refuses mismatched or already-used products', () => {
    const emitted: unknown[] = [];
    picker.result.subscribe(value => emitted.push(value));
    picker.selectRow({ name: 'onRowOnlyClick', data: eligible });
    expect(emitted.length).toBe(0);
    picker.selectRow({ name: 'onRowSelectionChange', data: { ...eligible, genderTargets: ['U'] } });
    picker.selectRow({ name: 'onRowSelectionChange', data: { ...eligible, id: 'already-used' } });
    expect(emitted.length).toBe(0);
    picker.selectRow({ name: 'onRowSelectionChange', data: eligible });
    expect(emitted).toEqual([{ name: 'selected', product: eligible }]);
  });
});


