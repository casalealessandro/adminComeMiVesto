import { CommonModule } from '@angular/common';
import { Component, EventEmitter, HostListener, OnDestroy, OnInit, Input, Output, ViewChild, inject } from '@angular/core';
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
    <section class="outfit-product-picker" [class.outfit-product-picker--mobile]="mobile" [class.outfit-product-picker--popup]="!inline" [attr.aria-label]="inline ? 'Scegli capi di partenza' : 'Seleziona un prodotto sostitutivo'">
      <div *ngIf="!mobile || !inline" class="outfit-product-picker__category">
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
        <span *ngIf="!mobile">I prodotti devono essere attivi e visibili nell'app.</span>
      </div>
      <p *ngIf="!itemData.allCategories && itemData.allowedCategories?.length" class="small text-muted">
        Mostro solo categorie compatibili con il ruolo {{ roleLabel(itemData.role ?? '') }}.
        <ng-container *ngIf="!mobile">Il cambio azzera sottocategoria, nome, stile, colore e paginazione.</ng-container>
      </p>
      <p *ngIf="loading" role="status">Caricamento filtri…</p>
      <p *ngIf="error" class="text-danger" role="alert">{{ error }}</p>
      <p *ngIf="filterWarning" class="small text-muted" role="status">{{ filterWarning }}</p>
      <ng-container *ngIf="cardLayout && !loading && provider">
        <p *ngIf="!inline" class="small text-muted">Scegli un prodotto per modificare la bozza. Le modifiche verranno salvate alla conferma.</p>
        <div class="picker-mobile__toolbar">
          <input #searchInput type="search" class="form-control" placeholder="Cerca un capo" aria-label="Cerca un capo"
            [value]="mobileSearch" (input)="mobileSearch = searchInput.value"
            (keydown.enter)="$event.preventDefault(); searchMobile()">
          <button type="button" class="btn btn-outline-primary" (click)="searchMobile()">Cerca</button>
          <button *ngIf="mobile" type="button" class="btn btn-outline-secondary" (click)="openMobileFilters(filterDialog)">
            <span class="mdi mdi-filter-outline" aria-hidden="true"></span> Filtri{{ mobileFilterCount ? ' (' + mobileFilterCount + ')' : '' }}
          </button>
        </div>
        <dialog #filterDialog class="picker-mobile__dialog" aria-labelledby="picker-filter-title">
          <div class="picker-mobile__dialog-heading">
            <strong id="picker-filter-title">Filtri catalogo</strong>
            <button type="button" class="btn btn-sm btn-outline-secondary" (click)="filterDialog.close()">Chiudi</button>
          </div>
          <label *ngFor="let field of mobileFilterFields">
            {{ field.label }}
            <select class="form-select" [value]="mobileDraftFilters[field.key] || ''"
              (change)="mobileDraftFilters[field.key] = $any($event.target).value">
              <option value="">Tutti</option>
              <option *ngFor="let option of mobileOptions(field.key)" [value]="option.value">{{ option.label }}</option>
            </select>
          </label>
          <div class="picker-mobile__dialog-actions">
            <button type="button" class="btn btn-outline-secondary" (click)="mobileDraftFilters = {}">Azzera</button>
            <button type="button" class="btn btn-primary" (click)="applyMobileFilters(filterDialog)">Applica filtri</button>
          </div>
        </dialog>
        <div *ngIf="mobile && mobileFilterCount" class="picker-mobile__chips">
          <ng-container *ngFor="let field of mobileFilterFields">
            <button *ngIf="mobileFilters[field.key]" type="button" class="btn btn-sm btn-outline-secondary"
              (click)="clearMobileFilter(field.key)" [attr.aria-label]="'Rimuovi filtro ' + field.label">
              {{ mobileFilterLabel(field.key) }} ×
            </button>
          </ng-container>
        </div>
        <div class="picker-catalog__body" [class.picker-catalog__body--desktop]="!mobile && !inline">
          <aside *ngIf="!mobile && !inline" class="picker-desktop__filters" aria-label="Filtri catalogo">
            <div class="picker-desktop__filters-heading">
              <strong>Filtri{{ mobileFilterCount ? ' (' + mobileFilterCount + ')' : '' }}</strong>
              <button type="button" class="btn btn-sm btn-outline-secondary" (click)="resetCatalogFilters()">Azzera</button>
            </div>
            <label *ngFor="let field of mobileFilterFields">
              {{ field.label }}
              <select class="form-select form-select-sm" [value]="mobileFilters[field.key] || ''"
                (change)="setCatalogFilter(field.key, $any($event.target).value)" [disabled]="!mobileOptions(field.key).length">
                <option value="">Tutti</option>
                <option *ngFor="let option of mobileOptions(field.key)" [value]="option.value">{{ option.label }}</option>
              </select>
            </label>
          </aside>
          <div class="picker-catalog__results">
        <div class="picker-mobile__cards" aria-label="Prodotti del catalogo" [attr.aria-busy]="mobileLoading">
          <button *ngFor="let row of mobileRows" type="button" class="picker-mobile__card"
            [class.picker-mobile__card--selected]="inline && selectedProductIds.includes(row.id)"
            [attr.aria-pressed]="inline ? selectedProductIds.includes(row.id) : null" (click)="toggleMobileRow(row)">
            <span class="picker-mobile__image">
              <span class="small text-muted" aria-hidden="true">Immagine non disponibile</span>
              <img *ngIf="row.imagePreview" [src]="row.imagePreview" alt="" loading="lazy"
                (error)="hideBrokenImage($event)">
            </span>
            <span class="picker-mobile__name">{{ row.name }}</span>
            <span class="small text-muted">{{ categoryDisplayName(row.category) }}<ng-container *ngIf="!mobile && !inline && row.subcategory"> · {{ subcategoryDisplayName(row.subcategory) }}</ng-container></span>
            <span class="small text-muted" *ngIf="row.styleLabel !== '—'">{{ row.styleLabel }}</span>
            <span class="small text-muted" *ngIf="row.seasonLabel && row.seasonLabel !== '—'">{{ row.seasonLabel }}</span>
            <strong>{{ row.priceLabel === '—' ? 'Prezzo non disponibile' : row.priceLabel }}</strong>
            <span class="btn btn-sm" [class.btn-primary]="inline && selectedProductIds.includes(row.id)"
              [class.btn-outline-primary]="!inline || !selectedProductIds.includes(row.id)">
              {{ !inline ? 'Scegli prodotto' : (selectedProductIds.includes(row.id) ? '✓ Selezionato' : '+ Aggiungi') }}
            </span>
          </button>
        </div>
        <p *ngIf="mobileError" class="text-danger" role="alert">{{ mobileError }}</p>
        <div class="outfit-product-picker__paging" aria-live="polite">
          <span>{{ mobileLoading ? 'Caricamento…' : mobileRows.length + ' prodotti caricati' }}</span>
          <button *ngIf="mobileHasMore || mobileError" type="button" class="btn btn-sm btn-outline-primary"
            [disabled]="mobileLoading" (click)="loadMobilePage(mobileHasMore)">{{ mobileError ? 'Riprova' : 'Carica altri prodotti' }}</button>
        </div>
        <p *ngIf="!mobileLoading && !mobileError && !mobileRows.length && !mobileHasMore" class="small text-muted">Nessun prodotto trovato. Modifica i filtri.</p>
          </div>
        </div>
      </ng-container>
      <!-- ngFor destroys the old Core grid when the category changes, clearing
           its remote filters, selected row, cursor and pagination. -->
      <ng-container *ngFor="let activeCategory of [selectedCategory]">
      <app-data-grid *ngIf="!cardLayout && !loading && provider"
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
      <p *ngIf="inline && !mobile" class="small text-muted">Clicca una riga per aggiungere il capo. I filtri agiscono sul catalogo; con prezzo massimo vengono mostrate le offerte in euro.</p>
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
    .picker-mobile__toolbar { display: flex; flex-wrap: wrap; gap: .4rem; }
    .picker-mobile__toolbar input { flex: 1 1 8rem; min-width: 0; width: auto; font-size: 1rem; }
    .picker-mobile__toolbar button { flex-shrink: 0; }
    .picker-mobile__chips { display: flex; flex-wrap: wrap; gap: .35rem; }
    .picker-mobile__cards { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: .5rem; }
    .picker-mobile__card {
      display: flex; flex-direction: column; gap: .3rem; padding: .5rem; text-align: left;
      min-width: 0; border: 1px solid var(--bs-border-color, #dee2e6); border-radius: .55rem;
      background: var(--bs-body-bg, #fff); color: var(--bs-body-color, #212529); overflow-wrap: anywhere;
      font: inherit; font-size: .82rem;
    }
    .picker-mobile__card--selected { border-color: var(--bs-primary, #0d6efd); }
    .picker-mobile__card .btn { margin-top: auto; width: 100%; }
    /* Reserve a stable image box. Absolute positioning prevents intrinsic image
       dimensions from enlarging a grid track and clipping portrait photos. */
    .picker-mobile__image {
      position: relative; display: block; flex: 0 0 auto; aspect-ratio: 1; width: 100%; min-width: 0;
      overflow: hidden; background: var(--bs-tertiary-bg, #f8f9fa); border-radius: .35rem;
    }
    .picker-mobile__image > span {
      position: absolute; inset: 0; display: grid; place-items: center; text-align: center; padding: .4rem;
    }
    .picker-mobile__image > img {
      position: absolute; inset: 0; display: block; box-sizing: border-box;
      width: 100%; height: 100%; max-width: 100%; max-height: 100%;
      object-fit: contain; object-position: center;
      background: var(--bs-tertiary-bg, #f8f9fa);
    }
    .picker-mobile__name { font-weight: 600; }
    .picker-mobile__dialog {
      position: fixed; inset: auto 0 0; margin: 0; width: 100%; max-width: 100%; max-height: 85dvh;
      padding: 1rem 1rem calc(1rem + env(safe-area-inset-bottom, 0px)); overflow-y: auto;
      border: 1px solid var(--bs-border-color, #dee2e6); border-radius: .9rem .9rem 0 0;
      background: var(--bs-body-bg, #fff); color: var(--bs-body-color, #212529);
    }
    .picker-mobile__dialog::backdrop { background: rgba(0,0,0,.4); }
    .picker-mobile__dialog label { display: grid; gap: .25rem; margin-bottom: .65rem; }
    .picker-mobile__dialog select { min-width: 0; font-size: 1rem; }
    .picker-mobile__dialog-heading, .picker-mobile__dialog-actions { display: flex; justify-content: space-between; gap: .5rem; align-items: center; margin-bottom: .75rem; }
    .picker-mobile__dialog-actions { margin-bottom: 0; }
    .picker-catalog__body, .picker-catalog__results { min-width: 0; }
    .picker-catalog__body--desktop {
      display: grid; grid-template-columns: 12rem minmax(0, 1fr); gap: .85rem; align-items: start;
    }
    .picker-desktop__filters {
      display: grid; gap: .65rem; padding: .75rem; min-width: 0;
      border: 1px solid var(--bs-border-color, #dee2e6); border-radius: .55rem;
      background: var(--bs-body-bg, #fff);
      max-height: min(57dvh, 580px); overflow-y: auto;
    }
    .picker-desktop__filters-heading { display: flex; justify-content: space-between; align-items: center; gap: .35rem; }
    .picker-desktop__filters label { display: grid; gap: .2rem; min-width: 0; font-size: .8rem; }
    .picker-desktop__filters select { width: 100%; min-width: 0; }
    .picker-catalog__body--desktop .picker-catalog__results { display: grid; gap: .65rem; }
    .picker-catalog__body--desktop .picker-mobile__cards {
      grid-template-columns: repeat(auto-fill, minmax(min(100%, 180px), 1fr)); gap: .65rem;
      max-height: min(57dvh, 580px); overflow: auto; padding: .15rem .3rem .35rem .15rem;
      scrollbar-gutter: stable; align-items: stretch;
    }
    .picker-catalog__body--desktop .picker-mobile__image { aspect-ratio: 4 / 5; }
    .picker-catalog__body--desktop .picker-mobile__card { padding: .65rem; }
    .picker-catalog__body--desktop .picker-mobile__card:hover,
    .picker-catalog__body--desktop .picker-mobile__card:focus-visible {
      border-color: var(--bs-primary, #0d6efd);
    }
    @media (max-width: 767.98px) {
      .outfit-product-picker--mobile { padding: 0; }
      .outfit-product-picker--mobile.outfit-product-picker--popup { padding: .65rem; }
      .outfit-product-picker--mobile .outfit-product-picker__category { gap: .4rem .65rem; }
      .outfit-product-picker--mobile .outfit-product-picker__category label { flex-wrap: wrap; min-width: 0; }
      .outfit-product-picker--mobile .outfit-product-picker__category select { width: 100%; min-width: 0; font-size: 1rem; }
    }
  `],
})
export class OutfitReplacementPickerComponent implements OnInit, OnDestroy {
  private readonly catalog = inject(AffiliateCatalogService);
  @Input() inline = false;
  @Input() itemData: OutfitReplacementPickerContext = { category: '', gender: 'D', productIdsInOutfit: [] };
  @Input() selectedProductIds: readonly string[] = [];
  @Output() removeSelected = new EventEmitter<string>();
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
  private subcategoryLabels = new Map<string, string>();

  categoryDisplayName(category: string): string {
    return this.categoryLabels.get(category) || categoryFallbackLabels[category] || category;
  }
  subcategoryDisplayName(subcategory: string): string {
    return this.subcategoryLabels.get(subcategory) || subcategory;
  }
  provider?: GridDataProvider<OutfitReplacementRow>;
  loading = true;
  error = '';

  mobile = false;
  /** The popup always uses the visual catalog; only the inline desktop editor keeps Core DataGrid. */
  get cardLayout(): boolean { return this.mobile || !this.inline; }
  mobileRows: OutfitReplacementRow[] = [];
  mobileSearch = '';
  mobileFilters: Record<string, string> = {};
  mobileDraftFilters: Record<string, string> = {};
  mobileLoading = false;
  mobileHasMore = false;
  mobileError = '';
  private mobileCursor?: string;
  private mobileLoadId = 0;
  private appliedMobileSearch = '';
  private readonly allMobileFilterFields = [
    { key: 'category', label: 'Categoria' }, { key: 'subcategory', label: 'Sottocategoria' },
    { key: 'styleLabel', label: 'Stile' }, { key: 'seasonLabel', label: 'Stagione' },
    { key: 'priceLabel', label: 'Prezzo massimo' }, { key: 'normalizedColor', label: 'Colore' },
  ];

  get mobileFilterFields(): { key: string; label: string }[] {
    return this.allMobileFilterFields.filter(field => field.key !== 'category' || this.itemData.allCategories);
  }

  @HostListener('window:resize')
  syncMobileLayout(): void {
    const mobile = typeof window !== 'undefined' && window.matchMedia('(max-width: 767.98px)').matches;
    if (mobile === this.mobile) return;
    const wasCardLayout = this.cardLayout;
    this.mobile = mobile;
    if (wasCardLayout === this.cardLayout) return;
    ++this.mobileLoadId;
    this.mobileLoading = false;
    if (this.cardLayout && this.provider) void this.loadMobilePage(false);
  }

  ngOnDestroy(): void {
    ++this.filterLoadId;
    ++this.mobileLoadId;
  }

  get mobileFilterCount(): number {
    return Object.values(this.mobileFilters).filter(Boolean).length;
  }

  mobileOptions(field: string): Array<{ value: string; label: string }> {
    // Price and season are available in the visual catalog without changing Core DataGrid columns.
    if (field === 'priceLabel') return PICKER_PRICE_OPTIONS;
    if (field === 'seasonLabel') return PICKER_SEASON_OPTIONS.map(option => ({ ...option }));
    const column = this.columns.flatMap(group => group.data ?? []).find(item => item.dataField === field);
    return (column?.lista?.options ?? []) as Array<{ value: string; label: string }>;
  }

  mobileFilterLabel(field: string): string {
    return this.mobileOptions(field).find(option => option.value === this.mobileFilters[field])?.label ?? this.mobileFilters[field];
  }

  openMobileFilters(dialog: HTMLDialogElement): void {
    this.mobileDraftFilters = { ...this.mobileFilters };
    dialog.showModal();
  }

  applyMobileFilters(dialog: HTMLDialogElement): void {
    this.mobileFilters = { ...this.mobileDraftFilters };
    dialog.close();
    void this.loadMobilePage(false);
  }

  clearMobileFilter(field: string): void {
    this.setCatalogFilter(field, '');
  }

  setCatalogFilter(field: string, value: string): void {
    if (!this.mobileFilterFields.some(option => option.key === field)) return;
    if (value === (this.mobileFilters[field] || '')) return;
    if (value) this.mobileFilters[field] = value;
    else delete this.mobileFilters[field];
    if (field === 'category') delete this.mobileFilters['subcategory'];
    void this.loadMobilePage(false);
  }

  resetCatalogFilters(): void {
    this.mobileFilters = {};
    this.mobileDraftFilters = {};
    this.mobileSearch = '';
    this.appliedMobileSearch = '';
    void this.loadMobilePage(false);
  }

  searchMobile(): void {
    this.appliedMobileSearch = this.mobileSearch.trim();
    void this.loadMobilePage(false);
  }

  async loadMobilePage(append: boolean): Promise<void> {
    if (!this.provider || (append && (this.mobileLoading || !this.mobileHasMore))) return;
    const id = ++this.mobileLoadId;
    if (!append) {
      this.mobileRows = [];
      this.mobileCursor = undefined;
      this.mobileHasMore = false;
    }
    this.mobileLoading = true;
    this.mobileError = '';
    try {
      const filters: NonNullable<GridLoadRequest['filters']> = Object.entries(this.mobileFilters)
        .filter(([, value]) => !!value).map(([field, value]) => ({ field, operator: 'eq', value }));
      if (this.appliedMobileSearch) filters.push({ field: 'name', operator: 'contains', value: this.appliedMobileSearch });
      const page = await this.loadPage({ pageSize: 30, filters, continuation: this.mobileCursor });
      if (id !== this.mobileLoadId) return;
      const seen = new Set(this.mobileRows.map(row => row.id));
      this.mobileRows = [...this.mobileRows, ...page.items.filter(row => !seen.has(row.id))];
      this.mobileHasMore = page.hasMore && !!page.continuation;
      this.mobileCursor = page.continuation;
    } catch {
      if (id === this.mobileLoadId) this.mobileError = 'Impossibile caricare i prodotti. Riprova.';
    } finally {
      if (id === this.mobileLoadId) this.mobileLoading = false;
    }
  }

  toggleMobileRow(row: OutfitReplacementRow): void {
    if (this.inline && this.selectedProductIds.includes(row.id)) this.removeSelected.emit(row.id);
    else this.selectRow({ name: 'onRowSelectionChange', data: row });
  }

  hideBrokenImage(event: Event): void {
    const image = event.target as HTMLImageElement;
    image.hidden = true;
    image.style.display = 'none';
  }

  ngOnInit(): void {
    this.syncMobileLayout();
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
    ++this.mobileLoadId;
    this.mobileLoading = false;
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
        this.subcategoryLabels = taxonomyLabels(taxonomy.subcategories);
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
          [...new Set(categories)], this.categoryLabels, this.subcategoryLabels,
          this.itemData.allCategories ? undefined : category, this.inline);
        this.provider = { load: (request) => this.loadPage(request) };
        this.loading = false;
        if (this.cardLayout) void this.loadMobilePage(false);
      },
      error: () => {
        if (loadId !== this.filterLoadId) return;
        this.columns = buildReplacementPickerColumns([], [], [], new Map(), new Map(), undefined, this.inline);
        this.provider = { load: (request) => this.loadPage(request) };
        this.filterWarning = 'Filtri non disponibili. Puoi cercare per nome.';
        this.loading = false;
        if (this.cardLayout) void this.loadMobilePage(false);
      },
    });
  }

  changeCategory(category: string): void {
    if (!this.itemData.allowedCategories?.length || !this.categoryOptions.includes(category) ||
        category === this.selectedCategory) return;
    this.selectedCategory = category;
    this.error = '';
    this.mobileSearch = '';
    this.appliedMobileSearch = '';
    this.mobileFilters = {};
    this.mobileDraftFilters = {};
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
      seasonLabel: 'eq', priceLabel: 'eq',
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
      includePrice: true,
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
        seasonLabel: PICKER_SEASON_OPTIONS.filter(option => product.fashionProfile?.seasons?.includes(option.value))
          .map(option => option.label).join(', ') || '—',
        priceLabel: product.offerPrice && Number.isFinite(product.offerPrice.amount)
          ? product.offerPrice.amount.toLocaleString('it-IT', { minimumFractionDigits: 2, maximumFractionDigits: 2 })
            + ' ' + (product.offerPrice.currency === 'EUR' ? '€' : product.offerPrice.currency)
          : '—',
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


