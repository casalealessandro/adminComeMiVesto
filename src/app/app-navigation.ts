import { NavigationItem } from './core/public-api';

export const comeMiVestoNavigation: readonly NavigationItem[] = [
  { path: 'dashboard', label: 'Dashboard', icon:'mdi mdi-view-dashboard-outline' },
  { path: 'utenti', label:'Utenti Registrati',icon:'mdi mdi-account-multiple-outline' },

  { path: 'form-list', label:'Gestione form e viste',icon:'mdi mdi-cog-outline' },
  { path: 'outfit-list', label:'Lista outfit ',icon:'mdi mdi-wardrobe-outline' },
  { path: 'ai-outfit-generator', label:'Generazione outfit AI',icon:'mdi mdi-auto-fix' },
  { path: 'outfit-category', label:'Lista categorie outfit ',icon:'mdi mdi-wardrobe-outline' },
  { path: 'colors', label:'Colori outfit',icon:'mdi mdi-palette-outline' },
  { path: 'styles', label:'Stili',icon:'mdi mdi-wardrobe-outline' },
  { path: 'occasions', label:'Occasioni outfit',icon:'mdi mdi-calendar-check-outline' },
  { path: 'reports', label:'Segnalazioni',icon:'mdi mdi-flag-outline' },
  { path: 'notifications', label:'Notifiche',icon:'mdi mdi-bell-outline' },
  { path: 'static-pages', label:'Pagine statiche',icon:'mdi mdi-file-document-outline' },
  { path: 'affiliate-catalog', label:'Catalogo Affiliati',icon:'mdi mdi-link-variant' },
  { path: 'outfit-product-list', label:'Gestione prodotti e feed',icon:'mdi mdi-tshirt-v-outline' },
];
