// The tiling textures the ground is drawn with instead of the blurry ortho: asphalt, concrete,
// grass and leaf litter (CC0, from ambientCG, in ./textures; see BORROWED.md), mipmapped and
// tiled in metres. They start loading with the page (17-start-the-downloads) and are handed to the shared uniforms
// the terrain (40-drape-the-ortho) and the streets (44-lay-the-streets) sample; until then the
// terrain would show the ortho graded toward summer grass (the map is not shown until they are in, 46-reveal-the-map).
import { LinearFilter, LinearMipmapLinearFilter, NoColorSpace, RepeatWrapping, type Texture, TextureLoader } from "three";
import type { SurfaceUniforms } from "./40-drape-the-ortho";

const TEXTURE_URLS: Record<string, string> = Object.fromEntries(
  Object.entries(import.meta.glob<string>("./textures/*.jpg", { eager: true, query: "?url", import: "default" }))
    .map(([path, url]) => [path.replace(/^.*\/(.+)\.jpg$/, "$1"), url]),
);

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

let loading: Promise<Texture[]> | null = null;
/** Start loading the four textures (once): asphalt, concrete, grass, leaf litter. Called at start-up, so they come while the
 *  ground's data does. */
export function startTheTextures(): Promise<Texture[]> {
  if (!loading) { loading = Promise.all(["asphalt", "concrete", "grass", "leaf-litter"].map(tilingTexture)); loading.catch(() => {}); }
  return loading;
}

/** Load the tiling textures into the shared uniforms. */
export async function textureTheSurfaces(shared: SurfaceUniforms): Promise<void> {
  const [asphalt, concrete, grass, litter] = await startTheTextures();
  shared.uTexAsphalt.value = asphalt!; shared.uTexConcrete.value = concrete!; shared.uTexGrass.value = grass!; shared.uTexLitter.value = litter!;
  shared.uSurfOn.value = 1;
}
