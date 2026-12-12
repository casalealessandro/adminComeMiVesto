import { HttpClient } from '@angular/common/http';
import { TestBed } from '@angular/core/testing';
import { of, throwError } from 'rxjs';
import { AffiliateCatalogService } from '../../affiliate-catalog/services/affiliate-catalog.service';
import { OutfitAnalyticsComponent } from './outfit-analytics.component';

describe('OutfitAnalyticsComponent', () => {
  const analytics = {
    total: 4,
    byGender: { D: 3, U: 1 },
    byStyle: { SC: 2, C: 1, UNKNOWN: 1 },
    byOccasion: { EVERYDAY: 3, 'Non specificato': 1 },
    byOccasionAndGender: { EVERYDAY: { D: 2, U: 1 }, 'Non specificato': { D: 1 } },
    generatedAt: 1000,
  };
  let component: OutfitAnalyticsComponent;
  let http: jasmine.SpyObj<HttpClient>;
  let taxonomy: jasmine.SpyObj<AffiliateCatalogService>;

  beforeEach(() => {
    http = jasmine.createSpyObj('HttpClient', ['get']);
    http.get.and.returnValue(of({ data: analytics }));
    taxonomy = jasmine.createSpyObj('AffiliateCatalogService', ['getOutfitStyles', 'getOutfitOccasions']);
    taxonomy.getOutfitStyles.and.returnValue(of([
      { id: 'SC', value: 'Smart Casual' }, { id: 'C', value: 'Casual' },
    ]));
    taxonomy.getOutfitOccasions.and.returnValue(of([
      { id: 'EVERYDAY', value: 'Quotidiano', order: 1, active: false },
    ]));
    TestBed.configureTestingModule({ providers: [
      { provide: HttpClient, useValue: http },
      { provide: AffiliateCatalogService, useValue: taxonomy },
    ] });
    component = TestBed.runInInjectionContext(() => new OutfitAnalyticsComponent());
  });

  it('resolves live taxonomy labels without changing the IDs, totals or coverage', async () => {
    await component.reload();
    expect(component.data).toEqual(analytics);
    expect(component.entries(analytics.byGender, 'gender')).toEqual([
      { id: 'D', label: 'Donna', count: 3 }, { id: 'U', label: 'Uomo', count: 1 },
    ]);
    const styles = component.entries(analytics.byStyle, 'style');
    expect(styles[0]).toEqual({ id: 'SC', label: 'Smart Casual', count: 2 });
    expect(styles).toContain({ id: 'C', label: 'Casual', count: 1 });
    expect(styles).toContain({ id: 'UNKNOWN', label: 'Stile non riconosciuto (UNKNOWN)', count: 1 });
    const occasions = component.entries(analytics.byOccasion, 'occasion');
    expect(occasions[0]).toEqual({ id: 'EVERYDAY', label: 'Quotidiano', count: 3 });
    expect(occasions[1].label).toBe('Non specificato');
    expect(component.coverage(analytics, occasions[0].id, 'D')).toBe(2);
    expect(component.coverage(analytics, occasions[0].id, 'U')).toBe(1);
  });

  it('keeps statistics and successful labels available if one taxonomy request fails', async () => {
    taxonomy.getOutfitStyles.and.returnValue(throwError(() => new Error('Unavailable')));
    await component.reload();
    expect(component.data).toEqual(analytics);
    expect(component.error).toBe('');
    expect(component.labelWarning).toContain('stili');
    expect(component.displayLabel('style', 'SC')).toBe('Stile non riconosciuto (SC)');
    expect(component.displayLabel('occasion', 'EVERYDAY')).toBe('Quotidiano');
  });

  it('refreshes renamed descriptions and retains existing labels on a temporary failure', async () => {
    await component.reload();
    taxonomy.getOutfitStyles.and.returnValue(of([{ id: 'SC', value: 'Smart casual aggiornato' }]));
    await component.reload();
    expect(component.displayLabel('style', 'SC')).toBe('Smart casual aggiornato');
    taxonomy.getOutfitStyles.and.returnValue(throwError(() => new Error('Unavailable')));
    await component.reload();
    expect(component.displayLabel('style', 'SC')).toBe('Smart casual aggiornato');
    expect(component.data?.total).toBe(4);
  });
});
