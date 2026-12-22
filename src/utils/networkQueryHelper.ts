import { safeParseJsonResponse } from './safeJson';

export const STRICT_PAGE_LIMIT = 10;

export interface PaginatedResponse<T> {
  success: boolean;
  items: T[];
  page: number;
  limit: number;
  totalItems: number;
  totalPages: number;
  hasMore: boolean;
}

/**
 * Payload Trimming: Keeps only UI-rendered fields from raw records
 * to minimize mobile RAM consumption and JSON transfer size.
 */
export function trimPayloadFields<T extends Record<string, any>>(
  item: T,
  allowedFields: ReadonlyArray<keyof T | string>
): Partial<T> {
  if (!item || typeof item !== 'object') return {};
  const trimmed: Record<string, any> = {};
  for (let i = 0; i < allowedFields.length; i++) {
    const key = String(allowedFields[i]);
    if (Object.prototype.hasOwnProperty.call(item, key) && item[key] !== undefined) {
      trimmed[key] = item[key];
    }
  }
  return trimmed as Partial<T>;
}

/**
 * Enforces strict pagination (max 10 items per request) and optional payload field projection.
 */
export async function fetchPaginatedCollection<T extends Record<string, any>>(
  collectionName: 'students' | 'teachers' | 'classes' | 'subjects' | 'assessments' | 'feedbacks',
  options?: {
    page?: number;
    limit?: number;
    fields?: ReadonlyArray<string>;
    search?: string;
    kelas?: string;
    signal?: AbortSignal;
  }
): Promise<PaginatedResponse<T>> {
  const page = Math.max(1, Math.floor(options?.page || 1));
  const limit = Math.min(STRICT_PAGE_LIMIT, Math.max(1, Math.floor(options?.limit || STRICT_PAGE_LIMIT)));

  const params = new URLSearchParams();
  params.set('page', String(page));
  params.set('limit', String(limit));

  if (options?.fields && options.fields.length > 0) {
    params.set('fields', options.fields.join(','));
  }
  if (options?.search) {
    params.set('search', options.search.trim());
  }
  if (options?.kelas) {
    params.set('kelas', options.kelas.trim());
  }

  const res = await fetch(`/api/paginated/${encodeURIComponent(collectionName)}?${params.toString()}`, {
    method: 'GET',
    headers: { Accept: 'application/json' },
    signal: options?.signal,
  });

  const parsed = await safeParseJsonResponse(res, `data ${collectionName}`);
  if (!parsed.ok) {
    throw new Error(parsed.error || `HTTP ${res.status} saat memuat ${collectionName}`);
  }
  const payload = parsed.data;
  const rawItems: T[] = Array.isArray(payload?.items) ? payload.items.slice(0, STRICT_PAGE_LIMIT) : [];
  const items =
    options?.fields && options.fields.length > 0
      ? (rawItems.map((row) => trimPayloadFields(row, options.fields!)) as T[])
      : rawItems;

  return {
    success: Boolean(payload?.success),
    items,
    page: Number(payload?.page || page),
    limit,
    totalItems: Number(payload?.totalItems || items.length),
    totalPages: Number(payload?.totalPages || 1),
    hasMore: Boolean(payload?.hasMore),
  };
}
