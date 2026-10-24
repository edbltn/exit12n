// The surfaces the terrain shows near the camera, instead of the blurry ortho: step 15's
// class rasters (asphalt, concrete, grass, leaf litter, water, or none; 0.5 m over the
// inner grid, 1 m over the neighbourhood's) and a small tiling texture for each (CC0, from
// ambientCG, in ./textures; see BORROWED.md). They load after the ground has shown and are
// handed to the terrain shader (40-drape-the-ortho), which blends them by class with a soft
// edge and gives way to the ortho between 200 and 300 m from the camera. Without step 15's
// surfaces.json the ortho stays everywhere.
import { LinearFilter, LinearMipmapLinearFilter, NearestFilter, NoColorSpace, RepeatWrapping, Texture, TextureLoader } from "three";
import { SCAN_DATA_URL, fetchBinary, fetchOptionalJson, surfacesFileSchema } from "./15-read-the-data-files";
import type { SurfaceUniforms } from "./40-drape-the-ortho";

const TEXTURE_URLS: Record<string, string> = Object.fromEntries(
  Object.entries(import.meta.glob<string>("./textures/*.jpg", { eager: true, query: "?url", import: "default" }))
    .map(([path, url]) => [path.replace(/^.*\/(.+)\.jpg$/, "$1"), url]),
);

/** A class raster as a texture whose red channel is its class times the palette step: decoded with no colour
 *  management and sampled nearest, so a texel's value is exactly its palette entry. */
async function classTexture(file: string): Promise<Texture> {
  const png = await fetchBinary(SCAN_DATA_URL + file);
  const bitmap = await createImageBitmap(new Blob([png], { type: "image/png" }), { imageOrientation: "flipY", premultiplyAlpha: "none", colorSpaceConversion: "none" });
  const t = new Texture(bitmap);
  t.flipY = false; // flipped as it was decoded: row 0 (north) at v = 1
  t.colorSpace = NoColorSpace;
  t.minFilter = t.magFilter = NearestFilter;
  t.generateMipmaps = false;
  t.needsUpdate = true;
  return t;
}

/** A tiling surface texture, mipmapped and sampled raw like the ortho. */
function tilingTexture(name: string): Promise<Texture> {
  const url = TEXTURE_URLS[name];
  if (!url) return Promise.reject(new Error(`no ${name}.jpg in 20-show-the-ground/textures`));
  return new TextureLoader().loadAsync(url).then((t) => {
    t.wrapS = t.wrapT = RepeatWrapping;
    t.colorSpace = NoColorSpace;
    t.minFilter = LinearMipmapLinearFilter; t.magFilter = LinearFilter; t.anisotropy = 8;
    return t;
  });
}

/** Load the surfaces into the shared uniforms; false when step 15 wrote none. */
export async function textureTheSurfaces(shared: SurfaceUniforms): Promise<boolean> {
  const file = await fetchOptionalJson(SCAN_DATA_URL + "surfaces.json", surfacesFileSchema);
  if (!file) return false;
  const [fine, wide = fine] = file.rasters;
  const [fineTex, wideTex, asphalt, concrete, grass, litter] = await Promise.all([
    classTexture(fine!.file), wide === fine ? null : classTexture(wide!.file),
    tilingTexture("asphalt"), tilingTexture("concrete"), tilingTexture("grass"), tilingTexture("leaf-litter"),
  ]);
  shared.uSurfFine.value = fineTex;
  shared.uSurfFineBox.value.set(...fine!.bounds);
  shared.uSurfFineSize.value.set(fine!.width, fine!.height);
  shared.uSurfWide.value = wideTex ?? fineTex;
  shared.uSurfWideBox.value.set(...wide!.bounds);
  shared.uSurfWideSize.value.set(wide!.width, wide!.height);
  shared.uSurfStep.value = file.paletteStep;
  shared.uTexAsphalt.value = asphalt; shared.uTexConcrete.value = concrete; shared.uTexGrass.value = grass; shared.uTexLitter.value = litter;
  shared.uSurfOn.value = 1;
  return true;
}
