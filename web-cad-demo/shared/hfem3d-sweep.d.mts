export type SweepSettings = {kind:"single"} | {kind:"linear"|"log";startHz:number;stopHz:number;points:number} | {kind:"list";valuesHz:number[]};
export type IntegrationLine = {port:string;start_mm:number[];end_mm:number[]};
export const MAX_HFEM3D_POINTS: number;
export function hfem3dFrequencies(config:SweepSettings|undefined,singleFrequency:number):number[];
