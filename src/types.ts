export type { Entry } from '../api/feed';
export type { Art } from '../api/art';

export type StyleId = 'index' | 'marquee';
export type SourceKind = 'photo' | 'backdrop' | 'poster' | 'flat';
export type Field = 'rating' | 'review' | 'date' | 'year' | 'director' | 'rewatch' | 'liked' | 'username' | 'logo';

/** Position of the artwork: offset of its centre from the frame centre, zoom over "just covers", radians. */
export interface Transform { x: number; y: number; zoom: number; angle: number }
export interface Adjust { dim: number; blur: number; grain: number; mono: number; tint: number }

export interface Draft {
  style: StyleId;
  source: SourceKind;
  path: string | null;
  transform: Transform;
  adjust: Adjust;
  textColor: 'auto' | 'light' | 'dark';
  accent: string | null;
  show: Record<Field, boolean>;
  review: string;
  mini: boolean;
  miniAt: { x: number; y: number } | null;
}
