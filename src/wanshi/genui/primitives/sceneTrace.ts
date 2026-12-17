// Sample both axes in the same frame as the scene. No eval, DOM, extra clock,
// or writes to parameters. A pole invalidates a line instead of silently
// connecting two points across a discontinuity.
import { SCENE_LIMITS as L } from '../schema/scene';
import { evalSceneExpr, prepareTraceAxis } from './sceneMath';
import { sceneCoord } from './sceneGeometry';

export type TraceBudget = { samples:number; ops:number };
export function traceBudget():TraceBudget {
  return { samples:L.traceFrameSamples, ops:L.traceFrameOps };
}

export function traceCoords(
  parts:readonly string[], vars:Record<string,number>, frame:TraceBudget,
):number[] | null {
  if (parts.length !== 5 || frame.samples < 2 || frame.ops < 5) return null;
  const cost = { remaining:0, strict:true };
  const local:Record<string,number> = { ...vars };
  function evaluate(token:string):number|null {
    const allowance = Math.min(frame.ops,256);
    if (!allowance) return null;
    cost.remaining = allowance;
    const value = evalSceneExpr(token,local,0,cost);
    frame.ops -= allowance - Math.max(0,cost.remaining);
    return value;
  }
  const count = evaluate(parts[1]!);
  if (count === null || !Number.isInteger(count) || count < 2 ||
      count > L.traceSamples || count > frame.samples || count * 2 > frame.ops) return null;
  local.u=0;
  // Evaluate each regular plan with the same node budget as the fallback.
  const xAxis = count >= 8 ? prepareTraceAxis(parts[2]!,local) : undefined;
  const yAxis = count >= 8 ? prepareTraceAxis(parts[3]!,local) : undefined;
  if (xAxis && yAxis && count * (xAxis.cost + yAxis.cost) > frame.ops) return null;
  function sample(axis:typeof xAxis,token:string):number|null {
    if(!axis)return evaluate(token);
    if(frame.ops<axis.cost)return null;
    frame.ops-=axis.cost;
    return axis.at(local.u!);
  }
  const coords:number[] = [];
  for (let j=0; j<count; j++) {
    local.u = j/(count-1);
    frame.samples--;
    const x = sample(xAxis,parts[2]!);
    if (!sceneCoord(x)) return null;
    const y = sample(yAxis,parts[3]!);
    if (!sceneCoord(y)) return null;
    coords.push(x,y);
  }
  return coords;
}
