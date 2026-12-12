import { CommonModule } from '@angular/common';
import { HttpClient } from '@angular/common/http';
import { Component, inject, OnInit } from '@angular/core';
import { environment } from '../../../../environments/environment';
import { firstValueFrom, timeout } from 'rxjs';
import { AffiliateCatalogService } from '../../affiliate-catalog/services/affiliate-catalog.service';

interface Analytics {
  total: number;
  byGender: Record<string, number>;
  byStyle: Record<string, number>;
  byOccasion: Record<string, number>;
  byOccasionAndGender: Record<string, Record<string, number>>;
  generatedAt: number;
}

type AnalyticsKind = 'gender' | 'style' | 'occasion';
interface AnalyticsEntry { id: string; label: string; count: number; }
interface TaxonomyLabel { id: string; value: string; }

@Component({
  selector: 'app-outfit-analytics',
  standalone: true,
  imports: [CommonModule],
  templateUrl: './outfit-analytics.component.html',
  styleUrl: './outfit-analytics.component.scss'
})
export class OutfitAnalyticsComponent implements OnInit {
  private readonly http = inject(HttpClient);
  private readonly taxonomy = inject(AffiliateCatalogService);
  private styleLabels = new Map<string, string>();
  private occasionLabels = new Map<string, string>();
  data: Analytics | null = null;
  loading = false;
  error = '';
  labelWarning = '';

  ngOnInit(): void { void this.reload(); }

  async reload(): Promise<void> {
    if (this.loading) return;
    this.loading = true;
    this.error = '';
    this.labelWarning = '';
    try {
      const [analytics, styles, occasions] = await Promise.allSettled([
        firstValueFrom(this.http.get<{ data: Analytics }>(`${environment.apiBaseUrl}/admin/outfits/analytics`)),
        firstValueFrom(this.taxonomy.getOutfitStyles().pipe(timeout({ first: 8000 }))),
        firstValueFrom(this.taxonomy.getOutfitOccasions().pipe(timeout({ first: 8000 }))),
      ]);
      const missingLabels: string[] = [];
      if (styles.status === 'fulfilled' && Array.isArray(styles.value)) {
        this.styleLabels = this.toLabelMap(styles.value);
      } else {
        missingLabels.push('stili');
      }
      if (occasions.status === 'fulfilled' && Array.isArray(occasions.value)) {
        this.occasionLabels = this.toLabelMap(occasions.value);
      } else {
        missingLabels.push('occasioni');
      }
      if (missingLabels.length) {
        this.labelWarning = 'Impossibile aggiornare le descrizioni di ' + missingLabels.join(' e ') + '. I conteggi restano disponibili.';
      }
      if (analytics.status === 'fulfilled') {
        this.data = analytics.value.data;
      } else {
        this.error = 'Impossibile caricare le statistiche degli outfit.';
      }
    } catch {
      this.error = 'Impossibile caricare le statistiche degli outfit.';
    } finally {
      this.loading = false;
    }
  }

  private toLabelMap(items: TaxonomyLabel[]): Map<string, string> {
    return new Map(items.filter(item => typeof item?.id === 'string' && typeof item.value === 'string' && item.value.trim())
      .map(item => [item.id, item.value.trim()]));
  }

  displayLabel(kind: AnalyticsKind, id: string): string {
    if (!id.trim() || id.trim().toLowerCase() === 'non specificato') return 'Non specificato';
    if (kind === 'gender') {
      if (id === 'D') return 'Donna';
      if (id === 'U') return 'Uomo';
      return `Genere non riconosciuto (${id})`;
    }
    const labels = kind === 'style' ? this.styleLabels : this.occasionLabels;
    const fallback = kind === 'style' ? 'Stile non riconosciuto' : 'Occasione non riconosciuta';
    return labels.get(id) ?? `${fallback} (${id})`;
  }

  groups(data: Analytics): { title: string; kind: AnalyticsKind; values: Record<string, number> }[] {
    return [
      { title: 'Per genere', kind: 'gender', values: data.byGender },
      { title: 'Per stile', kind: 'style', values: data.byStyle },
      { title: 'Per occasione', kind: 'occasion', values: data.byOccasion },
    ];
  }

  entries(group: Record<string, number> | undefined, kind: AnalyticsKind): AnalyticsEntry[] {
    return Object.entries(group || {})
      .map(([id, count]) => ({ id, label: this.displayLabel(kind, id), count }))
      .sort((a, b) => b.count - a.count || a.label.localeCompare(b.label, 'it') || a.id.localeCompare(b.id));
  }

  genders(data: Analytics): string[] {
    return Object.keys(data.byGender).sort((a, b) => a.localeCompare(b));
  }

  coverage(data: Analytics, occasion: string, gender: string): number {
    return data.byOccasionAndGender[occasion]?.[gender] || 0;
  }

  percent(count: number, total: number): number {
    return total > 0 ? count / total * 100 : 0;
  }
}
