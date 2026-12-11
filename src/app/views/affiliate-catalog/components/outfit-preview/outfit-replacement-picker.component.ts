import { CommonModule } from '@angular/common';
import { Component, EventEmitter, OnInit, Input, Output, ViewChild, inject } from '@angular/core';
import { catchError, firstValueFrom, forkJoin, map, of, switchMap, timeout } from 'rxjs';
import { ColData, Colonne, DataGridComponent, GridDataProvider, GridLoadRequest } from '../../../../core/public-api';
import { CatalogProduct } from '../../models/affiliate-catalog.models';
import { isAllowedOutfitRoleProduct, outfitRoleLabel } from '../../models/outfit-accessory-roles';
import { AffiliateCatalogService } from '../../services/affiliate-catalog.service';

/** Data passed through the existing Core PopUpService registry. */
export interface OutfitReplacementPickerContext {
  category?: string;
  /** Select across all categories when true; preserves fixed-category replacement flows. */
  allCategories?: boolean;
  gender: 'U' | 'D';
  productIdsInOutfit: string[];
  /** Set only for replacement. Adding a new slot keeps the original fixed-category picker. */
  allowedCategories?: string[];
  role?: string;
}

export interface OutfitReplacementPickerResult {
  name: 'selected' | 'cancelled';
  product?: CatalogProduct;
}

export interface OutfitReplacementRow extends CatalogProduct {
  genderLabel: string;
  styleLabel: string;
  imagePreview: string;
  seasonLabel?: string;
  priceLabel?: string;
}

export const PICKER_STYLE_OPTIONS = [
  { value: 'CASUAL', label: 'Casual' }, { value: 'BUSINESS', label: 'Business' },
  { value: 'SPORTY', label: 'Sportivo' }, { value: 'SMART_CASUAL', label: 'Smart Casual' },
  { value: 'ELEGANT', label: 'Elegante' }, { value: 'ALTERNATIVE', label: 'Alternativo' },
  { value: 'FESTIVAL', label: 'Festival' }, { value: 'CLASSIC', label: 'Classico' },
  { value: 'TRENDY', label: 'Trendy' }, { value: 'STREETWEAR', label: 'Streetwear' },
] as const;

export const PICKER_SEASON_OPTIONS = [
  { value: 'SPRING', label: 'Primavera' }, { value: 'SUMMER', label: 'Estate' },
  { value: 'AUTUMN', label: 'Autunno' }, { value: 'WINTER', label: 'Inverno' },
] as const;
export const PICKER_PRICE_OPTIONS = [25, 50, 75, 100, 150, 200, 300, 500, 1000]
  .map(price => ({ value: String(price), label: 'Fino a ' + price + ' €' }));

const column = (dataField: string, caption: string, width: number, type: ColData['type'] = 'campo'): ColData => ({
  type, colVisible: true, allowEditing: false, allowFiltering: false,
  dataField, colWidth: width, colCaption: caption, edit: false, groupDataField: undefined,
});

interface PickerTaxonomyItem {
  id: string;
  categoryName: string;
}

const categoryFallbackLabels: Record<string, string> = {
  P_Pantaloni: 'Pantaloni e jeans',
  conna: 'Gonne',
  ABC_Completi: 'Completi e abiti',
  M_Maglieria: 'Maglieria',
  A_Accessori: 'Accessori',
  scarpe: 'Scarpe',
  camicie: 'Camicie',
  cappotti: 'Cappotti e giacche',
  tute: 'Tute',
};

const taxonomyLabels = (items: readonly PickerTaxonomyItem[]): Map<string, string> =>
  new Map(items.filter(item => item?.id && item.categoryName?.trim())
    .map(item => [item.id, item.categoryName]));

const taxonomyOptions = (
  values: readonly string[], labels: ReadonlyMap<string, string>, fallback: Record<string, string> = {},
): Array<{ value: string; label: string }> =>
  [...new Set(values)].map(value => ({ value, label: labels.get(value) || fallback[value] || value }))
    .sort((a, b) => a.label.localeCompare(b.label, 'it') || a.value.localeCompare(b.value, 'it'));

const listOptions = (options: Array<{ value: string; label: string }>): NonNullable<ColData['lista']> => ({
  options, valueExp: 'value', displayExp: 'label', multiple: false, remote: false, parent: null,
});

/** All filtering controls belong to DataGrid Core. The provider translates their
 * normalized filter fields to the existing paged products API.
 */
export const buildReplacementPickerColumns = (
  subcategories: readonly string[],
  colors: ReadonlyArray<{ id: string; value: string }>,
  categories: readonly string[] = [],
  categoryLabels: ReadonlyMap<string, string> = new Map(),
  subcategoryLabels: ReadonlyMap<string, string> = new Map(),
  fixedCategory?: string,
  inline = false,
): Colonne[] => [{
  itemType: 'group', groupDataField: '', data: [
    { ...column('imagePreview', 'Immagine', 84, 'campoImg'), search: false },
    { ...column('name', 'Nome', 270), allowFiltering: true },
    {
      ...column('category', 'Categoria', 175, 'campoLista'),
      allowFiltering: categories.length > 0,
      lista: listOptions(taxonomyOptions(fixedCategory ? [fixedCategory] : categories, categoryLabels, categoryFallbackLabels)),
    },
    {
      ...column('styleLabel', 'Stile', 170, 'campoLista'),
      allowFiltering: true,
      lista: listOptions(PICKER_STYLE_OPTIONS.map(option => ({ ...option }))),
    },
    {
      ...column('subcategory', 'Sottocategoria', 175, 'campoLista'),
      allowFiltering: true,
      lista: listOptions(taxonomyOptions(subcategories, subcategoryLabels)),
    },
    ...(inline ? [
      { ...column('seasonLabel', 'Stagione', 150, 'campoLista'), allowFiltering: true,
        lista: listOptions(PICKER_SEASON_OPTIONS.map(option => ({ ...option }))) },
      { ...column('priceLabel', 'Prezzo', 135, 'campoLista'), allowFiltering: true,
        lista: listOptions(PICKER_PRICE_OPTIONS) },
    ] : []),
    {
      ...column('normalizedColor', 'Colore', 135, 'campoLista'),
      allowFiltering: true,
      lista: listOptions(colors.map(color => ({ value: color.id, label: color.value }))),
    },
  ],
}];

@Component({
  selector: 'app-outfit-replacement-picker',
  standalone: true,
  imports: [CommonModule, DataGridComponent],
  template: `
    <section class="outfit-product-picker" [attr.aria-label]="inline ? 'Scegli capi di partenza' : 'Seleziona un prodotto sostitutivo'">
      <div class="outfit-product-picker__category">
        <label *ngIf="!itemData.allCategories && itemData.allowedCategories?.length; else fixedCategory" for="outfit-replacement-category">
          Categoria
          <select id="outfit-replacement-category" class="form-select form-select-sm"
            [value]="selectedCategory" (change)="changeCategory($any($event.target).value)">
            <option *ngFor="let category of categoryOptions" [value]="category">{{ categoryDisplayName(category) }}</option>
          </select>
        </label>
        <ng-template #fixedCategory>
          <span *ngIf="!itemData.allCategories">Categoria: <strong>{{ categoryDisplayName(selectedCategory) }}</strong></span>
          <span *ngIf="itemData.allCategories">Tutte le categorie</span>
        </ng-template>
        <span>Genere: <strong>{{ itemData.gender === 'D' ? 'Donna' : 'Uomo' }}</strong></span>
        <span>I prodotti devono essere attivi e visibili nell'app.</span>
      </div>
      <p *ngIf="!itemData.allCategories && itemData.allowedCategories?.length" class="small text-muted">
        Mostro solo categorie compatibili con il ruolo {{ roleLabel(itemData.role ?? '') }}.
        Il cambio azzera sottocategoria, nome, stile, colore e paginazione.
      </p>
      <p *ngIf="loading" role="status">Caricamento filtri…</p>
      <p *ngIf="error" class="text-danger" role="alert">{{ error }}</p>
      <p *ngIf="filterWarning" class="small text-muted" role="status">{{ filterWarning }}</p>
      <!-- ngFor destroys the old Core grid when the category changes, clearing
           its remote filters, selected row, cursor and pagination. -->
      <ng-container *ngFor="let activeCategory of [selectedCategory]">
      <app-data-grid *ngIf="!loading && provider"
        #grid
        [idTable]="(inline ? 'outfit-generator-grid-' + itemData.gender : 'outfit-replacement-picker-grid-') + activeCategory"
        [colonne]="columns"
        [dataProvider]="provider"
        [remoteOperation]="true"
        [selectionRowMode]="'single'"
        [isEditable]="false"
        [isEditableNewRow]="false"
        [isEditableEditRow]="false"
        [isEditableDeleteRow]="false"
        [showToolbarTop]="true"
        [showToolbarBottom]="false"
        [showFilter]="true"
        [isSearchable]="false"
        [tableHeight]="inline ? 420 : 480"
        (emittendSelectionRow)="selectRow($event)">
      </app-data-grid>
      </ng-container>
      <div *ngIf="grid as list" class="outfit-product-picker__paging" aria-live="polite">
        <span>{{ list.rowsData().length }} prodotti caricati</span>
        <button *ngIf="list.remoteHasMore" type="button" class="btn btn-sm btn-outline-primary"
          [disabled]="list.isLoading" (click)="loadMore()">
          {{ list.isLoading ? 'Caricamento...' : 'Carica altri prodotti' }}
        </button>
        <span *ngIf="!list.remoteHasMore && list.rowsData().length">Fine risultati</span>
      </div>
      <p *ngIf="inline" class="small text-muted">Clicca una riga per aggiungere il capo. I filtri agiscono sul catalogo; con prezzo massimo vengono mostrate le offerte in euro.</p>
      <p *ngIf="!inline" class="small text-muted">Usa il filtro Nome e i menu nelle intestazioni della griglia per cercare nel catalogo. Clicca una riga per scegliere il nuovo prodotto. La sostituzione viene salvata soltanto quando confermi le modifiche.</p>
      <button *ngIf="!inline" type="button" class="btn btn-outline-secondary" (click)="result.emit({ name: 'cancelled' })">Annulla</button>
    </section>
  `,
  styles: [`
    :host { display: block; min-width: 0; }
    .outfit-product-picker { display: grid; gap: .75rem; padding: .6rem; min-width: 0; }
    .outfit-product-picker p { margin: 0; }
    .outfit-product-picker > button { justify-self: start; }
    .outfit-product-picker__category {
      display: flex; flex-wrap: wrap; align-items: center; gap: .5rem 1rem;
      font-size: .8rem; color: var(--bs-secondary-color, #6c757d);
    }
    .outfit-product-picker__category label { display: flex; align-items: center; gap: .5rem; }
    .outfit-product-picker__category select { width: auto; min-width: 180px; }
    .outfit-product-picker__paging {
      display: flex; flex-wrap: wrap; align-items: center;
      justify-content: space-between; gap: .5rem;
      font-size: .8rem; color: var(--bs-secondary-color, #6c757d);
    }
  `],
})
export class OutfitReplacementPickerComponent implements OnInit {
  private readonly catalog = inject(AffiliateCatalogService);
  @Input() inline = false;
  @Input() itemData: OutfitReplacementPickerContext = { category: '', gender: 'D', productIdsInOutfit: [] };
  @Output() result = new EventEmitter<OutfitReplacementPickerResult>();
  grid?: DataGridComponent<OutfitReplacementRow>;
  @ViewChild(DataGridComponent)
  set pickerGrid(grid: DataGridComponent<OutfitReplacementRow> | undefined) {
    this.grid = grid;
    if (grid && this.provider) {
      grid.pageSize = 30;
      queueMicrotask(() => {
        if (this.grid === grid) void grid.renderGrid();
      });
    }
  }

  columns: Colonne[] = [];
  selectedCategory = '';
  categoryOptions: string[] = [];
  filterWarning = '';
  readonly styles = PICKER_STYLE_OPTIONS;
  readonly roleLabel = outfitRoleLabel;
  private filterLoadId = 0;

  private categoryLabels = new Map<string, string>();

  categoryDisplayName(category: string): string {
    return this.categoryLabels.get(category) || categoryFallbackLabels[category] || category;
  }
  provider?: GridDataProvider<OutfitReplacementRow>;
  loading = true;
  error = '';

  ngOnInit(): void {
    this.selectedCategory = this.itemData.category ?? '';
    this.categoryOptions = [...new Set([
      ...(this.itemData.category ? [this.itemData.category] : []),
      ...(this.itemData.allowedCategories ?? []),
    ])].sort((a, b) => a.localeCompare(b));
    if ((!this.itemData.allCategories && !this.itemData.category) || !['D', 'U'].includes(this.itemData.gender)) {
      this.error = 'Categoria o genere del capo originale non validi.';
      this.loading = false;
      return;
    }
    this.loadCategoryFilters();
  }

  private loadCategoryFilters(): void {
    const category = this.selectedCategory;
    const loadId = ++this.filterLoadId;
    this.loading = true;
    this.provider = undefined; // destroys the previous Core grid and its filters
    this.filterWarning = '';

    // Resolve the curated names separately from the affiliate IDs. Keep the IDs
    // as option values because the remote product API and outfit roles use them.
    const readTaxonomy = (parent?: string) => this.catalog.getCurationCategories(parent).pipe(
      timeout({ first: 6000 }),
      catchError(() => of([] as PickerTaxonomyItem[])),
    );
    const roots$ = readTaxonomy();
    const taxonomy$ = this.itemData.allCategories
      ? roots$.pipe(switchMap(roots => {
          const ids = [...new Set(roots.map(root => root.id).filter(Boolean))];
          return ids.length
            ? forkJoin(ids.map(id => readTaxonomy(id))).pipe(
                map(groups => ({ roots, subcategories: groups.flat() })),
              )
            : of({ roots, subcategories: [] as PickerTaxonomyItem[] });
        }))
      : forkJoin({ roots: roots$, subcategories: readTaxonomy(category) });

    forkJoin({
      taxonomy: taxonomy$,
      subcategories: this.catalog.getProductSubcategories(this.itemData.allCategories ? undefined : category).pipe(
        timeout({ first: 6000 }),
        catchError(() => of(null)),
      ),
      categories: this.itemData.allCategories ? this.catalog.getProductCategories().pipe(
        timeout({ first: 6000 }),
        catchError(() => {
          if (loadId === this.filterLoadId) this.filterWarning = 'Categorie non disponibili. Puoi cercare per nome.';
          return of([] as string[]);
        }),
      ) : of([] as string[]),
      colors: this.catalog.getOutfitColors().pipe(
        timeout({ first: 6000 }),
        catchError(() => {
          if (loadId === this.filterLoadId) {
            this.filterWarning = this.filterWarning
              ? this.filterWarning + ' Colori non disponibili.'
              : 'Filtro colori non disponibile. Puoi cercare per nome.';
          }
          return of([] as Array<{ id: string; value: string }>);
        }),
      ),
    }).subscribe({
      next: ({ taxonomy, subcategories, colors, categories }) => {
        if (loadId !== this.filterLoadId) return;
        this.categoryLabels = taxonomyLabels(taxonomy.roots);
        const subcategoryLabels = taxonomyLabels(taxonomy.subcategories);
        if (subcategories === null && !taxonomy.subcategories.length) {
          this.filterWarning = [this.filterWarning, 'Sottocategorie non disponibili. Puoi cercare per nome.']
            .filter(Boolean).join(' ');
        }
        const validSubcategories = [...new Set(
          (Array.isArray(subcategories) ? subcategories : taxonomy.subcategories.map(item => item.id))
            .filter((value): value is string => typeof value === 'string' && !!value.trim()),
        )].sort((a, b) => a.localeCompare(b));
        const validColors = (Array.isArray(colors) ? colors : [])
          .filter(item => item && item.id && item.value)
          .sort((a, b) => a.value.localeCompare(b.value));
        this.columns = buildReplacementPickerColumns(validSubcategories, validColors,
          [...new Set(categories)], this.categoryLabels, subcategoryLabels,
          this.itemData.allCategories ? undefined : category, this.inline);
        this.provider = { load: (request) => this.loadPage(request) };
        this.loading = false;
      },
      error: () => {
        if (loadId !== this.filterLoadId) return;
        this.columns = buildReplacementPickerColumns([], [], [], new Map(), new Map(), undefined, this.inline);
        this.provider = { load: (request) => this.loadPage(request) };
        this.filterWarning = 'Filtri non disponibili. Puoi cercare per nome.';
        this.loading = false;
      },
    });
  }

  changeCategory(category: string): void {
    if (!this.itemData.allowedCategories?.length || !this.categoryOptions.includes(category) ||
        category === this.selectedCategory) return;
    this.selectedCategory = category;
    this.error = '';
    this.loadCategoryFilters();
  }

  /** Explicit pagination also works when excluded in-use products leave a partial page. */
  async loadMore(): Promise<void> {
    const grid = this.grid;
    if (!grid || !grid.remoteHasMore || grid.isLoading) return;
    this.error = '';
    const loaded = await grid.loadNextRemotePage();
    if (!loaded) this.error = 'Impossibile caricare altri prodotti. Riprova.';
  }

  async loadPage(request: GridLoadRequest): Promise<{ items: OutfitReplacementRow[]; continuation?: string; hasMore: boolean }> {
    if (request.sort?.length) {
      throw new Error('L ordinamento remoto non è disponibile per il catalogo prodotti.');
    }

    const permittedFilters: Record<string, string> = {
      name: 'contains', category: 'eq', styleLabel: 'eq',
      subcategory: 'eq', normalizedColor: 'eq',
      ...(this.inline ? { seasonLabel: 'eq', priceLabel: 'eq' } : {}),
    };
    const filters = request.filters ?? [];
    if (filters.some(filter => permittedFilters[filter.field] !== filter.operator ||
      typeof filter.value !== 'string' ||
      (!this.itemData.allCategories && filter.field === 'category'))) {
      throw new Error('Filtro della griglia non supportato dal catalogo prodotti.');
    }
    const filterValue = (field: string): string | undefined => {
      const value = filters.find(filter => filter.field === field)?.value;
      return typeof value === 'string' ? value.trim() || undefined : undefined;
    };

    // Gender and any replacement role are immutable. Generator mode filters category in the grid.
    const nameFilter = filterValue('name');
    const globalQuery = request.search?.value?.trim();
    if (nameFilter && globalQuery && nameFilter !== globalQuery) {
      throw new Error('Usa il filtro Nome oppure la ricerca generale, non entrambi.');
    }
    const query = nameFilter ?? globalQuery;
    const season = PICKER_SEASON_OPTIONS.find(option => option.value === filterValue('seasonLabel'))?.value;
    const maxPrice = PICKER_PRICE_OPTIONS.find(option => option.value === filterValue('priceLabel'))?.value;
    if ((filterValue('seasonLabel') && !season) || (filterValue('priceLabel') && !maxPrice)) {
      throw new Error('Filtro stagione o prezzo non valido.');
    }
    const page = await firstValueFrom(this.catalog.getProducts({
      limit: request.pageSize,
      ...(typeof request.continuation === 'string' ? { cursor: request.continuation } : {}),
      ...(query ? { q: query } : {}),
      ...(this.itemData.allCategories
        ? (filterValue('category') ? { category: filterValue('category') } : {})
        : { category: this.selectedCategory }),
      gender: this.itemData.gender,
      visibleInApp: true,
      activeOnly: true,
      ...(this.inline ? { includePrice: true } : {}),
      ...(season ? { season } : {}),
      ...(maxPrice ? { maxPrice: Number(maxPrice) } : {}),
      ...(filterValue('subcategory') ? { subcategory: filterValue('subcategory') } : {}),
      ...(filterValue('styleLabel') ? { style: filterValue('styleLabel') } : {}),
      ...(filterValue('normalizedColor') ? { color: filterValue('normalizedColor') } : {}),
    }));
    const used = new Set(this.itemData.productIdsInOutfit);
    const items = page.data
      .filter(product => !used.has(product.id) &&
        (this.itemData.allCategories || product.category === this.selectedCategory) &&
        (this.itemData.allCategories || !this.itemData.role || isAllowedOutfitRoleProduct(
          this.itemData.role, product.category, product.subcategory ?? '',
        )))
      .map(product => ({
        ...product,
        genderLabel: product.genderTargets.map(code => code === 'D' ? 'Donna' : code === 'U' ? 'Uomo' : code).join(', '),
        styleLabel: product.fashionProfile?.styleAffinities?.map(code =>
          PICKER_STYLE_OPTIONS.find(option => option.value === code)?.label ?? code).join(', ') || '—',
        ...(this.inline ? {
          seasonLabel: PICKER_SEASON_OPTIONS.filter(option => product.fashionProfile?.seasons?.includes(option.value))
            .map(option => option.label).join(', ') || '—',
          priceLabel: product.offerPrice && Number.isFinite(product.offerPrice.amount)
            ? product.offerPrice.amount.toLocaleString('it-IT', { minimumFractionDigits: 2, maximumFractionDigits: 2 })
              + ' ' + (product.offerPrice.currency === 'EUR' ? '€' : product.offerPrice.currency)
            : '—',
        } : {}),
        imagePreview: product.images?.find(image => typeof image === 'string' &&
          /^https:\/\//i.test(image.trim())) || '',
      }));
    return { items, hasMore: page.pagination.hasMore, continuation: page.pagination.nextCursor ?? undefined };
  }

  selectRow(event: { name?: string; data?: OutfitReplacementRow }): void {
    if (event.name !== 'onRowSelectionChange' || !event.data) return;
    const product = event.data;
    const valid = product.active === true && product.enabledForApp !== false &&
      (this.itemData.allCategories || product.category === this.selectedCategory) &&
      (this.itemData.allCategories || !this.itemData.role || isAllowedOutfitRoleProduct(
        this.itemData.role, product.category, product.subcategory ?? '',
      )) &&
      product.genderTargets.includes(this.itemData.gender) &&
      !this.itemData.productIdsInOutfit.includes(product.id);
    if (!valid) {
      this.error = 'Questo prodotto non è disponibile o non è compatibile con la selezione.';
      return;
    }
    this.result.emit({ name: 'selected', product });
  }
}


