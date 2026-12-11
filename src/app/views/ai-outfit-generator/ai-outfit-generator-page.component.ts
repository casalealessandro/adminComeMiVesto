import { Component } from '@angular/core';
import { AnagraficaWrapperComponent } from '../../core/layout/anagrafica-wrapper/anagrafica-wrapper.component';
import { AffiliateOutfitPreviewComponent } from './affiliate-outfit-preview.component';

@Component({
  selector: 'app-ai-outfit-generator-page',
  standalone: true,
  imports: [AnagraficaWrapperComponent, AffiliateOutfitPreviewComponent],
  template: `
    <app-anagrafica-wrapper caption="Generazione outfit AI">
      <app-affiliate-outfit-preview></app-affiliate-outfit-preview>
    </app-anagrafica-wrapper>
  `,
  styles: [`
    :host { display: block; min-width: 0; }

    @media (max-width: 767.98px) {
      :host ::ng-deep .ai-preview .btn { min-height: 44px; }
    }

    @media (prefers-reduced-motion: reduce) {
      :host ::ng-deep .ai-preview .spin { animation: none !important; }
    }
  `],
})
export class AiOutfitGeneratorPageComponent {}
