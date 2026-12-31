import { CommonModule } from '@angular/common';
import { Component, EventEmitter, Input, Output, inject } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { finalize } from 'rxjs';
import { PopUpService } from '../../core/popup/popup.service';
import { OutfitReplacementPickerResult } from '../affiliate-catalog/components/outfit-preview/outfit-replacement-picker.component';
import {
  AiOutfitDraft,
  AiOutfitDraftEditRequest,
  AiOutfitPreviewOccasion,
  AiOutfitPreviewOutfit,
} from '../affiliate-catalog/models/affiliate-catalog-api.models';
import { CatalogProduct } from '../affiliate-catalog/models/affiliate-catalog.models';
import { AffiliateCatalogService } from '../affiliate-catalog/services/affiliate-catalog.service';
import { ACCESSORY_CATEGORY, ACCESSORY_ROLES, isAllowedAccessoryProduct, outfitRoleLabel } from '../affiliate-catalog/models/outfit-accessory-roles';

@Component({
  selector: 'app-ai-outfit-draft-editor',
  standalone: true,
  imports: [CommonModule, FormsModule],
  templateUrl: './ai-outfit-draft-editor.component.html',
  styleUrls: ['./ai-outfit-draft-editor.component.scss'],
})
export class AiOutfitDraftEditorComponent {
  private readonly catalogService = inject(AffiliateCatalogService);
  private readonly popupService = inject(PopUpService);

  @Input({ required: true }) outfit!: AiOutfitPreviewOutfit;
  @Input() draft?: AiOutfitDraft;
  @Input() busy = false;
  @Input() occasion: AiOutfitPreviewOccasion = 'EVERYDAY';
  @Input() occasions?: AiOutfitPreviewOccasion[];
  get selectedOccasions(): AiOutfitPreviewOccasion[] {
    return this.form ? this.form.occasions ?? [this.form.occasion] : [];
  }
  toggleOccasion(id: AiOutfitPreviewOccasion, checked: boolean): void {
    if (!this.form) return;
    const selected = this.selectedOccasions.filter(value => value !== id);
    if (checked) selected.push(id);
    this.form.occasions = selected;
    if (selected.length) this.form.occasion = selected[0];
  }
  @Input() styleOptions: Array<{ value: string; label: string }> = [];
  @Input() occasionOptions: Array<{ value: AiOutfitPreviewOccasion; label: string }> = [];
  @Output() draftUpdated = new EventEmitter<AiOutfitDraft>();
  @Output() editingChange = new EventEmitter<boolean>();

  readonly seasons: Array<{ value: 'P' | 'E' | 'A' | 'I'; label: string }> = [
    { value: 'P', label: 'Primavera' }, { value: 'E', label: 'Estate' },
    { value: 'A', label: 'Autunno' }, { value: 'I', label: 'Inverno' },
  ];

  editing = false;
  saving = false;
  regenerating = false;
  error = '';
  regenerationError = '';
  imageInstructions = '';
  restoring = false;
  form: AiOutfitDraftEditRequest | null = null;
  replacementIndex: number | null = null;
  addCategory = '';
  addRole = '';
  productCategories: string[] = [];
  loadingCategories = false;
  categoryWarning = '';
  addingProduct = false;
  // Shared semantics with the backend composition slot roots.
  readonly roleLabel = outfitRoleLabel;
  readonly additionalRoles = ['OUTERWEAR', 'DRESS', 'TOP', 'BOTTOM', 'SHOES', ...ACCESSORY_ROLES] as const;
  readonly categoriesByRole: Record<string, string[]> = {
    OUTERWEAR: ['cappotti', 'ABC_Completi', 'M_Maglieria'],
    DRESS: ['ABC_Completi', 'tute'],
    TOP: ['camicie', 'M_Maglieria', 'ABC_Completi'],
    BOTTOM: ['P_Pantaloni', 'conna'],
    SHOES: ['scarpe'],
    BAG: [ACCESSORY_CATEGORY],
    ACCESSORY: [ACCESSORY_CATEGORY],
    HEADWEAR: [ACCESSORY_CATEGORY],
  };
  get availableCategories(): string[] {
    const accepted = this.categoriesByRole[this.addRole] ?? [];
    return this.productCategories.filter(category => accepted.includes(category));
  }

  get availableRoles(): string[] {
    const used = new Set(this.form?.products.map(product => product.role) ?? []);
    return this.additionalRoles.filter(role => !used.has(role));
  }
  readonly selectedReplacements = new Map<number, CatalogProduct>();

  startEditing(): void {
    if (!this.outfit.draftId || this.saving || this.regenerating || this.busy) return;
    this.form = {
      expectedRevision: this.draft?.revision ?? 0,
      title: this.outfit.title,
      description: this.outfit.description,
      gender: this.outfit.gender,
      season: this.outfit.season,
      style: this.outfit.style,
      occasion: this.draft?.request.occasion ?? this.occasion,
      ...((this.draft ? this.draft.request.occasions : this.occasions) ? { occasions: [...(this.draft ? this.draft.request.occasions : this.occasions)!] } : {}),
      products: this.outfit.products.map((product) => ({
        catalogProductId: product.catalogProductId,
        role: product.role,
        ...(Number.isFinite(product.x) && Number.isFinite(product.y)
          ? { x: product.x, y: product.y } : {}),
      })),
    };
    this.error = '';
    this.replacementIndex = null;
    this.selectedReplacements.clear();
    this.addCategory = '';
    this.addRole = '';
    this.categoryWarning = '';
    this.loadCatalogCategories();
    this.editing = true;
    this.editingChange.emit(true);
  }

  cancel(): void {
    if (this.saving) return;
    this.editing = false;
    this.form = null;
    this.replacementIndex = null;
    this.selectedReplacements.clear();
    this.addingProduct = false;
    this.editingChange.emit(false);
  }

  private loadCatalogCategories(): void {
    this.loadingCategories = true;
    this.catalogService.getProductCategories()
      .pipe(finalize(() => this.loadingCategories = false))
      .subscribe({
        next: categories => {
          this.productCategories = (Array.isArray(categories) ? [...categories] : [])
            .sort((a, b) => a.localeCompare(b));
        },
        error: () => {
          // Optional for the add-product selector; do not block draft editing
          // or replacements when the catalog categories endpoint is unavailable.
          this.productCategories = [...new Set(Object.values(this.categoriesByRole).flat())]
            .sort((a, b) => a.localeCompare(b));
          this.categoryWarning = 'Elenco categorie non disponibile: uso le categorie predefinite per ruolo.';
        },
      });
  }

  /** Reuses the remote replacement picker for selecting an additional catalog product. */
  addProduct(): void {
    if (!this.form || this.saving || this.addingProduct || this.replacementIndex !== null ||
        this.form.products.length >= 8 || !this.addRole || !this.availableRoles.includes(this.addRole) ||
        !this.availableCategories.includes(this.addCategory)) return;
    this.addingProduct = true;
    const role = this.addRole;
    const category = this.addCategory;
    const guid = `outfit-add-product-${Date.now()}-${Math.random().toString(36).slice(2,8)}`;
    this.popupService.setNewPopUp(guid, 'OutfitReplacementPickerComponent', {
      category,
      gender: this.form.gender,
      productIdsInOutfit: this.form.products.map(item => item.catalogProductId),
    }, 1180, undefined, undefined, false, true, 'Aggiungi prodotto', 'center', true);
    void this.popupService.getOutputComponent(guid)
      .then((result: OutfitReplacementPickerResult) => {
        this.popupService.destroyCurrentOpenPopUpByGuid(guid);
        if (result?.name !== 'selected' || !result.product || !this.form ||
            this.form.products.length >= 8 || this.form.products.some(p => p.role === role)) return;
        if (result.product.category !== category || !result.product.genderTargets.includes(this.form.gender)) return;
        if (!isAllowedAccessoryProduct(role, result.product.category, result.product.subcategory ?? '')) {
          this.error = 'Sottocategoria incompatibile con il ruolo richiesto.';
          return;
        }
        this.form.products.push({ catalogProductId: result.product.id, role });
        this.selectedReplacements.set(this.form.products.length - 1, result.product);
        this.addRole = '';
        this.addCategory = '';
      })
      .catch(() => this.error = 'Non è stato possibile scegliere il nuovo prodotto.')
      .finally(() => { this.addingProduct = false; });
  }

  showReplacements(index: number): void {
    if (!this.form || this.saving || this.replacementIndex !== null) return;
    const original = this.outfit.products[index];
    if (!original?.category) {
      this.error = 'Il capo da sostituire non ha una categoria valida.';
      return;
    }
    this.replacementIndex = index;
    this.error = '';
    const guid = `outfit-product-picker-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
    this.popupService.setNewPopUp(
      guid, 'OutfitReplacementPickerComponent', {
        allCategories: true,
        gender: this.form.gender,
        productIdsInOutfit: this.form.products.map(product => product.catalogProductId),
        role: this.form.products[index].role,
        allowedCategories: this.categoriesByRole[this.form.products[index].role] ?? [original.category],
      },
      1180, undefined, undefined, false, true, 'Sostituisci prodotto', 'center', true,
    );
    void this.popupService.getOutputComponent(guid).then((result: OutfitReplacementPickerResult) => {
      this.popupService.destroyCurrentOpenPopUpByGuid(guid);
      if (result?.name === 'selected' && result.product && this.form) {
        this.chooseReplacement(result.product);
      } else {
        this.replacementIndex = null;
      }
    });
  }

  chooseReplacement(product: CatalogProduct): void {
    if (!this.form || this.replacementIndex === null) return;
    this.form.products[this.replacementIndex] = {
      ...this.form.products[this.replacementIndex],
      catalogProductId: product.id,
    };
    this.selectedReplacements.set(this.replacementIndex, product);
    this.replacementIndex = null;
    this.error = '';
  }

  replacementLabel(index: number): string {
    if (!this.form) return '';
    const newId = this.form.products[index]?.catalogProductId;
    const replacement = this.selectedReplacements.get(index);
    return newId === replacement?.id
      ? `${replacement.brand} · ${replacement.name}`
      : newId === this.outfit.products[index]?.catalogProductId
        ? this.outfit.products[index].name
        : `Nuovo prodotto selezionato (${newId})`;
  }

  save(): void {
    const draftId = this.outfit.draftId;
    if (!draftId || !this.form || this.saving) return;
    if (!this.selectedOccasions.length) { this.error = 'Seleziona almeno un’occasione.'; return; }
    if (!this.form.title.trim()) {
      this.error = 'Il titolo è obbligatorio.';
      return;
    }
    this.saving = true;
    this.error = '';
    this.catalogService.updateOutfitDraft(draftId, this.form)
      .pipe(finalize(() => this.saving = false))
      .subscribe({
        next: (updated) => {
          this.saving = false;
          this.draftUpdated.emit(updated);
          this.cancel();
        },
        error: (error) => {
          this.error = error?.status === 409
            ? 'La bozza o il catalogo sono cambiati. Aggiorna le bozze e riprova.'
            : (error?.error?.message || 'Impossibile salvare la modifica.');
        },
      });
  }

  regenerateImage(correct = false, restorePrevious = false): void {
    const id = this.outfit.draftId;
    if (!id || this.busy || this.editing || this.regenerating || this.draft?.imageRegenerating) return;
    const instructions = correct ? this.imageInstructions.trim() : undefined;
    if (correct && (!instructions || this.imageInstructions.length > 500 || this.draft?.imageNeedsRegeneration)) return;
    if (restorePrevious && (!this.draft?.previousPreviewImageUrl || this.draft?.imageNeedsRegeneration)) return;
    if (typeof window !== 'undefined' && !window.confirm(restorePrevious
      ? 'Ripristinare l’immagine precedente? La correzione attuale verrà scartata.'
      : 'Rigenerare solo l’immagine di questo look? L’operazione usa il modello AI e può avere un costo.',
    )) return;
    this.regenerating = true;
    this.restoring = restorePrevious;
    this.regenerationError = '';
    this.editingChange.emit(true);
    const revision = this.draft?.revision ?? 0;
    const request = restorePrevious
      ? this.catalogService.regenerateOutfitDraftImage(id, revision, undefined, true)
      : instructions
        ? this.catalogService.regenerateOutfitDraftImage(id, revision, instructions)
        : this.catalogService.regenerateOutfitDraftImage(id, revision);
    request.pipe(finalize(() => {
        this.regenerating = false;
        this.restoring = false;
        this.editingChange.emit(false);
      }))
      .subscribe({
        next: (updated) => {
          this.imageInstructions = '';
          this.draftUpdated.emit(updated);
        },
        error: (error) => {
          this.regenerationError = error?.status === 409
            ? 'La bozza è cambiata. Ricarica i dati prima di riprovare.'
            : (error?.error?.message || 'Impossibile aggiornare l’immagine.');
        },
      });
  }
}
