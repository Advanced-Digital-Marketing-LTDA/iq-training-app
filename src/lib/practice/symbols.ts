export interface Symbol {
  name: string;
  /** Drawn within 1 of the middle. */
  path: string;
}

/** Symbols that look different at every angle. The first five are the shapes of a figure. */
export const TURNING: readonly Symbol[] = [
  { name: 'arrow', path: 'M0,-1 L0.8,0 L0.3,0 L0.3,1 L-0.3,1 L-0.3,0 L-0.8,0 Z' },
  { name: 'L', path: 'M-0.65,-1 L0,-1 L0,0.35 L0.75,0.35 L0.75,1 L-0.65,1 Z' },
  { name: 'triangle', path: 'M0,-1 L0.55,0.9 L-0.55,0.9 Z' },
  { name: 'half circle', path: 'M-0.95,0.4 A0.95,0.95 0 0 1 0.95,0.4 Z' },
  { name: 'circle with a notch', path: 'M0,0 L0.6,-0.7 A0.92,0.92 0 1 1 -0.6,-0.7 Z' },
  { name: 'T', path: 'M-0.9,-0.9 L0.9,-0.9 L0.9,-0.3 L0.3,-0.3 L0.3,0.9 L-0.3,0.9 L-0.3,-0.3 L-0.9,-0.3 Z' }
];

/** Symbols that look the same after any quarter turn. */
export const STEADY: readonly Symbol[] = [
  { name: 'disc', path: 'M-0.8,0 A0.8,0.8 0 1 1 0.8,0 A0.8,0.8 0 1 1 -0.8,0 Z' },
  { name: 'ring', path: 'M-0.9,0 A0.9,0.9 0 1 1 0.9,0 A0.9,0.9 0 1 1 -0.9,0 Z M-0.5,0 A0.5,0.5 0 1 0 0.5,0 A0.5,0.5 0 1 0 -0.5,0 Z' },
  { name: 'square', path: 'M-0.75,-0.75 H0.75 V0.75 H-0.75 Z' },
  { name: 'plus', path: 'M-0.25,-0.9 H0.25 V-0.25 H0.9 V0.25 H0.25 V0.9 H-0.25 V0.25 H-0.9 V-0.25 H-0.25 Z' },
  { name: 'cross', path: 'M-0.9,-0.55 L-0.55,-0.9 L0,-0.35 L0.55,-0.9 L0.9,-0.55 L0.35,0 L0.9,0.55 L0.55,0.9 L0,0.35 L-0.55,0.9 L-0.9,0.55 L-0.35,0 Z' },
  { name: 'frame', path: 'M-0.9,-0.9 H0.9 V0.9 H-0.9 Z M-0.6,-0.6 V0.6 H0.6 V-0.6 Z' }
];
