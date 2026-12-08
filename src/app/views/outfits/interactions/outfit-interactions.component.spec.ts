import { TestBed } from '@angular/core/testing';
import { HttpClientTestingModule, HttpTestingController } from '@angular/common/http/testing';
import { OutfitInteractionsComponent } from './outfit-interactions.component';
import { OutfitsGridProvider } from '../outfits-grid.provider';
import { outfit } from '../../../services/outfit.service';

describe('OutfitInteractionsComponent', () => {
  let component: OutfitInteractionsComponent;
  let http: HttpTestingController;
  let load: jasmine.Spy;
  const row = { id: 'look', title: 'Look', likes: 12 } as outfit;

  beforeEach(() => {
    load = jasmine.createSpy('load').and.resolveTo({ items: [row], hasMore: false });
    TestBed.configureTestingModule({
      imports: [OutfitInteractionsComponent, HttpClientTestingModule],
      providers: [{ provide: OutfitsGridProvider, useValue: { load } }],
    });
    component = TestBed.createComponent(OutfitInteractionsComponent).componentInstance;
    http = TestBed.inject(HttpTestingController);
  });
  afterEach(() => http.verify());

  it('loads popular outfits with server-side title search, without loading identities', async () => {
    component.search = 'Look';
    await component.reload();
    expect(load).toHaveBeenCalledWith(jasmine.objectContaining({
      pageSize: 50, sort: [{ field: 'likes', direction: 'desc' }],
      search: { value: 'Look', conditions: [{ field: 'title', operator: 'contains', value: 'Look' }] },
    }));
    expect(component.rows).toEqual([row]);
    http.expectNone(request => request.url.includes('/interactions'));
  });

  it('loads users only on request and deduplicates subsequent pages', async () => {
    const first = component.showUsers(row);
    const request = http.expectOne(req => req.url.endsWith('/admin/outfits/look/interactions'));
    request.flush({ data: { likes: 12, totalSaves: 3, users: [{ uid: 'u1', displayName: 'Anna', isOwner: false }], nextCursor: 'abc' } });
    await first;
    const next = component.moreUsers();
    http.expectOne(req => req.params.get('cursor') === 'abc').flush({ data: { likes: 12, users: [
      { uid: 'u1', displayName: 'Anna', isOwner: false }, { uid: 'u2', displayName: 'Luca', isOwner: true },
    ], nextCursor: null } });
    await next;
    expect(component.users.map(user => user.uid)).toEqual(['u1', 'u2']);
    expect(component.totalSaves).toBe(3);
    expect(component.hasMoreUsers).toBeFalse();
  });

  it('ignores a late response after closing details', async () => {
    const pending = component.showUsers(row);
    const request = http.expectOne(req => req.url.endsWith('/interactions'));
    component.closeDetails();
    request.flush({ data: { likes: 12, totalSaves: 1, users: [{ uid: 'u1' }], nextCursor: null } });
    await pending;
    expect(component.selected).toBeNull();
    expect(component.users).toEqual([]);
  });
});
