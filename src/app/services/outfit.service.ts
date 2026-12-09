import { HttpClient, HttpParams } from '@angular/common/http';
import { inject, Injectable, signal } from '@angular/core';
import { environment } from '../../environments/environment';
import { Observable } from 'rxjs/internal/Observable';
import { lastValueFrom, map, timeout } from 'rxjs';
import { UserProfile } from '../interface/app.interface';
import { AngularFirestore } from '@angular/fire/compat/firestore';
import { getApp } from 'firebase/app';
import { getAuth } from 'firebase/auth';
import { getDownloadURL, getStorage, ref, uploadString } from 'firebase/storage';

export interface CatalogAdditionRequest {
  catalogProductId: string;
  role: string;
}

export interface CatalogReplacementRequest {
  index: number;
  expectedId: string;
  catalogProductId: string;
}

export interface OutfitNotificationPreview {
  gender: 'U' | 'D';
  recipientCount: number;
  deviceCount: number;
  canSend: boolean;
  delivery: {
    status: 'PROCESSING' | 'SENT' | 'EMPTY' | 'FAILED';
    startedAt: number;
    sentAt: number | null;
    recipientCount: number | null;
    deviceCount: number | null;
    successCount: number | null;
    failureCount: number | null;
  } | null;
}

export interface OutfitNotificationResult {
  recipientCount: number;
  deviceCount: number;
  successCount: number;
  failureCount: number;
  sentAt: number;
}

export interface outfit {
  userName: string;
  genderLabel?: string;
  seasonLabel?: string;
  occasionLabel?: string;
  id: any;
  title: string;
  description?: string;
  imageUrl: string;
  imageMayNotMatchProducts?: boolean;
  aiGenerated?: boolean;
  aiOutfitDraftId?: string;
  imageRegenerationStatus?: 'processing' | 'completed' | 'failed';
  imageRegenerationError?: string;
  imageRegenerationRequestedAt?: number;
  imageRegenerationCompletedAt?: number;
  imageRegenerationCount?: number;
  lastImageRegenerationUsage?: { totalTokens: number };
  updatedAt?: number;
  catalogReplacements?: CatalogReplacementRequest[];
  catalogAdditions?: CatalogAdditionRequest[];
  expectedUpdatedAt?: number;
  tags: Tag[];
  gender: string; // Assumendo che i valori possibili siano solo "man" o "woman"
  style: string; // Assumendo alcuni stili possibili
  occasion?: 'EVERYDAY' | 'OFFICE' | 'APERITIVO' | 'CEREMONY' | 'EVENING' | 'SPORT' | 'TRAVEL';
  season: string; // Assumendo alcune stagioni possibili
  color?: string;
  userId: any;
  visits?: number;
  likes?: number;
  createdAt?: any;
  editedAt?: any;
  outfitSubCategory?: any,
  outfitCategory?: any,
  status: 'approved' | 'rifiutato' | 'pending' | 'suspended';
  statusBeforeSuspension?: 'approved' | 'rifiutato' | 'pending';
  feedId?: any

}

export interface outfitCategories {

  id: any;
  imageUrl?: string;
  categoryName: string;
  parentCategory: any;
  status: any;
  order: number;
  gender: any;
  createdAt: number;
  editedAt?: number
}

export interface Tag {
  id: any;
  catalogProductId?: string;
  role?: string;
  price?: number;
  name: string;
  x: number;
  y: number;
  link?: string;
  color: string;
  brend?: string;
  outfitCategory: string;
  outfitSubCategory?: string;
  prezzo?: number;
  imageUrl?: string;
  images?: string[]
}[]


export interface FireBaseConditions {
  field: string;
  operator: string;
  value: any
}[]

export interface FireBaseOrderBy {
  field: string;
  by: 'asc' | 'desc'
}[]


@Injectable({
  providedIn: 'root'
})



export class OutfitsService {



  api = environment.BASE_API_URL

  isLoginUser: boolean = false; // set null initial value
  sessionToken: any;
  firestore = inject(AngularFirestore);
  httpClient = inject(HttpClient)
  backendBase = environment.apiBaseUrl
  resultsSignal = signal<any[]>([]);
  pagination = signal({ page: 1, limit: 10, total: 0 });

  // Definizione di un signal con un array vuoto come valore iniziale
  mySignal = signal<any[]>([]);

  // Metodo per aggiornare il valore del signal
  setMySignal(data: any[]) {
    this.mySignal.set(data);
  }

  // Getter per ottenere il valore corrente del signal
  getMySignal() {
    return this.mySignal();
  }

  async previewOutfitNotification(id: string): Promise<OutfitNotificationPreview> {
    const response = await lastValueFrom(this.httpClient.get<{ data: OutfitNotificationPreview }>(
      `${this.backendBase}/admin/outfits/${encodeURIComponent(id)}/notification`
    ));
    return response.data;
  }

  async sendOutfitNotification(id: string, input: { title: string; body: string; gender: 'U' | 'D' }): Promise<OutfitNotificationResult> {
    const response = await lastValueFrom(this.httpClient.post<{ data: OutfitNotificationResult }>(
      `${this.backendBase}/admin/outfits/${encodeURIComponent(id)}/notification`, input
    ));
    return response.data;
  }

  async getAdminOutfits(filters: Record<string, string> = {}, page = 1, limit = 10): Promise<outfit[]> {
    let params = new HttpParams().set('page', page).set('limit', limit);
    Object.entries(filters).forEach(([key, value]) => { if (value) params = params.set(key, value); });
    const response = await lastValueFrom(this.httpClient.get<any>(`${this.backendBase}/gen/outfits`, { params }).pipe(timeout(20000)));
    const results = response.data || [];
    this.pagination.set(response.pagination || { page, limit, total: results.length });
    this.resultsSignal.set(results);
    return results;
  }

  async getAdminOutfitUser(userId: string): Promise<UserProfile[]> {
    const response = await lastValueFrom(this.httpClient.get<any>(`${this.backendBase}/user/user-profile/${encodeURIComponent(userId)}`));
    return [response.data || response];
  }

  async getAdminOutfitById(outfitId: string): Promise<outfit[]> {
    const response = await lastValueFrom(this.httpClient.get<any>(`${this.backendBase}/gen/outfits/${encodeURIComponent(outfitId)}`));
    return [response.data || response];
  }

  /**
   * Firebase Storage is the source of truth for uploaded image bytes.
   * Only new data URLs are uploaded; existing HTTP(S) URLs are left intact.
   * Keep this explicit in the admin save flow to avoid mutating fetched outfits.
   */
  async prepareOutfitImagesForSave(data: Partial<outfit>): Promise<Partial<outfit>> {
    const user = getAuth(getApp()).currentUser;
    const imageSources = [
      data.imageUrl,
      ...(data.tags || []).flatMap(tag => [
        tag.imageUrl,
        ...(Array.isArray(tag.images) ? tag.images : []),
      ]),
    ];
    if (!imageSources.some(value => typeof value === 'string' && value.startsWith('data:'))) {
      return data;
    }
    if (!user) throw new Error('Sessione Firebase assente: impossibile caricare le immagini.');

    const storage = getStorage(getApp());
    const uploaded = new Map<string, string>();
    const uploadImage = async (source: string | undefined): Promise<string | undefined> => {
      if (typeof source !== 'string' || !source.startsWith('data:')) return source;
      const previous = uploaded.get(source);
      if (previous) return previous;
      const match = /^data:(image\/(?:png|jpeg|webp|gif));base64,([A-Za-z0-9+/=]+)$/.exec(source);
      if (!match) throw new Error('Formato immagine non valido. Sono accettate immagini PNG, JPEG, WebP o GIF.');
      const extension = match[1] === 'image/jpeg' ? 'jpg' : match[1].split('/')[1];
      const filename = `outfits/${user.uid}/admin-${Date.now()}-${crypto.randomUUID()}.${extension}`;
      const storageRef = ref(storage, filename);
      await uploadString(storageRef, source, 'data_url', { contentType: match[1] });
      const url = await getDownloadURL(storageRef);
      uploaded.set(source, url);
      return url;
    };

    const imageUrl = await uploadImage(data.imageUrl);
    const tags = data.tags ? [] as Tag[] : undefined;
    if (tags) {
      for (const tag of data.tags || []) {
        tags.push({
          ...tag,
          imageUrl: await uploadImage(tag.imageUrl),
          ...(Array.isArray(tag.images)
            ? { images: await Promise.all(tag.images.map(image => uploadImage(image).then(url => url || ''))) }
            : {}),
        });
      }
    }
    return {
      ...data,
      ...(imageUrl !== undefined ? { imageUrl } : {}),
      ...(tags ? { tags } : {}),
    };
  }

  async createAdminOutfit(data: any): Promise<boolean> {
    const body = this.createDto(data);
    await lastValueFrom(this.httpClient.post(`${this.backendBase}/gen/outfits`, body));
    return true;
  }

  async updateAdminOutfit(id: string, data: Partial<outfit>): Promise<boolean> {
    const body = this.updateDto(data);
    await lastValueFrom(this.httpClient.put(`${this.backendBase}/gen/outfits/${encodeURIComponent(id)}`, body));
    return true;
  }

  /** Only a click on Rigenera immagine calls the paid backend route. */
  async regeneratePublishedOutfitImage(id: string): Promise<outfit> {
    const response = await lastValueFrom(
      this.httpClient.post<{ data: outfit }>(
        `${this.backendBase}/admin/outfits/${encodeURIComponent(id)}/regenerate-image`, {},
      ).pipe(timeout(220000)),
    );
    return response.data;
  }

  async deleteAdminOutfit(id: string): Promise<boolean> {
    await lastValueFrom(this.httpClient.delete(`${this.backendBase}/gen/outfits/${encodeURIComponent(id)}`));
    return true;
  }

  private createDto(data: any): any {
    const allowed = ['title', 'description', 'imageUrl', 'tags', 'gender', 'style', 'season', 'occasion', 'color', 'outfitCategory', 'outfitSubCategory', 'userId'];
    return Object.fromEntries(allowed.filter(key => data[key] !== undefined).map(key => [key, data[key]]));
  }

  private updateDto(data: any): any {
    const allowed = ['title', 'description', 'imageUrl', 'tags', 'gender', 'style', 'season', 'occasion', 'color', 'outfitCategory', 'outfitSubCategory', 'status', 'catalogReplacements', 'catalogAdditions', 'expectedUpdatedAt'];
    return Object.fromEntries(allowed.filter(key => data[key] !== undefined).map(key => [key, data[key]]));
  }

  async getOutfits(conditions?: FireBaseConditions[], orderBy?: FireBaseOrderBy[]): Promise<outfit[]> {

    let query: any = this.firestore.collection('outfits').ref;

    if (conditions) {
      // Applica tutte le condizioni alla query
      conditions.forEach(condition => {

        query = query.where(condition.field, condition.operator, condition.value);
        //console.log('conditions-->',query)
      });
    }

    if (orderBy) {
      // Applica l'ordinamento alla query
      orderBy.forEach(order => {
        query = query.orderBy(order.field, order.by);
      });
    }

    // Imposta il limite a 10
    //query = query.limit(10);
    try {

      const querySnapshot = await query.get();

      const results = querySnapshot.docs.map((doc: any) => doc.data());
      this.resultsSignal = signal<any[]>(results);
      return results;  // Usa `of` per restituire un Observable
    } catch (error) {
      console.error('Error getting filtered collection:', error);
      return [];  // Usa `of` per restituire un Observable
    }



    /*    return this.firestore.collection('outfits').valueChanges().pipe(

         map((users: any[]) => {
           return users

         })
       ); */
  }

  async saveOutfitCollection(nameDoc: string | undefined, data: any, reget: boolean = true): Promise<boolean> {

    try {
      const Collection = await this.firestore.collection('outfits')
      if (!nameDoc) {
        Collection.add(data);
        if (reget) {
          this.getOutfits()
        }

        return true
      } else {
        Collection.doc(nameDoc).set(data);
        if (reget) {
          this.getOutfits()
        }

        return true
      }

    } catch (error) {


      return false
    }
  }

  /**Categorie Outfits**/


  getOutFitCategories(idParent?: string): Observable<outfitCategories[]> {
    const url = idParent
      ? `${this.backendBase}/gen/outfitCategories/${encodeURIComponent(idParent)}`
      : `${this.backendBase}/gen/outfitCategories`;
    return this.httpClient.get<any>(url).pipe(map(response => response.data || response));
  }

  async updateOutfitCategories(categoryId: string, data: Partial<outfitCategories>): Promise<boolean> {
    const { id, createdAt, editedAt, ...candidate } = data;
    const allowed = ['categoryName', 'parentCategory', 'status', 'order', 'gender', 'imageUrl'];
    const body = Object.fromEntries(allowed.filter(key => (candidate as any)[key] !== undefined).map(key => [key, (candidate as any)[key]]));
    await lastValueFrom(this.httpClient.put(`${this.backendBase}/gen/outfitCategory/${encodeURIComponent(categoryId)}`, body));
    return true;
  }

  async saveOutfitCategories(data: outfitCategories): Promise<boolean> {
    const allowed = ['id', 'categoryName', 'parentCategory', 'status', 'order', 'gender', 'imageUrl'];
    const body = Object.fromEntries(allowed.filter(key => (data as any)[key] !== undefined).map(key => [key, (data as any)[key]]));
    await lastValueFrom(this.httpClient.post(`${this.backendBase}/gen/outfitCategories`, body));
    return true;
  }

  async removeOutfitCategories(id: string): Promise<boolean> {
    await lastValueFrom(this.httpClient.delete(`${this.backendBase}/gen/outfitCategory/${encodeURIComponent(id)}`));
    return true;
  }


  /**Promise**/

  async getFilteredCollection(collection: string, conditions?:FireBaseConditions[],orderBy?:any[]): Promise<any[]> {

    let query: any = this.firestore.collection(collection).ref;

    if(conditions){
      // Applica tutte le condizioni alla query
      conditions.forEach(condition => {

        query = query.where(condition.field, condition.operator, condition.value);
        //console.log('conditions-->',query)
      });
    }

    if(orderBy){
      // Applica l'ordinamento alla query
      orderBy.forEach(order => {
        query = query.orderBy(order.field, order.by);
      });
    }


    try {

      const querySnapshot = await query.get();

      const results = querySnapshot.docs.map((doc: any) => doc.data());
      //this.resultsSignal.set(results);
      this.resultsSignal = signal<any[]>(results);
      return results;
    } catch (error) {
      console.error('Error getting filtered collection:', error);
      return [];
    }



  }


}
