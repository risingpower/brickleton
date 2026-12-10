import {
  Color,
  DataTexture,
  DoubleSide,
  MeshDepthMaterial,
  type MeshPhysicalMaterial,
  RedFormat,
  RGBADepthPacking,
  ShaderMaterial,
  UnsignedByteType,
  type WebGLProgramParametersWithUniforms,
} from "three";
import { brickMaterials } from "./baked.ts";

// Missing pieces: the build stands, and each missing part is drawn as a
// blueprint ghost (blue #2F6BFF, about 13% fill, a brighter rim for its outline) instead of plastic.
// Which parts are missing is a one-row texture indexed by part index, so changing them is cheap.

export const BLUEPRINT = new Color("#2f6bff");

export interface BlueprintMaterials {
  /** Plastic with missing parts cut out: [opaque, transparent], for the mesh's two groups. */
  readonly plastic: [MeshPhysicalMaterial, MeshPhysicalMaterial];
  /** The ghost of the missing parts, for a second mesh sharing the geometry. */
  readonly ghost: ShaderMaterial;
  /** Shadow depth with missing parts cut out (a missing part casts no shadow). */
  readonly depth: MeshDepthMaterial;
  setMissing(partIndices: readonly number[]): void;
  highlight(partIndex: number): void;
  dispose(): void;
}

const LOOKUP = `
uniform sampler2D uMissing;
uniform float uPartCount;
float partMissing(float index) { return texture2D(uMissing, vec2((index + 0.5) / uPartCount, 0.5)).r; }
`;

export function blueprintMaterials(partCount: number): BlueprintMaterials {
  const width = Math.max(1, partCount);
  const flags = new Uint8Array(width);
  const texture = new DataTexture(flags, width, 1, RedFormat, UnsignedByteType);
  texture.needsUpdate = true;
  const uniforms = { uMissing: { value: texture }, uPartCount: { value: width } };

  const cutOut = (shader: WebGLProgramParametersWithUniforms, declareVarying: boolean): void => {
    Object.assign(shader.uniforms, uniforms);
    if (declareVarying) {
      shader.vertexShader = shader.vertexShader
        .replace("#include <common>", "#include <common>\nattribute float partIndex;\nvarying float vPartIndex;")
        .replace("#include <begin_vertex>", "#include <begin_vertex>\nvPartIndex = partIndex;");
      shader.fragmentShader = shader.fragmentShader.replace(
        "#include <common>",
        "#include <common>\nvarying float vPartIndex;",
      );
    }
    shader.fragmentShader = shader.fragmentShader
      .replace("#include <common>", `#include <common>\n${LOOKUP}`)
      .replace("void main() {", "void main() {\n  if (partMissing(vPartIndex) > 0.5) discard;");
  };

  // The plastic keeps its own highlight injection and adds the cut-out after it.
  const base = brickMaterials();
  for (const material of base.materials) {
    const inject = material.onBeforeCompile.bind(material);
    material.onBeforeCompile = (shader, renderer) => {
      inject(shader, renderer);
      cutOut(shader, false);
    };
    material.customProgramCacheKey = () => "brick-highlight-blueprint";
  }

  const depth = new MeshDepthMaterial({ depthPacking: RGBADepthPacking });
  depth.onBeforeCompile = (shader) => cutOut(shader, true);
  depth.customProgramCacheKey = () => "depth-blueprint";

  const ghost = new ShaderMaterial({
    uniforms: { ...uniforms, uColour: { value: BLUEPRINT } },
    transparent: true,
    depthWrite: false,
    side: DoubleSide,
    vertexShader: `
      attribute float partIndex;
      varying float vPartIndex;
      varying vec3 vNormal;
      varying vec3 vView;
      void main() {
        vPartIndex = partIndex;
        vec4 view = modelViewMatrix * vec4(position, 1.0);
        vView = -view.xyz;
        vNormal = normalize(normalMatrix * normal);
        gl_Position = projectionMatrix * view;
      }`,
    fragmentShader: `
      uniform vec3 uColour;
      ${LOOKUP}
      varying float vPartIndex;
      varying vec3 vNormal;
      varying vec3 vView;
      void main() {
        if (partMissing(vPartIndex) < 0.5) discard;
        // A light fill (about 13%; a little more reads better at town distance), brighter towards
        // the silhouette so each part's outline reads.
        float rim = 1.0 - abs(dot(normalize(vNormal), normalize(vView)));
        gl_FragColor = vec4(uColour, 0.16 + 0.7 * pow(rim, 2.5));
      }`,
  });

  return {
    plastic: base.materials,
    ghost,
    depth,
    setMissing(partIndices) {
      flags.fill(0);
      for (const i of partIndices) if (i >= 0 && i < width) flags[i] = 255;
      texture.needsUpdate = true;
    },
    highlight: base.highlight,
    dispose() {
      texture.dispose();
      ghost.dispose();
      depth.dispose();
      for (const m of base.materials) m.dispose();
    },
  };
}
