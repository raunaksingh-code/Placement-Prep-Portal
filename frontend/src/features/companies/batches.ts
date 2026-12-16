// PGDM 1 recruiting = summer internships; PGDM 2 = final placements.
// Companies are shown per batch so students don't mix the two up.

export type Batch = 'PGDM 1' | 'PGDM 2'

export const BATCHES: { id: Batch; title: string; subtitle: string }[] = [
  { id: 'PGDM 1', title: 'PGDM 1', subtitle: 'Summer internships' },
  { id: 'PGDM 2', title: 'PGDM 2', subtitle: 'Final placements' },
]

const STORAGE_KEY = 'ppp_company_batch'

export function isBatch(value: string | null | undefined): value is Batch {
  return value === 'PGDM 1' || value === 'PGDM 2'
}

/** Batch from the URL, else the one this viewer picked last, else PGDM 1. */
export function initialBatch(fromUrl: string | null): Batch {
  if (isBatch(fromUrl)) return fromUrl
  try {
    const saved = localStorage.getItem(STORAGE_KEY)
    if (isBatch(saved)) return saved
  } catch {
    /* storage unavailable */
  }
  return 'PGDM 1'
}

export function rememberBatch(batch: Batch) {
  try {
    localStorage.setItem(STORAGE_KEY, batch)
  } catch {
    /* storage unavailable */
  }
}

export function otherBatch(batch: Batch): Batch {
  return batch === 'PGDM 1' ? 'PGDM 2' : 'PGDM 1'
}

export function batchLabel(batch: Batch) {
  return BATCHES.find((b) => b.id === batch)!.subtitle
}
