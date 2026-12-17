import type { SkylineScene } from '../utils/skyline/types';

const FAR = [158, 98, 118], NEAR = [20, 13, 46], SKY = [255, 190, 150];
const mix = (a: number[], b: number[], t: number) => a.map((v, i) => Math.round(v + (b[i] - v) * t));
const rgb = (c: number[]) => `rgb(${c.join(',')})`;

/** Real buildings seen from a real viewpoint, with the sun's bearing at the centre. */
export default function Skyline({ scene }: { scene: SkylineScene }) {
  return (
    <svg className="pn-skyline" aria-hidden viewBox="0 0 1440 400" preserveAspectRatio="xMidYMax slice">
      {scene.ridge && <path d={scene.ridge} fill={rgb(mix(FAR, SKY, 0.25))} />}
      {scene.layers.map((layer, i) => {
        const base = mix(FAR, NEAR, Math.min(1, layer.t * 1.15));
        if ('d' in layer) return <path key={i} d={layer.d} fill={rgb(base)} />;
        const body = mix(base, NEAR, layer.hero ? 0.72 : 0.4);
        return (
          <g key={i} strokeLinejoin="round">
            {/* a thin edge of sky light along the roofline, then the walls on top of it */}
            <path d={layer.rim} fill="none" stroke={rgb(SKY)} strokeOpacity={layer.hero ? 0.8 : 0.45} strokeWidth="2.6" />
            {layer.faces.map(([d, light], j) => {
              const fill = rgb(mix(body, SKY, light * 0.2));
              return <path key={j} d={d} fill={fill} stroke={fill} strokeWidth=".6" />;
            })}
          </g>
        );
      })}
    </svg>
  );
}
