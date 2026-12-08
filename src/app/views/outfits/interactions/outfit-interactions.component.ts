import { CommonModule } from '@angular/common';
import { HttpClient, HttpParams } from '@angular/common/http';
import { Component, inject, OnDestroy, OnInit } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { firstValueFrom, timeout } from 'rxjs';
import { environment } from '../../../../environments/environment';
import { outfit } from '../../../services/outfit.service';
import { OutfitsGridProvider } from '../outfits-grid.provider';

interface SavedUser {
  uid: string;
  displayName: string;
  isOwner: boolean;
}
interface InteractionPage {
  likes: number;
  totalSaves?: number;
  users: SavedUser[];
  nextCursor: string | null;
}

@Component({
  selector: 'app-outfit-interactions',
  standalone: true,
  imports: [CommonModule, FormsModule],
  templateUrl: './outfit-interactions.component.html',
  styleUrl: './outfit-interactions.component.scss',
})
export class OutfitInteractionsComponent implements OnInit, OnDestroy {
  private readonly provider = inject(OutfitsGridProvider);
  private readonly http = inject(HttpClient);
  private listVersion = 0;
  private detailVersion = 0;
  private continuation: unknown;
  private nextCursor: string | null = null;
  private appliedSearch = '';

  rows: outfit[] = [];
  search = '';
  sort: 'desc' | 'asc' = 'desc';
  loading = false;
  hasMore = false;
  error = '';
  selected: outfit | null = null;
  users: SavedUser[] = [];
  totalSaves: number | null = null;
  detailLikes: number | null = null;
  detailLoading = false;
  detailError = '';

  get hasMoreUsers(): boolean { return this.nextCursor !== null; }

  ngOnInit(): void { void this.reload(); }
  ngOnDestroy(): void { this.listVersion++; this.detailVersion++; }

  likes(value: unknown): number {
    const count = typeof value === 'number' || typeof value === 'string' ? Number(value) : 0;
    return Number.isFinite(count) && count >= 0 ? Math.floor(count) : 0;
  }

  async reload(): Promise<void> {
    this.appliedSearch = this.search.trim();
    this.rows = [];
    this.continuation = undefined;
    this.hasMore = false;
    this.closeDetails();
    await this.load(false);
  }

  async loadMore(): Promise<void> {
    if (this.loading || !this.hasMore) return;
    await this.load(true);
  }

  private async load(append: boolean): Promise<void> {
    const version = ++this.listVersion;
    this.loading = true;
    this.error = '';
    try {
      const result = await this.provider.load({
        pageSize: 50,
        ...(append ? { continuation: this.continuation } : {}),
        ...(this.appliedSearch ? { search: {
          value: this.appliedSearch,
          conditions: [{ field: 'title', operator: 'contains', value: this.appliedSearch }],
        } } : {}),
        sort: [{ field: 'likes', direction: this.sort }],
      });
      if (version !== this.listVersion) return;
      this.rows = [...new Map([...this.rows, ...result.items].map(row => [String(row.id), row])).values()];
      this.continuation = result.continuation;
      this.hasMore = result.hasMore;
    } catch {
      if (version === this.listVersion) this.error = 'Impossibile caricare gli outfit. Riprova.';
    } finally {
      if (version === this.listVersion) this.loading = false;
    }
  }

  async showUsers(row: outfit): Promise<void> {
    this.closeDetails();
    this.selected = row;
    await this.loadUsers(false);
  }

  closeDetails(): void {
    this.detailVersion++;
    this.selected = null;
    this.users = [];
    this.totalSaves = null;
    this.detailLikes = null;
    this.detailError = '';
    this.detailLoading = false;
    this.nextCursor = null;
  }

  async moreUsers(): Promise<void> {
    if (this.detailLoading || !this.hasMoreUsers) return;
    await this.loadUsers(true);
  }

  async retryUsers(): Promise<void> {
    if (this.detailLoading || !this.selected) return;
    await this.loadUsers(this.nextCursor !== null);
  }

  private async loadUsers(append: boolean): Promise<void> {
    if (!this.selected) return;
    const id = String(this.selected.id);
    const version = ++this.detailVersion;
    this.detailLoading = true;
    this.detailError = '';
    try {
      const params = append && this.nextCursor ? new HttpParams().set('cursor', this.nextCursor) : new HttpParams();
      const result = await firstValueFrom(this.http.get<{ data: InteractionPage }>(
        `${environment.apiBaseUrl}/admin/outfits/${encodeURIComponent(id)}/interactions`, { params },
      ).pipe(timeout(20000)));
      if (version !== this.detailVersion) return;
      const data = result.data;
      this.detailLikes = data.likes;
      if (data.totalSaves !== undefined) this.totalSaves = data.totalSaves;
      this.users = [...new Map([...this.users, ...data.users].map(user => [user.uid, user])).values()];
      this.nextCursor = data.nextCursor;
    } catch {
      if (version === this.detailVersion) this.detailError = 'Impossibile caricare gli utenti che hanno salvato l’outfit.';
    } finally {
      if (version === this.detailVersion) this.detailLoading = false;
    }
  }
}
