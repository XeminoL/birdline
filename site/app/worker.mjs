import { rally } from '../physics/track.mjs';
import { landingWithSpread, stateAt } from '../physics/fit.mjs';
import { call } from '../physics/verdict.mjs';
import { path, dragWork, statesAt, kineticEnergy, SHUTTLE_MASS } from '../physics/flight.mjs';

const PATH_SPACING = 0.01;

function describe(flight) {
  const span = flight.t1 - flight.t0;
  return {
    t0: flight.t0,
    t1: flight.t1,
    start: flight.start,
    terminalSpeed: flight.terminalSpeed,
    rmsPixels: flight.rmsPixels,
    count: flight.count,
    seen: path(flight.start, flight.terminalSpeed, 0, span, PATH_SPACING),
    pixels: flight.observations.map((o) => ({ t: o.t, pixel: o.pixel })),
  };
}

self.onmessage = ({ data }) => {
  const { frames, noise, width, game } = data;
  const { flights } = rally(frames, noise, width);
  const described = flights.map(describe);
  let finish = null;
  const last = flights[flights.length - 1];
  if (last) {
    const fall = landingWithSpread(last, last.t1 - last.t0);
    if (fall) {
      const fallTime = fall.time - last.t0;
      const [launch, touch] = statesAt(last.start, last.terminalSpeed, [0, fallTime]);
      const launchEnergy = kineticEnergy(launch.slice(3)) + SHUTTLE_MASS * 9.81 * launch[2];
      finish = {
        point: fall.point,
        covariance: fall.covariance,
        time: fall.time,
        unseen: path(last.start, last.terminalSpeed, last.t1 - last.t0, fallTime, PATH_SPACING),
        verdict: call(fall.point, fall.covariance, game),
        launchSpeed: Math.hypot(launch[3], launch[4], launch[5]),
        landingSpeed: Math.hypot(touch[3], touch[4], touch[5]),
        dragShare: -dragWork(launch, touch) / launchEnergy,
        lastSeenHeight: stateAt(last, last.t1)[2],
      };
    }
  }
  self.postMessage({ flights: described, finish });
};