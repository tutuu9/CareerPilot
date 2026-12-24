'use client';
import { useMutation, useQuery, useQueryClient, type UseQueryResult } from '@tanstack/react-query';

export class ApiError extends Error {
  constructor(
    readonly code: string,
    readonly status: number,
    readonly details: Record<string, unknown> = {},
  ) {
    super(code);
  }
}

export async function api<T>(path: string, options: { method?: 'GET' | 'POST' | 'PUT' | 'DELETE'; body?: unknown } = {}): Promise<T> {
  const { method = 'GET', body } = options;
  const isForm = body instanceof FormData;
  let response: Response;
  try {
    response = await fetch(`/api${path}`, {
      method,
      credentials: 'same-origin',
      headers: { 'x-careerpilot': '1', ...(body !== undefined && !isForm ? { 'content-type': 'application/json' } : {}) },
      ...(body === undefined ? {} : { body: isForm ? body : JSON.stringify(body) }),
    });
  } catch {
    throw new ApiError('OFFLINE', 0);
  }
  const answer = (await response.json().catch(() => null)) as { code?: string; details?: Record<string, unknown> } | null;
  /* The proxy answers with plain text while the API is starting. */
  if (!response.ok) throw new ApiError(answer?.code ?? (response.status >= 500 ? 'OFFLINE' : 'BAD_REQUEST'), response.status, answer?.details);
  return answer as T;
}

export function useApi<T>(path: string | null, options: { refetchInterval?: number | false } = {}): UseQueryResult<T, ApiError> {
  return useQuery<T, ApiError>({ queryKey: [path], queryFn: () => api<T>(path!), enabled: path !== null, ...options });
}

/** Runs a change and refreshes everything on screen: on one computer that costs nothing. */
export function useAction<I = void, R = unknown>(action: (input: I) => Promise<R>, options: { onSuccess?: (result: R, input: I) => void } = {}) {
  const client = useQueryClient();
  return useMutation<R, ApiError, I>({
    mutationFn: action,
    onSuccess: async (result, input) => {
      options.onSuccess?.(result, input);
      await client.invalidateQueries();
    },
    onError: async (error) => {
      if (error.status === 401 && error.code === 'UNAUTHENTICATED') await client.invalidateQueries({ queryKey: ['/auth/state'] });
    },
  });
}

export const query = (values: Record<string, string | number | boolean | readonly string[] | undefined>): string => {
  const search = new URLSearchParams();
  for (const [key, value] of Object.entries(values)) {
    const text = Array.isArray(value) ? value.join(',') : String(value ?? '');
    if (text !== '') search.set(key, text);
  }
  return search.toString();
};
