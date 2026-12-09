import { TestBed } from '@angular/core/testing';
import { Router } from '@angular/router';

import { OutfitsComponent } from './outfits.component';
import { OutfitsGridProvider } from './outfits-grid.provider';
import { OutfitsService } from '../../services/outfit.service';
import { AuthService } from '../../services/auth.service';
import { FormService } from '../../services/form.service';

describe('OutfitsComponent', () => {
  let component: OutfitsComponent;

  beforeEach(async () => {
    await TestBed.configureTestingModule({
      imports: [OutfitsComponent],
      providers: [
        { provide: OutfitsGridProvider, useValue: { load: jasmine.createSpy('load'), deleteMany: jasmine.createSpy('deleteMany') } },
        { provide: AuthService, useValue: { isAdmin: () => true } },
        { provide: OutfitsService, useValue: {
          previewOutfitNotification: jasmine.createSpy('previewOutfitNotification'),
          sendOutfitNotification: jasmine.createSpy('sendOutfitNotification')
        } },
        { provide: FormService, useValue: { getData: () => Promise.resolve([]) } },
        { provide: Router, useValue: { navigate: jasmine.createSpy('navigate') } }
      ]
    }).overrideComponent(OutfitsComponent, { set: { template: '' } }).compileComponents();

    component = TestBed.createComponent(OutfitsComponent).componentInstance;
  });

  it('exposes the requested outfit columns in order', () => {
    expect(component.columns[0].data.map(column => column.colCaption)).toEqual([
      'Immagine', 'Titolo outfit', 'Stile', 'Occasione', 'Utente',
      'Creazione', 'Stato', 'Azioni', 'Modifica', 'Notifica'
    ]);
  });

  it('exposes a disabled delete action in the page toolbar before any outfit is selected', () => {
    expect(component.bulkDeleteToolbarButtons).toEqual([
      jasmine.objectContaining({
        name: 'bulkDeleteOutfits',
        text: 'Elimina selezionati (0)',
        disabled: true,
        visible: true,
      }),
    ]);
  });

  it('routes bulk deletion to the existing grid confirmation for loaded selected rows', () => {
    const grid = {
      isLoading: false,
      getSelectedRows: jasmine.createSpy('getSelectedRows').and.returnValue([{ id: 'outfit1' }, { id: 'outfit2' }]),
      confirmDeleteSelectedRows: jasmine.createSpy('confirmDeleteSelectedRows'),
      renderGrid: jasmine.createSpy('renderGrid'),
    };
    component.outfitsGridView = grid as any;
    const action = component.bulkDeleteToolbarButtons[0];
    expect(action.text).toBe('Elimina selezionati (2)');
    expect(action.disabled).toBeFalse();
    component.eventToolbarOutfit({ name: 'bulkDeleteOutfits' });
    expect(grid.confirmDeleteSelectedRows).toHaveBeenCalledTimes(1);
  });

  it('does not submit a bulk delete beyond the backend 100-ID limit', () => {
    const grid = {
      isLoading: false,
      getSelectedRows: jasmine.createSpy('getSelectedRows').and.returnValue(
        Array.from({ length: 101 }, (_, index) => ({ id: `outfit${index}` }))
      ),
      confirmDeleteSelectedRows: jasmine.createSpy('confirmDeleteSelectedRows'),
      renderGrid: jasmine.createSpy('renderGrid'),
    };
    component.outfitsGridView = grid as any;
    expect(component.bulkDeleteToolbarButtons[0].disabled).toBeTrue();
    component.eventToolbarOutfit({ id: 'bulkDeleteOutfits' });
    expect(grid.confirmDeleteSelectedRows).not.toHaveBeenCalled();
    expect(component.error).toContain('100');
  });

  it('opens the interactions tab only for administrators', () => {
    component.showTab('interactions');
    expect(component.activeTab).toBe('interactions');
    spyOn(component.auth, 'isAdmin').and.returnValue(false);
    component.showTab('outfits');
    component.showTab('interactions');
    expect(component.activeTab).toBe('outfits');
  });

  it('has the three domain actions in a single menu', () => {
    expect(component.menuActions.map(action => action.nameEvent))
      .toEqual(['approve', 'toggleSuspend', 'deleteOutfit']);
  });
  it('previews gender-specific recipients and sends only on explicit confirmation', async () => {
    const service = TestBed.inject(OutfitsService);
    const preview = service.previewOutfitNotification as jasmine.Spy;
    const send = service.sendOutfitNotification as jasmine.Spy;
    preview.and.resolveTo({ gender: 'D', recipientCount: 2, deviceCount: 3, canSend: true, delivery: null });
    send.and.resolveTo({ recipientCount: 2, deviceCount: 3, successCount: 3, failureCount: 0, sentAt: 123 });
    await component.openNotification({ id: 'look', title: 'Look', status: 'approved', gender: 'U' } as any);
    expect(preview).toHaveBeenCalledOnceWith('look');
    expect(send).not.toHaveBeenCalled();
    expect(component.canSendOutfitNotification).toBeTrue();
    component.notificationTitle = '  Nuovo look  ';
    await component.sendOutfitNotification();
    expect(send).toHaveBeenCalledOnceWith('look', jasmine.objectContaining({ title: 'Nuovo look', gender: 'D' }));
    expect(component.notificationResult?.successCount).toBe(3);
    await component.sendOutfitNotification();
    expect(send).toHaveBeenCalledTimes(1);
  });

  it('blocks non-admins, unapproved outfits and already attempted notifications', async () => {
    const service = TestBed.inject(OutfitsService);
    const preview = service.previewOutfitNotification as jasmine.Spy;
    const send = service.sendOutfitNotification as jasmine.Spy;
    const item = { id: 'look', status: 'approved' } as any;
    spyOn(component.auth, 'isAdmin').and.returnValue(false);
    await component.openNotification(item);
    expect(preview).not.toHaveBeenCalled();
    (component.auth.isAdmin as jasmine.Spy).and.returnValue(true);
    await component.openNotification({ ...item, status: 'pending' });
    expect(preview).not.toHaveBeenCalled();
    preview.and.resolveTo({ gender: 'U', recipientCount: 0, deviceCount: 0, canSend: false, delivery: { status: 'SENT' } });
    await component.openNotification(item);
    expect(component.canSendOutfitNotification).toBeFalse();
    await component.sendOutfitNotification();
    expect(send).not.toHaveBeenCalled();
  });

});
