/** Shared SVG defs: glows, the cordon hazard stripe, panel and organ fills. */
export default function BlueprintDefs() {
  return (
    <defs>
      <filter id="bp-glow" x="-50%" y="-50%" width="200%" height="200%">
        <feGaussianBlur stdDeviation="3.2" result="blur" />
        <feMerge>
          <feMergeNode in="blur" />
          <feMergeNode in="SourceGraphic" />
        </feMerge>
      </filter>
      <filter id="bp-glow-soft" x="-50%" y="-50%" width="200%" height="200%">
        <feGaussianBlur stdDeviation="6" />
      </filter>
      {/* Amber/ink diagonal stripes, like the cordon ring in the village. */}
      <pattern id="bp-hazard" width="14" height="14" patternUnits="userSpaceOnUse" patternTransform="rotate(45)">
        <rect width="14" height="14" fill="#1f1502" />
        <rect width="7" height="14" fill="#fbbf24" />
      </pattern>
      <linearGradient id="bp-panel-fill" x1="0" y1="0" x2="0" y2="1">
        <stop offset="0" stopColor="#102244" />
        <stop offset="1" stopColor="#0a1530" />
      </linearGradient>
      <linearGradient id="bp-node-down-fill" x1="0" y1="0" x2="0" y2="1">
        <stop offset="0" stopColor="#2a1318" />
        <stop offset="1" stopColor="#140b12" />
      </linearGradient>
      <radialGradient id="bp-api-fill" cx="0.35" cy="0.3" r="0.8">
        <stop offset="0" stopColor="#5b8ef0" />
        <stop offset="1" stopColor="#1e40af" />
      </radialGradient>
      <radialGradient id="bp-radar-fill" cx="0.5" cy="0.5" r="0.5">
        <stop offset="0" stopColor="#312e81" />
        <stop offset="1" stopColor="#0b1026" />
      </radialGradient>
      <linearGradient id="bp-sweep" x1="0" y1="0" x2="1" y2="0">
        <stop offset="0" stopColor="#a5b4fc" stopOpacity="0" />
        <stop offset="1" stopColor="#a5b4fc" stopOpacity="0.55" />
      </linearGradient>
    </defs>
  );
}
