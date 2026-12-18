import type { ReadingFilter } from './types';

export interface FilterOption {
  id: ReadingFilter;
  label: string;
  description: string;
}

export const FILTER_OPTIONS: readonly FilterOption[] = [
  {
    id: 'normal',
    label: 'Original',
    description: 'The page exactly as it was made',
  },
  {
    id: 'reading',
    label: 'Reading',
    description: 'Warm yellow paper, easy on the eyes',
  },
  {
    id: 'inverted',
    label: 'Inverted',
    description: 'Light text on a dark page',
  },
  {
    id: 'grayscale',
    label: 'Grayscale',
    description: 'Removes every trace of colour',
  },
];

export function isReadingFilter(value: unknown): value is ReadingFilter {
  return FILTER_OPTIONS.some((option) => option.id === value);
}

export function getFilterOption(id: ReadingFilter): FilterOption {
  return FILTER_OPTIONS.find((option) => option.id === id) ?? FILTER_OPTIONS[0];
}
