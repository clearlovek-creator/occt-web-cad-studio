import test from "node:test";
import assert from "node:assert/strict";
import {configureHfem3dInput,hfem3dFrequencies} from "../shared/hfem3d-sweep.mjs";

test("discrete sweep includes endpoints and rejects ambiguous frequency grids",()=>{
  const config={kind:"linear",startHz:4.5e9,stopHz:5.5e9,points:3};
  const original={spec:{frequency_hz:4.951e9},mesh:"example"};
  const configured=configureHfem3dInput(original,config);
  assert.deepEqual(configured.frequencies,[4.5e9,5e9,5.5e9]);
  assert.deepEqual(configured.input.spec.sweep,{frequencies_hz:configured.frequencies});
  assert.deepEqual(original.spec,{frequency_hz:4.951e9});
  const single=configureHfem3dInput(original,{kind:"single"});
  assert.deepEqual(single.input,original);
  assert.deepEqual(single.frequencies,[original.spec.frequency_hz]);
  const log=hfem3dFrequencies({kind:"log",startHz:1e9,stopHz:1e11,points:3});
  assert.equal(log[0],1e9);assert.ok(Math.abs(log[1]-1e10)<.001);assert.equal(log[2],1e11);
  assert.deepEqual(hfem3dFrequencies({kind:"list",valuesHz:[4e9,4.5e9,7e9]}),[4e9,4.5e9,7e9]);
  for(const bad of [
    {kind:"list",valuesHz:[5e9,5e9]}, {kind:"list",valuesHz:[6e9,5e9]}, {kind:"list",valuesHz:[-1,5e9]},
    {...config,stopHz:config.startHz},{...config,points:202},{...config,points:2.2},{...config,stopHz:Infinity},
  ])assert.throws(()=>hfem3dFrequencies(bad),{code:"HFEM3D_SWEEP_INVALID"});
});
