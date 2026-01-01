import { inverse, solveLinear, transpose, matmul } from './linalg.mjs';

const MAX_ITERATIONS = 80;
const START_DAMPING = 1e-3;
const DAMPING_UP = 10;
const DAMPING_DOWN = 0.3;
const STEP_TOLERANCE = 1e-10;
const COST_TOLERANCE = 1e-12;
const DIFF_STEP = 1e-6;

function sumSquares(values) {
  let total = 0;
  for (const value of values) total += value * value;
  return total;
}

export function jacobian(residualFn, x, base = residualFn(x)) {
  const columns = x.map((value, j) => {
    const step = DIFF_STEP * Math.max(1, Math.abs(value));
    const shifted = [...x];
    shifted[j] = value + step;
    const moved = residualFn(shifted);
    return moved.map((r, i) => (r - base[i]) / step);
  });
  return transpose(columns);
}

export function levenbergMarquardt(residualFn, start, maxIterations = MAX_ITERATIONS) {
  let x = [...start];
  let residuals = residualFn(x);
  let cost = sumSquares(residuals);
  if (!Number.isFinite(cost)) return null;
  let damping = START_DAMPING;
  for (let iteration = 0; iteration < maxIterations; iteration++) {
    const jac = jacobian(residualFn, x, residuals);
    const jt = transpose(jac);
    const normal = matmul(jt, jac);
    const gradient = jt.map((row) => row.reduce((sum, value, i) => sum + value * residuals[i], 0));
    let improved = false;
    while (damping < 1e12) {
      const damped = normal.map((row, i) => row.map((value, j) => (i === j ? value + damping * Math.max(value, 1e-12) : value)));
      const step = solveLinear(damped, gradient.map((g) => -g));
      if (!step) {
        damping *= DAMPING_UP;
        continue;
      }
      const trial = x.map((value, i) => value + step[i]);
      const trialResiduals = residualFn(trial);
      const trialCost = sumSquares(trialResiduals);
      if (Number.isFinite(trialCost) && trialCost < cost) {
        const stepSize = Math.max(...step.map((s, i) => Math.abs(s) / Math.max(1, Math.abs(x[i]))));
        const drop = cost - trialCost;
        x = trial;
        residuals = trialResiduals;
        cost = trialCost;
        damping = Math.max(damping * DAMPING_DOWN, 1e-12);
        improved = true;
        if (stepSize < STEP_TOLERANCE || drop < COST_TOLERANCE * Math.max(1, cost)) return finish(residualFn, x, residuals, cost);
        break;
      }
      damping *= DAMPING_UP;
    }
    if (!improved) break;
  }
  return finish(residualFn, x, residuals, cost);
}

function finish(residualFn, x, residuals, cost) {
  return { x, residuals, cost, jacobian: jacobian(residualFn, x, residuals) };
}

export function covariance(fit, sigma) {
  const jt = transpose(fit.jacobian);
  const inv = inverse(matmul(jt, fit.jacobian));
  if (!inv) return null;
  return inv.map((row) => row.map((value) => value * sigma * sigma));
}