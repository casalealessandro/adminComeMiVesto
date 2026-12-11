import { authGuard } from '../../auth.guard';
import { routes } from '../../app.routes';
import { comeMiVestoNavigation } from '../../app-navigation';
import { AiOutfitGeneratorPageComponent } from './ai-outfit-generator-page.component';

describe('AI outfit generator navigation', () => {
  it('registers a dedicated protected page and a single sidebar entry', () => {
    const route = routes.find(item => item.path === 'ai-outfit-generator');
    expect(route?.component).toBe(AiOutfitGeneratorPageComponent);
    expect(route?.canActivate).toContain(authGuard);
    const entries = comeMiVestoNavigation.filter(item => item.path === route?.path);
    expect(entries.length).toBe(1);
    expect(entries[0].label).toBe('Generazione outfit AI');
  });

  it('redirects the legacy catalog URL instead of mounting the generator there', () => {
    const catalog = routes.find(item => item.path === 'affiliate-catalog');
    const legacy = catalog?.children?.find(item => item.path === 'outfit-preview');
    expect(legacy?.redirectTo).toBe('/ai-outfit-generator');
    expect(legacy?.pathMatch).toBe('full');
    expect(legacy?.component).toBeUndefined();
  });
});
