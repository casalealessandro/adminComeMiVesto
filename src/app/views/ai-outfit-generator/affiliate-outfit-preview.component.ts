import { CommonModule } from '@angular/common';
import { Component, OnInit, inject } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { finalize } from 'rxjs';
import {
  AiOutfitDraft,
  AiOutfitPreviewOccasion,
  AiOutfitPreviewOutfit,
  AiOutfitPreviewProduct,
  AiOutfitPreviewRequest,
  AiOutfitPreviewResult,
  AiOutfitPreviewSeason,
  AiOutfitPreviewStyle,
  AiOutfitPreviewGender,
} from '../affiliate-catalog/models/affiliate-catalog-api.models';
import { AiOutfitPublishRequest } from '../affiliate-catalog/models/ai-outfit-publish.models';
import { AffiliateFeed, CatalogProduct } from '../affiliate-catalog/models/affiliate-catalog.models';
import { OutfitReplacementPickerComponent, OutfitReplacementPickerResult } from '../affiliate-catalog/components/outfit-preview/outfit-replacement-picker.component';
import { AiCreator } from '../affiliate-catalog/models/ai-creator.models';
import { AffiliateCatalogService } from '../affiliate-catalog/services/affiliate-catalog.service';
import { ACCESSORY_CATEGORY, ACCESSORY_ROLES, isAllowedOutfitRoleProduct, outfitRoleLabel, outfitCompatibilityError, outfitCompatibilitySlot, MAX_OUTFIT_PRODUCTS, OutfitSlotProduct } from '../affiliate-catalog/models/outfit-accessory-roles';
import { AiOutfitCostEstimate, estimateAiOutfitCost } from '../affiliate-catalog/utils/ai-outfit-cost-estimate';
import { AiOutfitDraftEditorComponent } from './ai-outfit-draft-editor.component';

const EDITORIAL_PREVIEW_ISSUES: Readonly<Record<string, string>> = {
  MISSING_SHOES: 'Mancano scarpe in almeno uno degli outfit.',
  INCOMPATIBLE_LAYERS: 'L’outfit contiene capi dello stesso strato o incompatibili.',
  MISSING_BASE: 'Un outfit non contiene una base completa (parte sopra e sotto, oppure abito).',
  ROLE_CATEGORY_MISMATCH: 'Un capo è stato assegnato a un ruolo incompatibile con la sua categoria.',
  OFFICE_SHORTS: 'Per l ufficio è stato scelto un pantalone corto non adatto.',
  SEASON_SNOW_BOOTS: 'Sono stati selezionati doposci o stivali da neve fuori dall inverno.',
};

/** The backend returns stable editorial issue codes on HTTP 422. Display only
 * known safe labels; do not expose candidate IDs, providers or raw server errors.
 */
export const describeAiOutfitPreviewError = (response: {
  status?: unknown;
  error?: { message?: unknown; issueCodes?: unknown };
} | null | undefined): string => {
  const fallback = typeof response?.error?.message === 'string' && response.error.message.trim()
    ? response.error.message.trim() : 'Impossibile generare la preview AI. Riprova tra poco.';
  if (response?.status !== 422 || !Array.isArray(response.error?.issueCodes)) return fallback;
  const reasons = [...new Set(response.error.issueCodes)]
    .filter((code): code is string => typeof code === 'string' && Object.prototype.hasOwnProperty.call(EDITORIAL_PREVIEW_ISSUES, code))
    .map(code => `${EDITORIAL_PREVIEW_ISSUES[code]} [${code}]`);
  if (!reasons.length) return fallback;
  return `${fallback} Motivi: ${reasons.join(' ')}`;
};

interface SelectOption<T extends string> {
  value: T;
  label: string;
}

@Component({
  selector: 'app-affiliate-outfit-preview',
  standalone: true,
  imports: [CommonModule, FormsModule, AiOutfitDraftEditorComponent, OutfitReplacementPickerComponent],
  templateUrl: './affiliate-outfit-preview.component.html',
  styleUrls: ['./affiliate-outfit-preview.component.scss', './affiliate-outfit-publish.scss', './affiliate-outfit-count.scss'],
})
export class AffiliateOutfitPreviewComponent implements OnInit {
  private readonly affiliateCatalogService = inject(AffiliateCatalogService);

  readonly maxAnchorProducts = MAX_OUTFIT_PRODUCTS;
  readonly minOutfitCount = 1;
  readonly maxOutfitCount = 6;
  readonly fallbackAvatar = 'https://ionicframework.com/docs/img/demos/avatar.svg';

  readonly genderOptions: SelectOption<AiOutfitPreviewGender>[] = [
    { value: 'MAN', label: 'Uomo' },
    { value: 'WOMAN', label: 'Donna' },
  ];
  readonly seasonOptions: SelectOption<AiOutfitPreviewSeason>[] = [
    { value: 'SPRING', label: 'Primavera' },
    { value: 'SUMMER', label: 'Estate' },
    { value: 'AUTUMN', label: 'Autunno' },
    { value: 'WINTER', label: 'Inverno' },
  ];
  occasionOptions: SelectOption<AiOutfitPreviewOccasion>[] = [];
  occasionsLoading = false;
  get selectedOccasions(): AiOutfitPreviewOccasion[] {
    return this.request.occasions ?? [this.request.occasion];
  }
  toggleOccasion(id: AiOutfitPreviewOccasion, checked: boolean): void {
    const selected = this.selectedOccasions.filter(value => value !== id);
    if (checked) selected.push(id);
    this.request.occasions = selected;
    if (selected.length) this.request.occasion = selected[0];
  }
  occasionLabels(request: AiOutfitPreviewRequest): string {
    return (request.occasions ?? [request.occasion]).map(id => this.occasionLabel(id)).join(', ');
  }
  occasionLabel(id: AiOutfitPreviewOccasion): string {
    return this.occasionOptions.find(option => option.value === id)?.label ?? id;
  }
  styleOptions: SelectOption<AiOutfitPreviewStyle>[] = [];
  stylesLoading = false;

  request: AiOutfitPreviewRequest = {
    gender: 'MAN',
    season: 'SPRING',
    occasion: 'EVERYDAY',
    style: 'AUTO',
  };
  outfitCount = 3;
  maxTotalPrice: number | null = null;

  get anchorMode(): boolean { return this.genericMode ? this.genericAnchors.length > 0 : this.selectedAnchors.length > 0; }
  anchorCategories: string[] = [];
  anchorsLoading = false;
  genericMode = false;
  genericCategory = '';
  genericSubcategory = '';
  genericColor = '';
  genericSubcategories: Array<{id: string; categoryName: string}> = [];
  genericColors: Array<{id: string; value: string}> = [];
  genericSubcategoriesLoading = false;
  readonly genericAnchors: Array<{role:string;category:string;subcategory:string;color?:string}> = [];
  mobileSection: 'create' | 'drafts' = 'create';
  mobileStep: 'select' | 'settings' | 'review' = 'select';

  get selectedAnchorIds(): string[] { return this.selectedAnchors.map(item => item.product.id); }
  get selectedAnchorTotal(): number | null {
    if (!this.selectedAnchors.length || this.selectedAnchors.some(item => {
      const offer = item.product.offerPrice;
      return !offer || offer.currency !== 'EUR' || !Number.isFinite(offer.amount) || offer.amount < 0;
    })) return null;
    return this.selectedAnchors.reduce((sum, item) => sum + item.product.offerPrice!.amount, 0);
  }
  get mobileAnchorCount(): number { return this.genericMode ? this.genericAnchors.length : this.selectedAnchors.length; }

  removeAnchorById(id: string): void {
    const index = this.selectedAnchors.findIndex(item => item.product.id === id);
    if (index >= 0) { this.removeAnchor(index); this.error = ''; }
  }

  navigateMobile(section: 'create' | 'drafts', step = this.mobileStep): void {
    if (this.loading) return;
    this.mobileSection = section;
    this.mobileStep = step;
    this.scrollMobileTop();
  }

  private scrollMobileTop(): void {
    if (typeof window !== 'undefined' && window.matchMedia('(max-width: 767.98px)').matches) {
      requestAnimationFrame(() => document.getElementById('ai-preview-title')?.scrollIntoView({ block: 'start' }));
    }
  }

  readonly selectedAnchors: Array<{ product: CatalogProduct; role: string }> = [];
  readonly roleLabel = outfitRoleLabel;
  readonly anchorRoles = ['TOP', 'BOTTOM', 'DRESS', 'SHOES', 'OUTERWEAR', ...ACCESSORY_ROLES];
  readonly categoryByRole: Record<string, string[]> = {
    TOP: ['camicie', 'M_Maglieria', 'ABC_Completi'],
    BOTTOM: ['P_Pantaloni', 'conna'],
    DRESS: ['ABC_Completi', 'tute'],
    SHOES: ['scarpe'],
    OUTERWEAR: ['cappotti', 'ABC_Completi', 'M_Maglieria', 'B_Blazer'],
    BAG: [ACCESSORY_CATEGORY],
    ACCESSORY: [ACCESSORY_CATEGORY],
    HEADWEAR: [ACCESSORY_CATEGORY],
  };

  toggleGenericMode(): void {
    if (this.loading) return;
    this.genericMode = !this.genericMode;
    this.selectedAnchors.splice(0);
    this.genericAnchors.splice(0);
    this.genericCategory = '';
    this.genericSubcategory = '';
    this.genericColor = '';
    this.error = '';
    if (this.genericMode) {
      this.anchorsLoading = true;
      this.affiliateCatalogService.getProductCategories()
        .pipe(finalize(() => this.anchorsLoading = false))
        .subscribe({
          next: values => this.anchorCategories = values,
          error: () => this.error = 'Impossibile caricare le categorie del catalogo.',
        });
      if (!this.genericColors.length) this.affiliateCatalogService.getOutfitColors().subscribe({
        next: values => this.genericColors = values,
        error: () => this.error = 'Impossibile caricare i colori dell’outfit.',
      });
    }
  }

  onGenericCategoryChange(value: string): void {
    this.genericCategory = value;
    this.genericSubcategory = '';
    this.genericSubcategories = [];
    if (!value) return;
    this.genericSubcategoriesLoading = true;
    this.affiliateCatalogService.getCurationCategories(value)
      .pipe(finalize(() => this.genericSubcategoriesLoading = false))
      .subscribe({
        next: values => this.genericSubcategories = values,
        error: () => this.error = 'Impossibile caricare le sottocategorie.',
      });
  }

  genericRole(category: string, subcategory: string): string | null {
    return this.anchorRoles.find(role => isAllowedOutfitRoleProduct(role, category, subcategory)) ?? null;
  }

  anchorSlotLabel(product: OutfitSlotProduct): string {
    const labels: Record<string,string> = {
      BASE_UPPER: 'Strato base', MID_LAYER: 'Strato intermedio', VEST: 'Gilet',
      TAILORED: 'Blazer', OUTERWEAR: 'Capospalla',
    };
    return labels[outfitCompatibilitySlot(product)] ?? outfitRoleLabel(product.role);
  }

  addGenericAnchor(): void {
    if (this.loading || !this.genericMode || this.genericAnchors.length >= this.maxAnchorProducts ||
        !this.genericSubcategories.some(item => item.id === this.genericSubcategory)) return;
    const role = this.genericRole(this.genericCategory, this.genericSubcategory);
    if (!role) {
      this.error = 'Scegli una sottocategoria riconosciuta.';
      return;
    }
    const conflict = outfitCompatibilityError([...this.genericAnchors, {role, category: this.genericCategory, subcategory: this.genericSubcategory}]);
    if (conflict) { this.error = conflict; return; }
    this.genericAnchors.push({
      role, category:this.genericCategory, subcategory:this.genericSubcategory,
      ...(this.genericColor ? {color:this.genericColor} : {}),
    });
    this.genericCategory = '';
    this.genericSubcategory = '';
    this.genericColor = '';
    this.error = '';
  }

  removeGenericAnchor(index: number): void {
    if (!this.loading) this.genericAnchors.splice(index,1);
  }

  selectAnchor(result: OutfitReplacementPickerResult): void {
    if (this.genericMode || this.loading || result.name !== 'selected' || !result.product) return;
    const product = result.product;
    const gender = this.request.gender === 'WOMAN' ? 'D' : 'U';
    if (!product.genderTargets?.includes(gender) || product.active !== true || product.enabledForApp === false ||
        this.selectedAnchors.some(item => item.product.id === product.id)) return;
    if (this.selectedAnchors.length >= this.maxAnchorProducts) {
      this.error = 'Hai raggiunto il numero massimo di capi.';
      return;
    }
    const role = this.anchorRoles.find(value =>
      isAllowedOutfitRoleProduct(value, product.category, product.subcategory ?? ''));
    if (!role) {
      this.error = 'La categoria di questo capo non è ancora supportata nella generazione.';
      return;
    }
    const conflict = outfitCompatibilityError([
      ...this.selectedAnchors.map(item => ({role: item.role, category: item.product.category, subcategory: item.product.subcategory, manual: true})),
      {role, category: product.category, subcategory: product.subcategory, manual: true},
    ]);
    if (conflict) { this.error = conflict; return; }
    this.selectedAnchors.push({ product, role });
    this.error = '';
  }

  removeAnchor(index: number): void {
    if (!this.loading) this.selectedAnchors.splice(index, 1);
  }

  result: AiOutfitPreviewResult | null = null;
  loading = false;
  error = '';
  programNames = new Map<string, string>();
  feeds: AffiliateFeed[] = [];
  selectedFeedIds: string[] = [];
  feedsLoading = false;
  creators: AiCreator[] = [];
  creatorsLoading = false;
  pendingDrafts: AiOutfitDraft[] = [];
  draftsLoading = false;
  resumedDraftId: string | null = null;
  readonly publishing = new Set<string>();
  readonly discarding = new Set<string>();
  readonly discardErrors = new Map<string, string>();
  readonly published = new Map<string, string>();
  readonly publishErrors = new Map<string, string>();
  readonly selectedProductByOutfit = new Map<string, string>();
  readonly editingDraftIds = new Set<string>();

  ngOnInit(): void {
    this.occasionsLoading = true;
    this.affiliateCatalogService.getOutfitOccasions()
      .pipe(finalize(() => this.occasionsLoading = false))
      .subscribe({
        next: occasions => {
          this.occasionOptions = occasions
            .filter(item => item.active && !!item.value?.trim() && /^[A-Za-z0-9_-]{1,64}$/.test(item.id))
            .map(item => ({ value: item.id as AiOutfitPreviewOccasion, label: item.value.trim() }));
          if (!this.occasionOptions.some(item => item.value === this.request.occasion) && this.occasionOptions.length) {
            this.request.occasion = this.occasionOptions[0].value;
          }
        },
        error: () => this.error = 'Impossibile caricare le occasioni.',
      });
    this.stylesLoading = true;
    this.affiliateCatalogService.getOutfitStyles()
      .pipe(finalize(() => this.stylesLoading = false))
      .subscribe({
        next: (styles) => {
          this.styleOptions = styles
            .filter((style) => /^[A-Za-z0-9_-]{1,64}$/.test(style.id) && style.id !== 'AUTO' && !!style.value?.trim())
            .map((style) => ({ value: style.id, label: style.value.trim() }));
          if (this.request.style !== 'AUTO' && this.styleOptions.length && !this.styleOptions.some((style) => style.value === this.request.style)) {
            this.request.style = this.styleOptions[0].value;
          }
        },
        error: () => this.error = 'Impossibile caricare gli stili ComeMiVesto.',
      });
    this.feedsLoading = true;
    this.affiliateCatalogService.getFeeds()
      .pipe(finalize(() => this.feedsLoading = false))
      .subscribe({
        next: (feeds) => this.feeds = feeds.filter((feed) => feed.enabled),
        error: () => this.error = 'Impossibile caricare i feed disponibili.',
      });
    this.affiliateCatalogService.getPrograms().subscribe({
      next: (programs) => {
        this.programNames = new Map(programs.map((program) => [program.id, program.name]));
      },
      error: () => {},
    });
    this.creatorsLoading = true;
    this.affiliateCatalogService.getAiCreators()
      .pipe(finalize(() => this.creatorsLoading = false))
      .subscribe({
        next: (creators) => this.creators = creators,
        error: () => {},
      });
    this.loadDrafts();
  }

  loadDrafts(): void {
    if (this.draftsLoading) return;
    this.draftsLoading = true;
    this.affiliateCatalogService.getPendingOutfitDrafts()
      .pipe(finalize(() => this.draftsLoading = false))
      .subscribe({
        next: (drafts) => this.pendingDrafts = drafts,
        error: () => {},
      });
  }

  toggleFeed(feedId: string, checked: boolean): void {
    this.selectedFeedIds = checked
      ? [...this.selectedFeedIds.filter((id) => id !== feedId), feedId]
      : this.selectedFeedIds.filter((id) => id !== feedId);
  }

  discard(outfit: AiOutfitPreviewOutfit): void {
    const id = outfit.draftId;
    if (!id || this.discarding.has(id) || this.publishing.has(id) || this.published.has(id) || this.editingDraftIds.has(id)) return;
    if (typeof window !== 'undefined' && !window.confirm('Scartare definitivamente questo outfit AI?')) return;
    this.discarding.add(id);
    this.discardErrors.delete(id);
    this.affiliateCatalogService.discardOutfitDraft(id)
      .pipe(finalize(() => this.discarding.delete(id)))
      .subscribe({
        next: () => {
          this.pendingDrafts = this.pendingDrafts.filter((draft) => draft.id !== id);
          if (this.result) this.result = { ...this.result, outfits: this.result.outfits.filter((item) => item.draftId !== id) };
          if (this.resumedDraftId === id) { this.result = null; this.resumedDraftId = null; }
        },
        error: (error) => this.discardErrors.set(id, error?.error?.message || 'Impossibile scartare la bozza.'),
      });
  }

  discardDraft(draft: AiOutfitDraft): void { this.discard(draft.outfit.draftId ? draft.outfit : { ...draft.outfit, draftId: draft.id }); }

  resumeDraft(draft: AiOutfitDraft): void {
    this.mobileSection = 'create';
    this.mobileStep = 'review';
    this.scrollMobileTop();
    const result: AiOutfitPreviewResult = {
      generatedAt: draft.generatedAt,
      model: draft.model,
      providerResponseId: draft.providerResponseId,
      request: { ...draft.request },
      candidatesEvaluated: draft.candidatesEvaluated,
      imagesEvaluated: draft.imagesEvaluated,
      usage: draft.usage,
      ...(draft.creatorSnapshot ? { creatorSnapshot: { ...draft.creatorSnapshot } } : {}),
      outfits: [{ ...draft.outfit, draftId: draft.id }],
    };
    this.ensureTagPositions(result);
    this.result = result;
    this.resumedDraftId = draft.id;
    this.selectedAnchors.splice(0);
    this.genericAnchors.splice(0);
    this.genericMode = false;
    this.request = { ...draft.request };
    this.outfitCount = draft.request.count ?? 1;
    this.maxTotalPrice = draft.request.maxTotalPrice ?? null;
    this.selectedFeedIds = [...(draft.request.sourceFeedIds ?? [])];
    this.error = '';
    this.publishing.clear();
    this.published.clear();
    this.publishErrors.clear();
  }

  availableCreators(): AiCreator[] {
    const gender = this.request.gender === 'WOMAN' ? 'D' : 'U';
    return this.creators.filter((creator) => creator.active && creator.gender === gender);
  }

  onGenderChange(gender: AiOutfitPreviewGender): void {
    if (this.loading || this.request.gender === gender) return;
    this.request.gender = gender;
    this.selectedAnchors.splice(0);
    this.genericAnchors.splice(0);
    this.error = '';
    if (this.request.creatorUid && !this.availableCreators().some((creator) => creator.uid === this.request.creatorUid)) {
      this.request.creatorUid = undefined;
    }
  }

  creatorByUid(uid: string | undefined): AiCreator | undefined {
    return uid ? this.creators.find((creator) => creator.uid === uid) : undefined;
  }

  generate(): void {
    if (this.loading) return;
    if (this.occasionsLoading || !this.selectedOccasions.length || !this.selectedOccasions.every(id => this.occasionOptions.some(item => item.value === id))) {
      this.error = 'Attendi il caricamento delle occasioni o seleziona un\'occasione disponibile.';
      return;
    }
    if (this.stylesLoading || !this.styleOptions.length || (this.request.style !== 'AUTO' && !this.styleOptions.some((style) => style.value === this.request.style))) {
      this.error = 'Attendi il caricamento degli stili ComeMiVesto o scegli uno stile valido.';
      return;
    }
    const count = this.anchorMode ? 1 : Number(this.outfitCount);
    if (!Number.isInteger(count) || count < this.minOutfitCount || count > this.maxOutfitCount) {
      this.error = `Il numero di outfit deve essere un intero tra ${this.minOutfitCount} e ${this.maxOutfitCount}.`;
      return;
    }

    const maxTotalPrice = this.maxTotalPrice === null || this.maxTotalPrice === undefined
      ? undefined
      : Number(this.maxTotalPrice);
    if (maxTotalPrice !== undefined && (!Number.isFinite(maxTotalPrice) || maxTotalPrice <= 0 || maxTotalPrice > 100000)) {
      this.error = 'Il tetto massimo dell\'outfit deve essere un importo positivo.';
      return;
    }

    this.loading = true;
    this.mobileSection = 'create';
    this.mobileStep = 'review';
    this.scrollMobileTop();
    this.error = '';
    this.result = null;
    this.resumedDraftId = null;
    this.publishing.clear();
    this.published.clear();
    this.publishErrors.clear();
    const request: AiOutfitPreviewRequest = {
      ...this.request,
      ...(this.selectedFeedIds.length ? { sourceFeedIds: [...this.selectedFeedIds] } : {}),
      count,
      ...(this.anchorMode && !this.genericMode ? { anchorProducts: this.selectedAnchors.map(item => ({
        catalogProductId: item.product.id, role: item.role,
      })) } : {}),
      ...(this.anchorMode && this.genericMode ? { anchorConstraints: this.genericAnchors.map(item => ({...item})) } : {}),
      ...(maxTotalPrice !== undefined ? { maxTotalPrice: Math.round(maxTotalPrice * 100) / 100 } : {}),
    };
    if (maxTotalPrice === undefined) delete request.maxTotalPrice;
    if (!this.selectedFeedIds.length) delete request.sourceFeedIds;
    if (!this.anchorMode || this.genericMode) delete request.anchorProducts;
    if (!this.anchorMode || !this.genericMode) delete request.anchorConstraints;
    // Keep the normalized request available to the UI/tests and aligned with the backend response.
    this.request = request;

    this.affiliateCatalogService.generateOutfitPreview(request)
      .pipe(finalize(() => this.loading = false))
      .subscribe({
        next: (result) => {
          this.ensureTagPositions(result);
          this.result = result;
          this.loadDrafts();
        },
        error: (error) => {
          const status = Number(error?.status ?? 0);
          if (status === 403) {
            this.error = 'La generazione AI è riservata agli amministratori.';
            return;
          }
          this.error = describeAiOutfitPreviewError(error);
        },
      });
  }

  draftFor(outfit: AiOutfitPreviewOutfit): AiOutfitDraft | undefined {
    return outfit.draftId ? this.pendingDrafts.find((draft) => draft.id === outfit.draftId) : undefined;
  }

  imageNeedsRefresh(outfit: AiOutfitPreviewOutfit): boolean {
    const draft = this.draftFor(outfit);
    return Boolean(draft?.imageNeedsRegeneration || draft?.imageRegenerating);
  }

  onDraftUpdated(updated: AiOutfitDraft): void {
    this.pendingDrafts = [
      updated,
      ...this.pendingDrafts.filter((draft) => draft.id !== updated.id),
    ];
    if (this.result) {
      this.result.outfits = this.result.outfits.map((outfit) =>
        outfit.draftId === updated.id ? { ...updated.outfit, draftId: updated.id } : outfit);
      if (this.resumedDraftId === updated.id) {
        this.result.request = { ...updated.request };
      }
    }
    this.editingDraftIds.delete(updated.id);
    this.publishErrors.delete(updated.id);
  }

  setDraftEditing(outfit: AiOutfitPreviewOutfit, editing: boolean): void {
    if (!outfit.draftId) return;
    if (editing) this.editingDraftIds.add(outfit.draftId);
    else this.editingDraftIds.delete(outfit.draftId);
  }

  publish(outfit: AiOutfitPreviewOutfit): void {
    const key = this.outfitKey(outfit);
    if (this.publishing.has(key) || this.published.has(key)) return;
    if (this.imageNeedsRefresh(outfit) || this.editingDraftIds.has(key)) {
      this.publishErrors.set(key, 'Salva le modifiche e rigenera l’immagine prima di pubblicare.');
      return;
    }

    const savedRequest = this.draftFor(outfit)?.request ?? this.result?.request ?? this.request;
    const creatorUid = outfit.creatorUid || savedRequest.creatorUid;
    const input: AiOutfitPublishRequest = {
      title: outfit.title,
      description: outfit.description,
      previewImageUrl: outfit.previewImageUrl,
      gender: outfit.gender,
      season: outfit.season,
      style: outfit.style,
      occasion: savedRequest.occasion,
      ...(savedRequest.occasions ? { occasions: savedRequest.occasions } : {}),
      ...(creatorUid ? { creatorUid } : {}),
      ...(outfit.draftId ? { draftId: outfit.draftId } : {}),
      products: outfit.products.map((product) => ({
        catalogProductId: product.catalogProductId,
        role: product.role,
        ...(this.hasNormalizedPosition(product) ? { x: product.x, y: product.y } : {}),
      })),
    };

    this.publishing.add(key);
    this.publishErrors.delete(key);
    this.affiliateCatalogService.publishOutfitPreview(input)
      .pipe(finalize(() => this.publishing.delete(key)))
      .subscribe({
        next: (published) => {
          this.published.set(key, published.id);
          outfit.previewImageUrl = published.imageUrl;
          if (outfit.draftId) {
            this.pendingDrafts = this.pendingDrafts.filter((draft) => draft.id !== outfit.draftId);
          }
        },
        error: (error) => {
          const status = Number(error?.status ?? 0);
          if (status === 409) {
            this.publishErrors.set(key, 'Il catalogo o la preview sono cambiati: genera nuovamente questo batch prima di salvarlo.');
            return;
          }
          this.publishErrors.set(key, error?.error?.message || 'Impossibile salvare questo outfit.');
        },
      });
  }

  outfitKey(outfit: AiOutfitPreviewOutfit): string {
    return outfit.draftId || `${outfit.title}|${outfit.products.map((product) => product.catalogProductId).join('|')}`;
  }

  selectProductTag(outfit: AiOutfitPreviewOutfit, product: AiOutfitPreviewProduct, event?: Event): void {
    event?.stopPropagation();
    if (this.publishedId(outfit)) return;
    this.selectedProductByOutfit.set(this.outfitKey(outfit), product.catalogProductId);
  }

  isSelectedTag(outfit: AiOutfitPreviewOutfit, product: AiOutfitPreviewProduct): boolean {
    return this.selectedProductByOutfit.get(this.outfitKey(outfit)) === product.catalogProductId;
  }

  tagStyle(product: AiOutfitPreviewProduct, index: number): Record<string, string> {
    const position = this.positionForProduct(product, index);
    return { left: `${position.x * 100}%`, top: `${position.y * 100}%` };
  }

  moveSelectedTag(event: MouseEvent, outfit: AiOutfitPreviewOutfit): void {
    if (this.publishedId(outfit)) return;
    const selectedId = this.selectedProductByOutfit.get(this.outfitKey(outfit));
    if (!selectedId) return;
    const product = outfit.products.find((item) => item.catalogProductId === selectedId);
    const host = event.currentTarget as HTMLElement | null;
    const image = host?.querySelector('img') as HTMLImageElement | null;
    if (!product || !image || !image.naturalWidth || !image.naturalHeight) return;

    const rect = image.getBoundingClientRect();
    const naturalRatio = image.naturalWidth / image.naturalHeight;
    const boxRatio = rect.width / rect.height;
    let renderedWidth = rect.width;
    let renderedHeight = rect.height;
    let offsetX = 0;
    let offsetY = 0;

    if (naturalRatio > boxRatio) {
      renderedHeight = rect.width / naturalRatio;
      offsetY = (rect.height - renderedHeight) / 2;
    } else {
      renderedWidth = rect.height * naturalRatio;
      offsetX = (rect.width - renderedWidth) / 2;
    }

    const x = (event.clientX - rect.left - offsetX) / renderedWidth;
    const y = (event.clientY - rect.top - offsetY) / renderedHeight;
    if (x < 0 || x > 1 || y < 0 || y > 1) return;
    product.x = Math.round(x * 1000) / 1000;
    product.y = Math.round(y * 1000) / 1000;
  }

  private ensureTagPositions(result: AiOutfitPreviewResult): void {
    result.outfits.forEach((outfit) => outfit.products.forEach((product, index) => {
      if (this.hasNormalizedPosition(product)) return;
      const fallback = this.positionForRole(product.role, index);
      product.x = fallback.x;
      product.y = fallback.y;
    }));
  }

  private hasNormalizedPosition(product: AiOutfitPreviewProduct): product is AiOutfitPreviewProduct & { x: number; y: number } {
    return Number.isFinite(product.x) && Number.isFinite(product.y)
      && (product.x as number) >= 0 && (product.x as number) <= 1
      && (product.y as number) >= 0 && (product.y as number) <= 1;
  }

  private positionForProduct(product: AiOutfitPreviewProduct, index: number): { x: number; y: number } {
    return this.hasNormalizedPosition(product) ? { x: product.x, y: product.y } : this.positionForRole(product.role, index);
  }

  private positionForRole(role: string, index: number): { x: number; y: number } {
    const normalized = (role || '').trim().toUpperCase();
    const x = [0.38, 0.62, 0.42, 0.58][Math.abs(index) % 4];
    if (normalized === 'SHOES' || /(SHOE|SNEAKER|BOOT|SCARP|STIVAL)/.test(normalized)) return { x, y: 0.86 };
    if (normalized === 'BOTTOM' || /(PANT|TROUSER|JEAN|SHORT|BERMUDA|SKIRT|GONNA|PANTAL)/.test(normalized)) return { x, y: 0.61 };
    if (normalized === 'HEADWEAR' || /(HAT|CAP|GLASSES|OCCHIAL|EARRING|NECKLACE|COLLAN)/.test(normalized)) return { x, y: 0.18 };
    if (normalized === 'BAG' || /(BAG|BORS)/.test(normalized)) return { x: index % 2 === 0 ? 0.72 : 0.28, y: 0.48 };
    if (normalized === 'ACCESSORY' || /(BELT|CINTUR|WATCH|OROLOG|ACCESSOR)/.test(normalized)) return { x, y: 0.45 };
    if (normalized === 'DRESS' || /(DRESS|ABITO|VESTITO)/.test(normalized)) return { x, y: 0.48 };
    if (normalized === 'OUTERWEAR' || /(OUTER|JACKET|BLAZER|COAT|TRENCH|GIACC|CAPPOTT)/.test(normalized)) return { x, y: 0.36 };
    return { x, y: 0.34 };
  }

  isDiscarding(outfit: AiOutfitPreviewOutfit): boolean {
    return Boolean(outfit.draftId && this.discarding.has(outfit.draftId));
  }

  discardError(outfit: AiOutfitPreviewOutfit): string {
    return outfit.draftId ? this.discardErrors.get(outfit.draftId) || '' : '';
  }

  isPublishing(outfit: AiOutfitPreviewOutfit): boolean {
    return this.publishing.has(this.outfitKey(outfit));
  }

  publishedId(outfit: AiOutfitPreviewOutfit): string | undefined {
    return this.published.get(this.outfitKey(outfit));
  }

  publishError(outfit: AiOutfitPreviewOutfit): string {
    return this.publishErrors.get(this.outfitKey(outfit)) || '';
  }

  programLabel(programId: string | undefined): string {
    if (!programId) return 'Non disponibile';
    return this.programNames.get(programId) || programId;
  }

  productImage(product: AiOutfitPreviewProduct): string {
    return product.images?.find((image) => Boolean(image?.trim())) || '';
  }

  outfitTotal(outfit: AiOutfitPreviewOutfit): number {
    return outfit.products.reduce((total, product) => total + (Number.isFinite(product.price) ? product.price : 0), 0);
  }

  costEstimate(preview: AiOutfitPreviewResult): AiOutfitCostEstimate | null {
    return estimateAiOutfitCost(preview);
  }

  formatTokens(value: number | undefined): string {
    return new Intl.NumberFormat('it-IT').format(value ?? 0);
  }

  formatEuro(value: number): string {
    return new Intl.NumberFormat('it-IT', {
      style: 'currency',
      currency: 'EUR',
      minimumFractionDigits: 3,
      maximumFractionDigits: 4,
    }).format(value);
  }

  formatUsd(value: number): string {
    return new Intl.NumberFormat('it-IT', {
      style: 'currency',
      currency: 'USD',
      minimumFractionDigits: 3,
      maximumFractionDigits: 4,
    }).format(value);
  }

  draftCreator(draft: AiOutfitDraft): AiCreator | undefined {
    return this.creatorByUid(draft.outfit.creatorUid || draft.request.creatorUid);
  }

  trackDraft(_index: number, draft: AiOutfitDraft): string {
    return draft.id;
  }

  trackOutfit(index: number, outfit: AiOutfitPreviewOutfit): string {
    return `${index}-${outfit.title}`;
  }

  trackProduct(_index: number, product: AiOutfitPreviewProduct): string {
    return product.catalogProductId;
  }
}
