// Ambient type declarations for @threegpu/fiber cross-platform TS sources on web
declare module "react-native" {
  export const Platform: { OS: string; select: <T>(obj: Record<string, T>) => T };
  export const PixelRatio: { get: () => number };
  export const Image: { resolveAssetSource?: (src: unknown) => { uri?: string } | null };
  export const View: any;
  export const StyleSheet: any;
  export const AppState: any;
  export const PanResponder: any;
  export type GestureResponderHandlers = any;
  export type ViewProps = any;
  export type StyleProp<T = any> = T;
  export type ViewStyle = any;
  export type LayoutChangeEvent = any;
}

declare module "react-native-webgpu" {
  export type NativeCanvas = any;
  export type RNCanvasContext = any;
  export type CanvasRef = any;
  export const Canvas: any;
}

declare module "expo-asset" {
  export const Asset: any;
}

interface GPUCanvasContext {
  getCurrentTexture?: () => any;
  configure?: (config: any) => void;
  unconfigure?: () => void;
}

declare function require(id: string): any;

declare module "@threegpu/fiber" {
  export const Canvas: any;
  export const Sky: any;
  export const Environment: any;
  export const Effects: any;
  export const Model: any;
}

declare module "@threegpu/ocean-fft" {
  export interface CascadeOutput {
    displacement: any;
    derivatives: any;
    lengthScale: number;
  }
  export interface OceanFFTConfig {
    resolution: number;
    cascadeCount: number;
    windSpeed: number;
    windDirection: number;
    fetch: number;
    depth: number;
    swell: number;
    swellDirection: number;
    directionality: number;
    amplitude: number;
    choppiness: number;
    foamDecay: number;
  }
  export const FFT_DEFAULTS: OceanFFTConfig;
  export class OceanFFT {
    cascadeOutputs: CascadeOutput[];
    constructor(gl: any, config: OceanFFTConfig);
    initSpectrum(): Promise<void>;
    updateSpectrum(partial: Partial<OceanFFTConfig>): void;
    evolve(elapsedTime: number, delta: number): void;
    dispose(): void;
  }
}

declare module "@threegpu/ocean-material" {
  import type { DataTexture } from "three/webgpu";
  export function makeDetailTexture(size?: number, octaves?: number): DataTexture;
  export function makeWaterNormals(size?: number, octaves?: number): DataTexture;
}
