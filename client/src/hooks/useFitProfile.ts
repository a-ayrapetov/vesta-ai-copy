import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import type { FashionOutfit } from '@/lib/types';
import type {
  BodyProfileInput,
  BodyShape,
  FitPreference,
  HeightBand,
  ProfileAudience,
  VerticalProportion,
} from '@shared/bodyProfile';

export interface FitProfile {
  audience: ProfileAudience;
  shape: BodyShape | null;
  shapeLabel: string | null;
  shapeSummary: string | null;
  heightCm: number | null;
  heightBand: HeightBand | null;
  heightBandLabel: string | null;
  measurements: { bust?: number; waist?: number; hips?: number };
  verticalProportion: VerticalProportion | null;
  fitPreference: FitPreference | null;
  source: 'photo' | 'measurements' | 'manual';
  confidence: 'low' | 'medium' | 'high' | null;
  observation: string | null;
  guidelines: string[];
  updatedAt: string;
}

export interface FitPick extends FashionOutfit {
  category: string;
  fitReasons: string[];
  fitTags: string[];
}

const PROFILE_KEY = ['/api/body-profile'];
const picksKey = (category: string) => ['/api/body-profile/recommendations', category];

/** fetch that turns the server's `{ message }` into the Error text the UI shows. */
async function call<T>(method: string, url: string, body?: unknown): Promise<T> {
  const res = await fetch(url, {
    method,
    headers: body ? { 'Content-Type': 'application/json' } : {},
    body: body ? JSON.stringify(body) : undefined,
    credentials: 'include',
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data?.message || `Request failed (${res.status})`);
  return data as T;
}

export function useFitProfile() {
  const queryClient = useQueryClient();

  const profileQuery = useQuery({
    queryKey: PROFILE_KEY,
    queryFn: () => call<{ profile: FitProfile | null }>('GET', '/api/body-profile').then((d) => d.profile),
  });

  const onSaved = (data: { profile: FitProfile | null }) => {
    queryClient.setQueryData(PROFILE_KEY, data.profile);
    queryClient.invalidateQueries({ queryKey: ['/api/body-profile/recommendations'] });
  };

  const save = useMutation({
    mutationFn: (input: BodyProfileInput) =>
      call<{ profile: FitProfile }>('PUT', '/api/body-profile', input),
    onSuccess: onSaved,
  });

  const remove = useMutation({
    mutationFn: () => call<{ removed: boolean }>('DELETE', '/api/body-profile'),
    onSuccess: () => onSaved({ profile: null }),
  });

  return {
    profile: profileQuery.data ?? null,
    isLoading: profileQuery.isLoading,
    isError: profileQuery.isError,
    save,
    remove,
  };
}

export function useFitPicks(category: string, enabled: boolean) {
  return useQuery({
    queryKey: picksKey(category),
    enabled,
    queryFn: () =>
      call<{ picks: FitPick[] }>(
        'GET',
        `/api/body-profile/recommendations?limit=12${category ? `&category=${category}` : ''}`,
      ).then((d) => d.picks),
  });
}
