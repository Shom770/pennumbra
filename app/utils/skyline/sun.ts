const RAD = Math.PI / 180;

/** Compass bearing of the sun, in degrees clockwise from north (low-precision solar position, good to about 0.1 degree). */
export function sunBearing(at: Date, latitude: number, longitude: number): number {
  const days = at.getTime() / 86_400_000 + 2440587.5 - 2451545;
  const anomaly = (357.5291 + 0.98560028 * days) * RAD;
  const ecliptic = (280.4665 + 0.98564736 * days + 1.9148 * Math.sin(anomaly) + 0.02 * Math.sin(2 * anomaly)) * RAD;
  const tilt = 23.4393 * RAD;
  const ascension = Math.atan2(Math.cos(tilt) * Math.sin(ecliptic), Math.cos(ecliptic));
  const declination = Math.asin(Math.sin(tilt) * Math.sin(ecliptic));
  const hour = (280.46062 + 360.98564737 * days + longitude) * RAD - ascension;
  const bearing = Math.atan2(-Math.sin(hour), Math.tan(declination) * Math.cos(latitude * RAD) - Math.sin(latitude * RAD) * Math.cos(hour));
  return (bearing / RAD + 360) % 360;
}
