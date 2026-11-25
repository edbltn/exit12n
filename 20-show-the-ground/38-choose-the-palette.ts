// The board's palette, in one place: an architect's planning render (2026-10-28, "more urbanist,
// more like an architect's rendering"). High-key and soft: a pale sky, a warm late-afternoon sun
// about 35° up, cool sky light and warm ground bounce so shadows are soft grey and never black;
// warm mid-grey asphalt, pale warm concrete, muted fresh lawns, the buildings a pale massing model,
// the trees toward sage. Materials read by value more than by saturation; the easement's cyan is
// the one saturated accent, and the proposals keep their family hues (40-vote-on-proposals).
// Every colour is an sRGB hex: the ground's shaders write it raw, three's lit materials take it
// as sRGB. The modules that draw read their colours and the light from here.

export const palette = {
  /** The background: near-white at the horizon to a light desaturated blue overhead. */
  sky: { top: "#c3d3e2", horizon: "#f1f3f3" },
  light: {
    /** The sun: warm, at a late-afternoon angle (from west by north, 35° up), casting the objects' shadows. */
    sun: { colour: "#fff1dc", intensity: 2.4, elevationDeg: 35, azimuthDeg: 285 },
    /** Sky light from above (cool) and bounce from the ground (warm). */
    hemisphere: { sky: "#e4edf6", ground: "#bfae94", intensity: 1.15 },
    ambient: { colour: "#fbf8f2", intensity: 0.45 },
    /** The shadow map's blur (PCF radius) and how much of the light a shadow takes from the ground (0..1). */
    shadowRadius: 6, groundShadow: 0.42,
    /** The ground's hillshade: how much slopes turned from the sun darken (flat ground keeps its colour). */
    hillshade: 0.35,
  },
  ground: {
    /** Each surface's mean colour; its texture adds only grain (`grain`: how much of the texture's own contrast). */
    asphalt: "#8a8782", asphaltGrain: 0.7,
    sidewalk: "#d8d2c7", sidewalkJoints: 0.12,
    curb: "#e4e1dc",
    footway: "#cfc2aa",
    plaza: "#ded9cf",
    lawn: "#a5b787", lawnGrain: 0.8,
    pitch: "#98b27c",
    litter: "#b4ac95", litterGrain: 0.5,
    playground: "#cdb9a3",
    water: "#8fa3ad", waterSheen: "#dfe7eb",
    /** The tennis and basketball courts: the hues of 2026-10-24's #3b7fb8 and #b8643c, 15 % less saturated (the
     *  court models' surfaces; the presets' footprint and pin colour is the Players' group, 13-serve-by-persona.ts, since 2026-11-23). */
    courts: { tennis: "#447eaf", basketball: "#af6745" },
    /** The markings: off-white lines, a muted double yellow, and the faint wear band along each lane. */
    laneWhite: "#ebe7dd", laneYellow: "#d6b456", wear: "#4a4744", wearAlpha: 0.05,
  },
  /** The contour lines (workshop proposal 42; Eric, 2026-11-23: "add contour lines"): a thin line every `minorM` of true
   *  height and a stronger one every `majorM`, in a warm dark grey-brown laid over the ground at these opacities, each
   *  fading out where its lines would crowd closer than a few pixels. Under the drawings and the objects. */
  contours: { colour: "#3b342a", minorM: 2, majorM: 10, minorAlpha: 0.3, majorAlpha: 0.55, minorPx: 1.2, majorPx: 2 },
  /** The railways (Amtrak's West Side Line): a gravel-grey ballast bed, dark steel rails and weathered ties where the
   *  track is open or on its viaduct; where it runs in the tunnel, a dark grey dashed course at 40 %, so its line
   *  reads without pretending to be on the surface. */
  rail: { ballast: "#a8a39b", ballastAlpha: 0.95, steel: "#5b5853", tie: "#8a8178" },
  railTunnel: { colour: "#4a4744", alpha: 0.4 },
  study: {
    /** The easement: one solid cyan line and a faint glow inside it (City Edit's cyan). */
    line: "#00c4d4", glow: "#00c4d4", glowStrength: 0.22,
    /** The board beyond the easement: desaturated 35 % and lifted 12 % toward a light grey. */
    hoodGrey: 0.35, hoodLift: 0.12, hoodTone: "#e2e1de",
    rim: "#d4d4d4", rimAlpha: 0.7,
  },
  /** The skirt under the board's cut edge: slate, lighter at the top. */
  skirt: { top: "#3d4146", bottom: "#2a2d31" },
  /** The LOD2 buildings as a massing model: pale warm walls, slightly darker roofs, darker toward the ground
   *  (`groundShade`: the wall's foot as a share of its top, over `groundShadeM` metres). */
  buildings: { wall: "#e6e0d5", roof: "#cfc8bc", groundShade: 0.72, groundShadeM: 9 },
  decks: {
    bridge: "#9b9891", "rail-bridge": "#8a7d70", "pedestrian-bridge": "#d9d5cd", "elevated-station": "#a39689", osm: "#bdb8ae",
    stationRoof: "#b3aea5", columns: "#aaa59c",
  },
  piers: { pier: "#b8b2a7", seawall: "#a19b91" },
  /** The trees: City Edit's models keep their shape, their canopies `canopyMix` of the way to sage and their
   *  trunks `trunkMix` of the way to a warm grey-brown; the far crowns follow. */
  trees: { sage: "#8d9d76", canopyMix: 0.5, trunk: "#776d63", trunkMix: 0.65, conifer: "#6d7c63", bareCrown: "#9a9082" },
  /** The placed proposals keep their family hues, their materials this much as saturated (the heat keeps all of it). */
  objects: { saturation: 0.9 },
} as const;

/** The direction to the sun in the scene frame (x east, y up, z south), unit length. */
export function toSun(): [number, number, number] {
  const { elevationDeg, azimuthDeg } = palette.light.sun;
  const el = (elevationDeg * Math.PI) / 180, az = (azimuthDeg * Math.PI) / 180;
  return [Math.sin(az) * Math.cos(el), Math.sin(el), -Math.cos(az) * Math.cos(el)];
}

/** A hex colour as a GLSL vec3 of its raw sRGB values (the ground's shaders write what they compute). */
export function glslColour(hex: string): string {
  const v = [1, 3, 5].map((i) => (parseInt(hex.slice(i, i + 2), 16) / 255).toFixed(4));
  return `vec3(${v.join(", ")})`;
}
