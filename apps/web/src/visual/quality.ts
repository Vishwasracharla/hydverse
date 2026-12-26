export type QualityName = 'low' | 'medium' | 'high';

export interface Quality {
  /** Shadow map size and the half-width of the area it covers, in metres */
  shadow: number;
  shadowReach: number;
  /** Metres to which trees use their detailed version. Other plants scale from it. */
  trees: number;
  /** Share of bushes and small plants drawn */
  plants: number;
  /** Metres of grass around the viewer */
  grass: number;
  /** Metres from the edge of a zone at which its finished version is loaded */
  finish: number;
  /** People on the footpaths around the player */
  walkers: number;
  anisotropy: number;
  smooth: boolean;
}

export const QUALITY: Record<QualityName, Quality> = {
  low: { shadow: 1024, shadowReach: 45, trees: 38, plants: 0.4, grass: 18, finish: 110, walkers: 10, anisotropy: 2, smooth: false },
  medium: { shadow: 2048, shadowReach: 75, trees: 70, plants: 0.75, grass: 34, finish: 230, walkers: 22, anisotropy: 4, smooth: true },
  high: { shadow: 4096, shadowReach: 120, trees: 120, plants: 1, grass: 48, finish: 380, walkers: 36, anisotropy: 8, smooth: true },
};
